package com.nexora.launcher.runtime

import android.content.Context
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
 * Uses the canonical `files/runtime/java<major>/<abi>` directory shared across the launcher and
 * strictly validates every runtime before marking it active or runnable.
 */
class RuntimeManager {

    private val engine: JavaRuntimeManager
        get() = JavaRuntimeManager.forRuntimeRoot(JavaCoreEngine.runtimeRootDir())

    val primaryDeviceAbi: String
        get() = Build.SUPPORTED_ABIS.firstOrNull() ?: "unknown"

    fun listCatalog(targetAbi: String = engine.primaryAbi()): String {
        val arr = JSONArray()
        engine.listRuntimes(targetAbi).forEach { spec ->
            arr.put(specToJson(spec))
        }
        return JSONObject()
            .put("ok", true)
            .put("abi", targetAbi)
            .put("androidSdk", Build.VERSION.SDK_INT)
            .put("androidSupported", engine.isAndroidVersionSupported())
            .put("runtimeRoot", engine.canonicalRuntimeRoot().absolutePath)
            .put("runtimes", arr)
            .toString(2)
    }

    fun listInstalledRuntimes(): String {
        val arr = JSONArray()
        engine.detectAvailableRuntimes(includeUnverified = true).forEach { spec ->
            arr.put(specToJson(spec))
        }
        return JSONObject()
            .put("ok", true)
            .put("count", arr.length())
            .put("runtimes", arr)
            .toString(2)
    }

    fun verify(runtimeId: String, targetAbi: String = engine.primaryAbi()): String {
        val spec = runCatching { engine.inspectRuntime(runtimeId, targetAbi) }.getOrElse { err ->
            return JSONObject()
                .put("ok", false)
                .put("runtimeId", runtimeId)
                .put("abi", targetAbi)
                .put("error", err.message ?: "Runtime ID tidak valid.")
                .toString(2)
        }
        return specToJson(spec)
            .put("ok", spec.isRunnable)
            .toString(2)
    }

    fun installOrUpdateFromArchive(
        context: Context,
        runtimeId: String,
        archiveFile: File,
        targetAbi: String = engine.primaryAbi(),
        sourceUrl: String = "",
        expectedSha256: String = ""
    ): String {
        return runCatching {
            val spec = engine.installFromArchive(
                context = context,
                runtimeId = runtimeId,
                archiveFile = archiveFile,
                targetAbi = targetAbi,
                sourceUrl = sourceUrl,
                expectedSha256 = expectedSha256
            )
            specToJson(spec)
                .put("ok", spec.isRunnable)
                .put("sourceUrl", sourceUrl)
                .toString(2)
        }.getOrElse { err ->
            JSONObject()
                .put("ok", false)
                .put("runtimeId", runtimeId)
                .put("abi", targetAbi)
                .put("error", err.message ?: "Instalasi arsip runtime gagal.")
                .toString(2)
        }
    }

    fun delete(runtimeId: String, targetAbi: String = engine.primaryAbi()): String {
        return runCatching {
            val removed = engine.deleteRuntime(runtimeId, targetAbi)
            JSONObject()
                .put("ok", removed)
                .put("runtimeId", runtimeId)
                .put("abi", targetAbi)
                .toString(2)
        }.getOrElse { err ->
            JSONObject()
                .put("ok", false)
                .put("runtimeId", runtimeId)
                .put("abi", targetAbi)
                .put("error", err.message ?: "Gagal menghapus runtime.")
                .toString(2)
        }
    }

