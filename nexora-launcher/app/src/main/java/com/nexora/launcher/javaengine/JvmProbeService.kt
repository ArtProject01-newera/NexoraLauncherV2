package com.nexora.launcher.javaengine

import android.app.Service
import android.content.Context
import android.content.Intent
import android.os.Bundle
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.Process
import android.os.ResultReceiver
import com.nexora.launcher.bridge.NativeBridge
import org.json.JSONObject
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicReference

/**
 * Isolated Android process service (`:jvmprobe`) for real OpenJDK verification.
 *
 * HotSpot permits only ONE JavaVM instance per OS process. Running each Java 8,
 * Java 17, Java 21, and Java 25 probe inside its own fresh `:jvmprobe` process
 * prevents libjvm.so symbol collisions and avoids W^X/SELinux execve blocks on
 * Android 10–15.
 */
class JvmProbeService : Service() {

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        val receiver = if (android.os.Build.VERSION.SDK_INT >= android.os.Build.VERSION_CODES.TIRAMISU) {
            intent?.getParcelableExtra(EXTRA_RECEIVER, ResultReceiver::class.java)
        } else {
            @Suppress("DEPRECATION")
            intent?.getParcelableExtra(EXTRA_RECEIVER)
        }
        val expectedMajor = intent?.getIntExtra(EXTRA_EXPECTED_MAJOR, 0) ?: 0
        val libjvmPath = intent?.getStringExtra(EXTRA_LIBJVM_PATH).orEmpty()
        val javaHome = intent?.getStringExtra(EXTRA_JAVA_HOME).orEmpty()
        val ldLibraryPath = intent?.getStringExtra(EXTRA_LD_LIBRARY_PATH).orEmpty()

        Thread {
            val out = JSONObject()
            try {
                if (libjvmPath.isBlank()) {
                    out.put("ok", false).put("error", "libjvmPath kosong.")
                } else if (!NativeBridge.isJavaEngineReady()) {
                    out.put("ok", false).put(
                        "error",
                        "libnexora_renderer.so gagal dimuat: ${NativeBridge.loadError ?: "unknown"}"
                    )
                } else {
                    val args = mutableListOf(
                        "-Xms32M",
                        "-Xmx128M",
                        "-Djava.home=$javaHome"
                    )
                    if (expectedMajor >= 21) {
                        args.add("--enable-native-access=ALL-UNNAMED")
                    }
                    val raw = NativeBridge.nativeTestJvmBoot(
                        libjvmPath = libjvmPath,
                        javaHome = javaHome,
                        ldLibraryPath = ldLibraryPath,
                        jvmArgs = args.toTypedArray()
                    )
                    val parsed = runCatching { JSONObject(raw) }.getOrElse {
                        JSONObject().put("ok", false).put("error", "Respons JNI tidak valid: $raw")
                    }
                    val ok = parsed.optBoolean("ok", false)
                    val reportedVersion = parsed.optString("javaVersion")
                    if (!ok) {
                        out.put("ok", false)
                            .put("error", parsed.optString("error").ifBlank { "JNI_CreateJavaVM gagal." })
                    } else if (expectedMajor > 0 && !versionMatchesMajor(reportedVersion, expectedMajor)) {
                        out.put("ok", false)
                            .put("javaVersion", reportedVersion)
                            .put(
                                "error",
                                "Versi JVM tidak cocok: diharapkan Java $expectedMajor, tetapi terdeteksi $reportedVersion."
                            )
                    } else {
                        out.put("ok", true)
                            .put("javaVersion", reportedVersion)
                            .put("javaVendor", parsed.optString("javaVendor"))
                            .put("vmName", parsed.optString("vmName"))
                            .put("osArch", parsed.optString("osArch"))
                            .put("maxMemoryBytes", parsed.optLong("maxMemoryBytes", -1L))
                    }
                }
            } catch (t: Throwable) {
                out.put("ok", false).put("error", t.message ?: t.javaClass.simpleName)
            }

            val bundle = Bundle().apply { putString(EXTRA_RESULT_JSON, out.toString()) }
            receiver?.send(if (out.optBoolean("ok", false)) RESULT_OK else RESULT_ERR, bundle)

            stopSelf(startId)
            // Terminate isolated probe process cleanly so the next Java version starts fresh
            Handler(Looper.getMainLooper()).postDelayed({
                Process.killProcess(Process.myPid())
            }, 150L)
        }.start()

        return START_NOT_STICKY
    }

    companion object {
        const val EXTRA_RECEIVER = "receiver"
        const val EXTRA_EXPECTED_MAJOR = "expected_major"
        const val EXTRA_LIBJVM_PATH = "libjvm_path"
        const val EXTRA_JAVA_HOME = "java_home"
        const val EXTRA_LD_LIBRARY_PATH = "ld_library_path"
        const val EXTRA_RESULT_JSON = "result_json"
        const val RESULT_OK = 0
        const val RESULT_ERR = 1

        fun versionMatchesMajor(reported: String, expectedMajor: Int): Boolean {
            val clean = reported.trim()
            if (clean.isEmpty()) return false
            return if (expectedMajor == 8) {
                clean.startsWith("1.8") || clean.startsWith("8.")
            } else {
                clean == expectedMajor.toString() ||
                    clean.startsWith("$expectedMajor.") ||
                    clean.startsWith("$expectedMajor-") ||
                    clean.startsWith("$expectedMajor+")
            }
        }

        /**
         * Runs a real isolated JVM boot test in the `:jvmprobe` Android process.
         * Safe to call sequentially for Java 8, Java 17, Java 21, and Java 25.
         */
        fun runProbeBlocking(
            context: Context,
            expectedMajor: Int,
            libjvmPath: String,
            javaHome: String,
            ldLibraryPath: String,
            timeoutMs: Long = 25_000L
        ): JSONObject {
            val latch = CountDownLatch(1)
            val resultRef = AtomicReference<JSONObject?>(null)
            val receiver = object : ResultReceiver(Handler(Looper.getMainLooper())) {
                override fun onReceiveResult(resultCode: Int, resultData: Bundle?) {
                    val raw = resultData?.getString(EXTRA_RESULT_JSON).orEmpty()
                    val parsed = runCatching { JSONObject(raw) }.getOrNull()
                        ?: JSONObject().put("ok", false).put("error", "Hasil probe kosong (code=$resultCode).")
                    resultRef.set(parsed)
                    latch.countDown()
                }
            }

            val intent = Intent(context.applicationContext, JvmProbeService::class.java).apply {
                putExtra(EXTRA_RECEIVER, receiver)
                putExtra(EXTRA_EXPECTED_MAJOR, expectedMajor)
                putExtra(EXTRA_LIBJVM_PATH, libjvmPath)
                putExtra(EXTRA_JAVA_HOME, javaHome)
                putExtra(EXTRA_LD_LIBRARY_PATH, ldLibraryPath)
            }

            return try {
                context.applicationContext.startService(intent)
                val done = latch.await(timeoutMs, TimeUnit.MILLISECONDS)
                if (!done) {
                    JSONObject()
                        .put("ok", false)
                        .put("error", "Timeout pengujian JVM Java $expectedMajor (${timeoutMs / 1000} detik).")
                } else {
                    resultRef.get()
                        ?: JSONObject().put("ok", false).put("error", "Tidak menerima hasil dari proses probe JVM.")
                }
            } catch (err: Exception) {
                JSONObject()
                    .put("ok", false)
                    .put("error", "Gagal memulai proses probe JVM: ${err.message ?: err.javaClass.simpleName}")
            }
        }
    }
}
