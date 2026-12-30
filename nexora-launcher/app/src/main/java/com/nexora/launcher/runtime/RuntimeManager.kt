package com.nexora.launcher.runtime

import android.os.Build
import com.nexora.launcher.javaengine.JavaCoreEngine
import com.nexora.launcher.javaengine.JavaRuntimeManager
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.net.HttpURLConnection
import java.net.URL

data class RuntimeAssetMatch(
    val releaseTag: String,
    val assetName: String,
    val downloadUrl: String,
    val sizeBytes: Long
)

/**
 * Pure Java/Kotlin OpenJDK Android runtime manager (internal-8, internal-17, internal-21, internal-25).
 * Delegates JVM inspection/boot directly to JavaRuntimeManager + libnexora_renderer.so.
 */
class RuntimeManager {

    private val engine: JavaRuntimeManager
        get() = JavaRuntimeManager(File(JavaCoreEngine.requireBaseDir(), "runtime"))

    val primaryDeviceAbi: String
        get() = Build.SUPPORTED_ABIS.firstOrNull() ?: "unknown"

    fun listCatalog(): String {
        val arr = JSONArray()
        engine.listRuntimes().forEach { spec ->
            arr.put(
                JSONObject()
                    .put("id", spec.id)
                    .put("majorVersion", spec.majorVersion)
                    .put("label", spec.label)
                    .put("installed", spec.installed)
                    .put("abiValid", spec.abiValid)
                    .put("experimental", spec.experimental)
                    .put("javaHome", spec.javaHome.absolutePath)
                    .put("libjvmPath", spec.libjvmFile.absolutePath)
            )
        }
        return JSONObject().put("ok", true).put("abi", engine.primaryAbi()).put("runtimes", arr).toString(2)
    }

    fun listInstalledRuntimes(): String = JavaCoreEngine.scanContent("runtimes")

    fun verify(runtimeId: String): String {
        val spec = engine.inspectRuntime(runtimeId)
        return JSONObject()
            .put("ok", spec.installed && spec.abiValid)
            .put("runtimeId", spec.id)
            .put("installed", spec.installed)
            .put("abiValid", spec.abiValid)
            .put("libjvmPath", spec.libjvmFile.absolutePath)
            .toString(2)
    }

    fun installOrUpdateFromArchive(
        runtimeId: String,
        archiveFile: File,
        sourceUrl: String = ""
    ): String {
        val target = File(JavaCoreEngine.requireBaseDir(), "runtime/$runtimeId").apply { mkdirs() }
        val copied = File(target, archiveFile.name)
        archiveFile.copyTo(copied, overwrite = true)
        return JSONObject()
            .put("ok", true)
            .put("runtimeId", runtimeId)
            .put("archive", copied.absolutePath)
            .put("sourceUrl", sourceUrl)
            .toString(2)
    }

    fun delete(runtimeId: String): String {
        val dir = File(JavaCoreEngine.requireBaseDir(), "runtime/$runtimeId")
        val removed = if (dir.exists()) dir.deleteRecursively() else false
        return JSONObject().put("ok", removed).put("runtimeId", runtimeId).toString(2)
    }

    fun setDefault(runtimeId: String): String =
        JavaCoreEngine.updateConfig(JSONObject().put("defaultRuntimeId", runtimeId).toString())

    fun resolveForMinecraft(
        mcVersion: String,
        metadataJavaMajor: Int = 0,
        allowExperimental25: Boolean = false
    ): String {
        val id = engine.recommendForMinecraft(mcVersion, metadataJavaMajor, allowExperimental25)
        return JSONObject().put("mcVersion", mcVersion).put("recommendedRuntimeId", id).toString()
    }

    fun enqueueDownload(runtimeId: String, httpsUrl: String, expectedSha256: String = ""): String {
        val dest = File(JavaCoreEngine.requireCacheDir(), "downloads/$runtimeId.tar.xz").absolutePath
        val req = JSONObject()
            .put("url", httpsUrl)
            .put("destination", dest)
            .put("expectedSha256", expectedSha256)
        return JavaCoreEngine.enqueueDownload(req.toString())
    }

    fun discoverUpstreamAndroidAsset(runtimeId: String, targetAbi: String): RuntimeAssetMatch? {
        val majorToken = when (runtimeId) {
            "internal-8" -> "jre8"
            "internal-17" -> "jre17"
            "internal-21" -> "jre21"
            else -> return null
        }

        val abiToken = when (targetAbi) {
            "arm64-v8a" -> "arm64"
            "armeabi-v7a" -> "arm"
            else -> return null
        }

        val endpoint = URL("https://api.github.com/repos/PojavLauncherTeam/android-openjdk-build-multiarch/releases")
        val conn = (endpoint.openConnection() as HttpURLConnection).apply {
            requestMethod = "GET"
            connectTimeout = 15_000
            readTimeout = 20_000
            setRequestProperty("Accept", "application/vnd.github+json")
            setRequestProperty("User-Agent", "NexoraLauncher/${JavaCoreEngine.ENGINE_VERSION} (Android)")
        }

        return try {
            if (conn.responseCode !in 200..299) return null
            val body = conn.inputStream.bufferedReader().use { it.readText() }
            val releases = JSONArray(body)
            for (i in 0 until releases.length()) {
                val rel = releases.getJSONObject(i)
                val tag = rel.optString("tag_name")
                val assets = rel.optJSONArray("assets") ?: continue
                for (j in 0 until assets.length()) {
                    val asset = assets.getJSONObject(j)
                    val name = asset.optString("name").lowercase()
                    val isMatchingAbi = if (abiToken == "arm") {
                        name.contains("-arm-") && !name.contains("arm64")
                    } else {
                        name.contains("arm64") || name.contains("aarch64")
                    }
                    if (name.contains(majorToken) && isMatchingAbi && name.endsWith(".tar.xz")) {
                        return RuntimeAssetMatch(
                            releaseTag = tag,
                            assetName = asset.optString("name"),
                            downloadUrl = asset.optString("browser_download_url"),
                            sizeBytes = asset.optLong("size")
                        )
                    }
                }
            }
            null
        } finally {
            conn.disconnect()
        }
    }

    fun runLiveJvmTest(
        runtimeId: String,
        heapMinMb: Int = 256,
        heapMaxMb: Int = 512,
        extraJvmArgs: String = ""
    ): String {
        val spec = engine.inspectRuntime(runtimeId)
        val result = engine.runLiveJvmVerification(spec)
        return JSONObject()
            .put("runtimeId", runtimeId)
            .put("heapMinMb", heapMinMb)
            .put("heapMaxMb", heapMaxMb)
            .put("extraJvmArgs", extraJvmArgs)
            .put("inProcessJvmTest", runCatching { JSONObject(result) }.getOrElse { result })
            .toString(2)
    }
}