    fun setDefault(runtimeId: String, targetAbi: String = engine.primaryAbi()): String {
        val normalized = JavaRuntimeManager.normalizeRuntimeId(runtimeId)
            ?: return JSONObject()
                .put("ok", false)
                .put("error", "Runtime ID tidak valid: '$runtimeId'. Gunakan internal-8, internal-17, internal-21, atau internal-25.")
                .toString(2)
        val spec = engine.inspectRuntime(normalized, targetAbi)
        if (!spec.isRunnable) {
            return JSONObject()
                .put("ok", false)
                .put("runtimeId", normalized)
                .put("status", spec.status.name)
                .put("error", spec.errorReason ?: "Runtime belum terpasang atau belum terverifikasi JVM.")
                .toString(2)
        }
        val updated = JavaCoreEngine.updateConfig(JSONObject().put("defaultRuntimeId", normalized).toString())
        return JSONObject()
            .put("ok", true)
            .put("defaultRuntimeId", normalized)
            .put("abi", targetAbi)
            .put("config", JSONObject(updated))
            .toString(2)
    }

    fun resolveForMinecraft(
        mcVersion: String,
        metadataJavaMajor: Int = 0,
        allowExperimental25: Boolean = false,
        targetAbi: String = engine.primaryAbi()
    ): String {
        val id = engine.recommendForMinecraft(mcVersion, metadataJavaMajor, allowExperimental25)
        val spec = engine.inspectRuntime(id, targetAbi)
        return JSONObject()
            .put("mcVersion", mcVersion)
            .put("recommendedRuntimeId", id)
            .put("abi", targetAbi)
            .put("installed", spec.installed)
            .put("active", spec.isRunnable)
            .put("status", spec.status.name)
            .put("error", spec.errorReason ?: JSONObject.NULL)
            .toString()
    }

    fun enqueueDownload(runtimeId: String, httpsUrl: String, expectedSha256: String = ""): String {
        val normalized = JavaRuntimeManager.normalizeRuntimeId(runtimeId)
            ?: throw IllegalArgumentException("Runtime ID tidak dikenal: '$runtimeId'.")
        val dest = File(JavaCoreEngine.requireCacheDir(), "downloads/$normalized.tar.xz").absolutePath
        val req = JSONObject()
            .put("url", httpsUrl)
            .put("destination", dest)
            .put("expectedSha256", expectedSha256)
        return JavaCoreEngine.enqueueDownload(req.toString())
    }

    fun discoverUpstreamAndroidAsset(runtimeId: String, targetAbi: String): RuntimeAssetMatch? {
        val major = JavaRuntimeManager.majorForRuntimeIdOrNull(runtimeId) ?: return null
        val targetSuffix = when (targetAbi) {
            "arm64-v8a" -> "android-arm64.tar.xz"
            "armeabi-v7a" -> "android-arm.tar.xz"
            else -> return null
        }
        val expectedAssetName = "jre$major-$targetSuffix"
        val preferredTag = "download_jre$major"

        val fallbackUrl = "https://github.com/AngelAuraMC/angelauramc-openjdk-build/releases/download/$preferredTag/$expectedAssetName"
        val endpoint = URL("https://api.github.com/repos/AngelAuraMC/angelauramc-openjdk-build/releases?per_page=30")
        val conn = (endpoint.openConnection() as HttpURLConnection).apply {
            requestMethod = "GET"
            instanceFollowRedirects = true
            connectTimeout = 15_000
            readTimeout = 20_000
            setRequestProperty("Accept", "application/vnd.github+json")
            setRequestProperty("User-Agent", "XoraLauncher/${JavaCoreEngine.ENGINE_VERSION} (Android)")
        }

        return try {
            if (conn.responseCode !in 200..299) {
                return RuntimeAssetMatch(
                    releaseTag = preferredTag,
                    assetName = expectedAssetName,
                    downloadUrl = fallbackUrl,
                    sizeBytes = 0L
                )
            }
            val body = conn.inputStream.bufferedReader().use { it.readText() }
            val releases = JSONArray(body)
            val orderedIndices = (0 until releases.length()).sortedByDescending { idx ->
                if (releases.getJSONObject(idx).optString("tag_name") == preferredTag) 1 else 0
            }
            for (i in orderedIndices) {
                val rel = releases.getJSONObject(i)
                val tag = rel.optString("tag_name")
                val assets = rel.optJSONArray("assets") ?: continue
                for (j in 0 until assets.length()) {
                    val asset = assets.getJSONObject(j)
                    if (asset.optString("name") == expectedAssetName) {
                        return RuntimeAssetMatch(
                            releaseTag = tag,
                            assetName = expectedAssetName,
                            downloadUrl = asset.optString("browser_download_url"),
                            sizeBytes = asset.optLong("size")
                        )
                    }
                }
            }
            RuntimeAssetMatch(
                releaseTag = preferredTag,
                assetName = expectedAssetName,
                downloadUrl = fallbackUrl,
                sizeBytes = 0L
            )
        } catch (_: Exception) {
            RuntimeAssetMatch(
                releaseTag = preferredTag,
                assetName = expectedAssetName,
                downloadUrl = fallbackUrl,
                sizeBytes = 0L
            )
        } finally {
            conn.disconnect()
        }
    }

