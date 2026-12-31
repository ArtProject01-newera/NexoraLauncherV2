package com.nexora.launcher.javaengine

import android.app.Service
import android.content.Context
import android.content.Intent
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.HandlerThread
import android.os.IBinder
import android.os.Looper
import android.os.Process
import android.os.ResultReceiver
import com.nexora.launcher.bridge.NativeBridge
import org.json.JSONObject
import java.io.File
import java.io.RandomAccessFile
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicLong
import java.util.concurrent.atomic.AtomicReference
import java.util.concurrent.locks.ReentrantLock

/**
 * Isolated Android process service (`:jvmprobe`) for real OpenJDK verification.
 *
 * HotSpot permits only ONE JavaVM instance per OS process. Running each Java 8,
 * Java 17, Java 21, and Java 25 probe inside its own fresh `:jvmprobe` process
 * prevents libjvm.so symbol collisions and avoids W^X/SELinux execve blocks on
 * Android 8–15 (API 26–35).
 */
class JvmProbeService : Service() {

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        val receiver = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            intent?.getParcelableExtra(EXTRA_RECEIVER, ResultReceiver::class.java)
        } else {
            @Suppress("DEPRECATION")
            intent?.getParcelableExtra(EXTRA_RECEIVER)
        }
        val expectedMajor = intent?.getIntExtra(EXTRA_EXPECTED_MAJOR, 0) ?: 0
        val expectedAbi = intent?.getStringExtra(EXTRA_EXPECTED_ABI).orEmpty().ifBlank { JavaCoreEngine.targetAbi() }
        val libjvmPath = intent?.getStringExtra(EXTRA_LIBJVM_PATH).orEmpty()
        val javaHome = intent?.getStringExtra(EXTRA_JAVA_HOME).orEmpty()
        val ldLibraryPath = intent?.getStringExtra(EXTRA_LD_LIBRARY_PATH).orEmpty()
        val minHeapMb = (intent?.getIntExtra(EXTRA_MIN_HEAP_MB, 32) ?: 32).coerceIn(16, 512)
        val maxHeapMb = (intent?.getIntExtra(EXTRA_MAX_HEAP_MB, 128) ?: 128)
            .coerceIn(minHeapMb, if (expectedAbi == "armeabi-v7a") 768 else 1536)
        val extraArgs = intent?.getStringExtra(EXTRA_JVM_ARGS).orEmpty()

        Thread {
            val startedMs = System.currentTimeMillis()
            val out = JSONObject()
                .put("expectedMajor", expectedMajor)
                .put("expectedAbi", expectedAbi)
            try {
                val preflight = validateProbeInputs(libjvmPath, javaHome, expectedAbi)
                if (preflight != null) {
                    out.put("ok", false)
                        .put("errorCode", preflight.first)
                        .put("error", preflight.second)
                } else if (!NativeBridge.isJavaEngineReady()) {
                    out.put("ok", false)
                        .put("errorCode", "NATIVE_BRIDGE_UNAVAILABLE")
                        .put("error", "libnexora_renderer.so gagal dimuat: ${NativeBridge.loadError ?: "unknown"}")
                } else {
                    val args = mutableListOf(
                        "-Xms${minHeapMb}M",
                        "-Xmx${maxHeapMb}M",
                        "-Djava.home=$javaHome"
                    )
                    if (expectedMajor >= 21) {
                        args.add("--enable-native-access=ALL-UNNAMED")
                    }
                    MinecraftArgumentBuilder.tokenizeCommandLine(extraArgs).forEach { token ->
                        if (!args.contains(token)) args.add(token)
                    }
                    val raw = NativeBridge.safeTestJvmBoot(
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
                    val reportedArch = parsed.optString("osArch")
                    if (!ok) {
                        out.put("ok", false)
                            .put("errorCode", "JVM_BOOT_FAILED")
                            .put("error", parsed.optString("error").ifBlank { "JNI_CreateJavaVM gagal." })
                    } else if (expectedMajor > 0 && !versionMatchesMajor(reportedVersion, expectedMajor)) {
                        out.put("ok", false)
                            .put("errorCode", "VERSION_MISMATCH")
                            .put("javaVersion", reportedVersion)
                            .put("osArch", reportedArch)
                            .put(
                                "error",
                                "Versi JVM tidak cocok: diharapkan Java $expectedMajor, tetapi terdeteksi '$reportedVersion'."
                            )
                    } else if (reportedArch.isNotBlank() && !osArchMatchesAbi(reportedArch, expectedAbi)) {
                        out.put("ok", false)
                            .put("errorCode", "ABI_MISMATCH")
                            .put("javaVersion", reportedVersion)
                            .put("osArch", reportedArch)
                            .put(
                                "error",
                                "Arsitektur JVM tidak cocok: diharapkan $expectedAbi, tetapi terdeteksi os.arch='$reportedArch'."
                            )
                    } else {
                        out.put("ok", true)
                            .put("javaVersion", reportedVersion)
                            .put("javaVendor", parsed.optString("javaVendor"))
                            .put("vmName", parsed.optString("vmName"))
                            .put("osArch", reportedArch)
                            .put("maxMemoryBytes", parsed.optLong("maxMemoryBytes", -1L))
                    }
                }
            } catch (t: Throwable) {
                out.put("ok", false)
                    .put("errorCode", "PROBE_EXCEPTION")
                    .put("error", t.message ?: t.javaClass.simpleName)
            }

            out.put("durationMs", (System.currentTimeMillis() - startedMs).coerceAtLeast(0L))
            val bundle = Bundle().apply { putString(EXTRA_RESULT_JSON, out.toString()) }
            receiver?.send(if (out.optBoolean("ok", false)) RESULT_OK else RESULT_ERR, bundle)

            stopSelf(startId)
            // Terminate isolated probe process cleanly so the next Java version starts fresh
            Handler(Looper.getMainLooper()).postDelayed({
                Process.killProcess(Process.myPid())
            }, 100L)
        }.start()

        return START_NOT_STICKY
    }

    private fun validateProbeInputs(
        libjvmPath: String,
        javaHome: String,
        expectedAbi: String
    ): Pair<String, String>? {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) {
            return "UNSUPPORTED_ANDROID" to "Android ${Build.VERSION.RELEASE} (API ${Build.VERSION.SDK_INT}) tidak didukung. Minimum Android 8.0 (API 26)."
        }
        if (libjvmPath.isBlank()) {
            return "MISSING_LIBJVM" to "Path libjvm.so kosong."
        }
        val jvmFile = File(libjvmPath)
        if (!jvmFile.isFile) {
            return "MISSING_LIBJVM" to "libjvm.so tidak ditemukan di $libjvmPath."
        }
        if (jvmFile.length() <= 1024L) {
            return "CORRUPT_LIBJVM" to "libjvm.so rusak atau kosong (${jvmFile.length()} byte)."
        }
        if (!jvmFile.canRead()) {
            return "PERMISSION_DENIED" to "Izin ditolak saat membaca $libjvmPath."
        }
        if (javaHome.isBlank() || !File(javaHome).isDirectory) {
            return "MISSING_JAVA_HOME" to "Direktori JAVA_HOME tidak ditemukan di $javaHome."
        }
        val elfOk = runCatching {
            RandomAccessFile(jvmFile, "r").use { raf ->
                if (raf.length() < 20) return@use "File ELF terlalu pendek."
                val hdr = ByteArray(20)
                raf.readFully(hdr)
                if (hdr[0] != 0x7F.toByte() || hdr[1] != 'E'.code.toByte() ||
                    hdr[2] != 'L'.code.toByte() || hdr[3] != 'F'.code.toByte()
                ) return@use "File bukan biner ELF valid."
                val elfClass = hdr[4].toInt() and 0xFF
                val le = (hdr[5].toInt() and 0xFF) == 1
                val eMachine = if (le) {
                    (hdr[18].toInt() and 0xFF) or ((hdr[19].toInt() and 0xFF) shl 8)
                } else {
                    ((hdr[18].toInt() and 0xFF) shl 8) or (hdr[19].toInt() and 0xFF)
                }
                when (expectedAbi) {
                    "arm64-v8a" -> if (elfClass != 2 || eMachine != 183) {
                        "ABI mismatch: diharapkan ELF64 EM_AARCH64 (183), ditemukan ELF${if (elfClass == 2) 64 else 32} e_machine=$eMachine."
                    } else null
                    "armeabi-v7a" -> if (elfClass != 1 || eMachine != 40) {
                        "ABI mismatch: diharapkan ELF32 EM_ARM (40), ditemukan ELF${if (elfClass == 2) 64 else 32} e_machine=$eMachine."
                    } else null
                    else -> "Arsitektur '$expectedAbi' tidak didukung."
                }
            }
        }.getOrElse { "Gagal membaca header ELF: ${it.message}" }
        if (elfOk != null) {
            return "ABI_MISMATCH" to elfOk
        }
        return null
    }

    companion object {
        const val EXTRA_RECEIVER = "receiver"
        const val EXTRA_EXPECTED_MAJOR = "expected_major"
        const val EXTRA_EXPECTED_ABI = "expected_abi"
        const val EXTRA_LIBJVM_PATH = "libjvm_path"
        const val EXTRA_JAVA_HOME = "java_home"
        const val EXTRA_LD_LIBRARY_PATH = "ld_library_path"
        const val EXTRA_MIN_HEAP_MB = "min_heap_mb"
        const val EXTRA_MAX_HEAP_MB = "max_heap_mb"
        const val EXTRA_JVM_ARGS = "jvm_args"
        const val EXTRA_RESULT_JSON = "result_json"
        const val RESULT_OK = 0
        const val RESULT_ERR = 1

        fun versionMatchesMajor(reported: String, expectedMajor: Int): Boolean {
            val clean = reported.trim()
            if (clean.isEmpty()) return false
            return if (expectedMajor == 8) {
                clean.startsWith("1.8") || clean.startsWith("8.") || clean == "8"
            } else {
                clean == expectedMajor.toString() ||
                    clean.startsWith("$expectedMajor.") ||
                    clean.startsWith("$expectedMajor-") ||
                    clean.startsWith("$expectedMajor+")
            }
        }

        fun osArchMatchesAbi(reportedArch: String, expectedAbi: String): Boolean {
            val arch = reportedArch.trim().lowercase()
            if (arch.isEmpty()) return false
            return when (expectedAbi) {
                "arm64-v8a" -> arch == "aarch64" || arch == "arm64" || arch == "arm64-v8a"
                // OpenJDK 8 AArch32 builds legitimately report OS_ARCH="aarch32" in their release metadata.
                // Actual binary architecture is still strictly verified against ELF32 EM_ARM (40).
                "armeabi-v7a" -> arch == "arm" || arch == "armv7l" || arch == "armv7" || arch == "aarch32" || arch == "armeabi-v7a" || arch == "arm32"
                else -> false
            }
        }

        private val probeLock = ReentrantLock()
        private val lastProbeFinishedMs = AtomicLong(0L)
        private const val FRESH_PROCESS_GAP_MS = 500L

        /**
         * Ensures sequential Java 8 -> 17 -> 21 -> 25 probes do not hit the dying `:jvmprobe` PID
         * before `Process.killProcess()` completes teardown (HotSpot allows only one VM per PID).
         */
        private fun awaitFreshProcessSlot() {
            val prev = lastProbeFinishedMs.get()
            if (prev <= 0L) return
            val elapsed = System.currentTimeMillis() - prev
            val remaining = FRESH_PROCESS_GAP_MS - elapsed
            if (remaining > 0L) {
                runCatching { Thread.sleep(remaining) }
            }
        }

        /**
         * Runs a real isolated JVM boot test in the `:jvmprobe` Android process.
         * Uses a dedicated HandlerThread for ResultReceiver so it never deadlocks
         * even if accidentally invoked from the main thread.
         */
        fun runProbeBlocking(
            context: Context,
            expectedMajor: Int,
            libjvmPath: String,
            javaHome: String,
            ldLibraryPath: String,
            timeoutMs: Long = 25_000L,
            expectedAbi: String = JavaCoreEngine.targetAbi(),
            minHeapMb: Int = 32,
            maxHeapMb: Int = 128,
            extraJvmArgs: String = ""
        ): JSONObject {
            probeLock.lock()
            var handlerThread: HandlerThread? = null
            try {
                awaitFreshProcessSlot()
                val latch = CountDownLatch(1)
                val resultRef = AtomicReference<JSONObject?>(null)
                handlerThread = HandlerThread("NexoraJvmProbeResult").apply { start() }
                val receiver = object : ResultReceiver(Handler(handlerThread.looper)) {
                    override fun onReceiveResult(resultCode: Int, resultData: Bundle?) {
                        val raw = resultData?.getString(EXTRA_RESULT_JSON).orEmpty()
                        val parsed = runCatching { JSONObject(raw) }.getOrNull()
                            ?: JSONObject()
                                .put("ok", false)
                                .put("errorCode", "EMPTY_PROBE_RESULT")
                                .put("error", "Hasil probe JVM kosong (code=$resultCode).")
                        resultRef.set(parsed)
                        latch.countDown()
                    }
                }

                val intent = Intent(context.applicationContext, JvmProbeService::class.java).apply {
                    putExtra(EXTRA_RECEIVER, receiver)
                    putExtra(EXTRA_EXPECTED_MAJOR, expectedMajor)
                    putExtra(EXTRA_EXPECTED_ABI, expectedAbi)
                    putExtra(EXTRA_LIBJVM_PATH, libjvmPath)
                    putExtra(EXTRA_JAVA_HOME, javaHome)
                    putExtra(EXTRA_LD_LIBRARY_PATH, ldLibraryPath)
                    putExtra(EXTRA_MIN_HEAP_MB, minHeapMb)
                    putExtra(EXTRA_MAX_HEAP_MB, maxHeapMb)
                    putExtra(EXTRA_JVM_ARGS, extraJvmArgs)
                }

                return try {
                    context.applicationContext.startService(intent)
                    val done = latch.await(timeoutMs, TimeUnit.MILLISECONDS)
                    if (!done) {
                        // Force-stop stuck probe service so the next Java version does not inherit it
                        runCatching { context.applicationContext.stopService(intent) }
                        JSONObject()
                            .put("ok", false)
                            .put("errorCode", "PROBE_TIMEOUT")
                            .put("error", "Timeout pengujian JVM Java $expectedMajor ($expectedAbi) setelah ${timeoutMs / 1000} detik (proses kemungkinan crash/hang).")
                    } else {
                        resultRef.get()
                            ?: JSONObject()
                                .put("ok", false)
                                .put("errorCode", "NO_RESULT")
                                .put("error", "Tidak menerima hasil dari proses probe JVM.")
                    }
                } catch (err: Exception) {
                    JSONObject()
                        .put("ok", false)
                        .put("errorCode", "SERVICE_START_FAILED")
                        .put("error", "Gagal memulai proses probe JVM: ${err.message ?: err.javaClass.simpleName}")
                } finally {
                    lastProbeFinishedMs.set(System.currentTimeMillis())
                }
            } finally {
                handlerThread?.quitSafely()
                probeLock.unlock()
            }
        }
    }
}