    fun runLiveJvmTest(
        runtimeId: String,
        heapMinMb: Int = 256,
        heapMaxMb: Int = 512,
        extraJvmArgs: String = "",
        context: Context? = null,
        targetAbi: String = engine.primaryAbi()
    ): String {
        val spec = runCatching { engine.inspectRuntime(runtimeId, targetAbi) }.getOrElse { err ->
            return JSONObject()
                .put("ok", false)
                .put("runtimeId", runtimeId)
                .put("error", err.message ?: "Runtime ID tidak valid.")
                .toString(2)
        }
        val result = if (context != null) {
            engine.runIsolatedJvmVerification(context = context, spec = spec, persistResult = true)
        } else {
            JSONObject()
                .put("ok", false)
                .put("runtimeId", spec.id)
                .put("abi", targetAbi)
                .put("errorCode", "ISOLATED_PROBE_REQUIRED")
                .put(
                    "error",
                    "Uji boot JVM harus dijalankan melalui proses terisolasi :jvmprobe (context wajib diberikan) agar tidak mencemari proses launcher utama."
                )
                .toString()
        }
        return JSONObject()
            .put("runtimeId", spec.id)
            .put("abi", targetAbi)
            .put("heapMinMb", heapMinMb)
            .put("heapMaxMb", heapMaxMb)
            .put("extraJvmArgs", extraJvmArgs)
            .put("isolatedProbe", context != null)
            .put("jvmTest", runCatching { JSONObject(result) }.getOrElse { result })
            .toString(2)
    }

    private fun specToJson(spec: com.nexora.launcher.javaengine.JavaRuntimeSpec): JSONObject =
        JSONObject()
            .put("id", spec.id)
            .put("majorVersion", spec.majorVersion)
            .put("label", spec.label)
            .put("abi", spec.targetAbi)
            .put("status", spec.status.name)
            .put("statusLabel", spec.status.label)
            .put("installed", spec.installed)
            .put("abiValid", spec.abiValid)
            .put("runtimeConfigValid", spec.runtimeConfigValid)
            .put("jvmVerified", spec.jvmVerified)
            .put("active", spec.active)
            .put("runnable", spec.isRunnable)
            .put("experimental", spec.experimental)
            .put("releaseVersion", spec.releaseVersion ?: JSONObject.NULL)
            .put("releaseOsArch", spec.releaseOsArch ?: JSONObject.NULL)
            .put("nativeLibsOk", spec.nativeLibsOk)
            .put("nativeLibsTotal", spec.nativeLibsTotal)
            .put("missingNativeLibs", JSONArray(spec.missingNativeLibs))
            .put("mismatchedNativeLibs", JSONArray(spec.mismatchedNativeLibs))
            .put("javaHome", spec.javaHome.absolutePath)
            .put("libjvmPath", spec.libjvmFile.absolutePath)
            .put("ldLibraryPath", spec.ldLibraryPath)
            .put("errorReason", spec.errorReason ?: JSONObject.NULL)
            .put("testSummary", spec.testSummary ?: JSONObject.NULL)
            .put("testedAtMs", spec.testedAtMs)
}
