package com.nexora.launcher.javaengine

import android.content.Context
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import android.os.Build
import android.os.StatFs
import com.nexora.launcher.bridge.NativeBridge
import org.json.JSONArray
import org.json.JSONObject
import java.io.BufferedInputStream
import java.io.File
import java.io.FileOutputStream
import java.net.HttpURLConnection
import java.net.URL
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.atomic.AtomicBoolean
import java.util.zip.ZipFile

enum class RealSetupStatus(val label: String) {
    QUEUED("Menunggu"),
    MISSING("Belum diunduh"),
    DOWNLOADING("Mengunduh"),
    RETRYING("Mengunduh ulang"),
    DOWNLOAD_COMPLETE("Download selesai"),
    VERIFYING("Memvalidasi arsip"),
    EXTRACTING("Mengekstrak"),
    VALIDATING_RUNTIME("Memvalidasi runtime"),
    TESTING_JVM("Menguji JVM"),
    INSTALLING("Memasang"),
    INSTALLED("Terpasang"),
    FAILED("Gagal"),
    INCOMPATIBLE("Tidak kompatibel"),
    PAUSED_OFFLINE("Menunggu koneksi"),
    UPDATE_AVAILABLE("Perlu pembaruan")
}

data class SetupArtifact(
    val id: String,
    val fileName: String,
    val url: String,
    val relativePath: String,
    val sizeBytes: Long,
    val sha1: String? = null,
    val sha256: String? = null,
    val extractTarXzTo: String? = null,
    val validateZip: Boolean = false
)

data class SetupComponentState(
    val id: String,
    val name: String,
    val description: String,
    val version: String,
    val installedVersion: String?,
    val required: Boolean,
    val status: RealSetupStatus,
    val compatible: Boolean,
    val incompatibilityReason: String?,
    val totalBytes: Long,
    val downloadedBytes: Long,
    val progressPct: Int,
    val speedBytesPerSec: Long,
    val etaSeconds: Long?,
    val sourceLabel: String,
    val fileCount: Int,
    val checksumVerified: Boolean,
    val runtimeTestNote: String?,
    val error: String?,
    val attempt: Int = 0,
    val maxAttempts: Int = 3,
    val queueIndex: Int = -1,
    val retryable: Boolean = true,
    val extractionPct: Int = 0,
    val extractedFiles: Int = 0,
    val validationNote: String? = null
)

data class DeviceCompatibility(
    val selectedAbi: String,
    val androidVersion: String,
    val sdkInt: Int,
    val cpuArch: String,
    val mcVersion: String,
    val requiredJavaMajor: Int,
    val freeStorageBytes: Long,
    val totalStorageBytes: Long,
    val internetConnected: Boolean,
    val enoughStorage: Boolean,
    val catalogError: String?
)

data class RealSetupSnapshot(
    val components: List<SetupComponentState>,
    val compatibility: DeviceCompatibility,
    val totalRequiredCount: Int,
    val installedRequiredCount: Int,
    val allRequiredInstalled: Boolean,
    val totalBytesExpected: Long,
    val totalBytesDownloaded: Long,
    val overallProgressPct: Int,
    val isInstallingAny: Boolean,
    val queueActive: Boolean = false,
    val pausedOffline: Boolean = false,
    val activeComponentId: String? = null,
    val activeComponentName: String? = null,
    val activePhaseLabel: String? = null,
    val completedCount: Int = installedRequiredCount,
    val remainingCount: Int = (totalRequiredCount - installedRequiredCount).coerceAtLeast(0),
    val failedCount: Int = 0,
    val queuedCount: Int = 0,
    val totalQueueCount: Int = totalRequiredCount,
    val setupComplete: Boolean = allRequiredInstalled && !isInstallingAny
)

/**
 * Real non-simulated Minecraft Java Edition component setup manager for Android.
 * Downloads official AngelAuraMC OpenJDK runtimes, Mojang version-matched LWJGL/JNA,
 * authlib-injector, CacioCavallo, and security patches with checksum verification,
 * HTTP Range resume, safe tar.xz extraction, ELF validation, and real JVM boot testing.
 */
class RealSetupManager(
    private val context: Context,
    baseStorageDir: File,
    runtimeRootDir: File = File(context.filesDir, "runtime")
) {
    private val filesRoot: File = canonicalFileSafe(File(baseStorageDir, "files"))
    private val runtimeDir: File = canonicalFileSafe(runtimeRootDir)
    private val runtimeParentDir: File = canonicalFileSafe(runtimeDir.parentFile ?: runtimeDir)
    private val librariesDir = File(filesRoot, "libraries")
    private val assetsDir = File(filesRoot, "assets")
    private val versionsDir = File(filesRoot, "versions")
    private val nativesDir = File(filesRoot, "natives")
    private val configDir = File(filesRoot, "config")
    private val downloadsDir = File(filesRoot, ".downloads")
    private val stateFile = File(configDir, "setup_state.json")

    private val cancelFlags = ConcurrentHashMap<String, AtomicBoolean>()
    private val liveProgress = ConcurrentHashMap<String, LiveProgress>()
    private val installAllCancel = AtomicBoolean(false)
    private val installAllRunning = AtomicBoolean(false)
    @Volatile private var queueOrderOverride: List<String> = emptyList()
    @Volatile private var queueActiveFlag: Boolean = false
    @Volatile private var queuePausedOfflineFlag: Boolean = false
    @Volatile private var queueActiveComponentId: String? = null
    @Volatile private var queueActivePhaseOverride: String? = null

    @Volatile private var cachedCatalog: CachedCatalog? = null
    @Volatile private var cachedOfflinePack: OfflinePackManifest? = null
    @Volatile private var offlinePackLoaded: Boolean = false
    @Volatile private var stateJson: JSONObject = JSONObject()

    private data class OfflineComponentBundle(
        val version: String,
        val sourceLabel: String,
        val artifacts: List<SetupArtifact>,
        val totalBytes: Long
    )

    private data class OfflinePackManifest(
        val abi: String,
        val components: Map<String, OfflineComponentBundle>
    )

    private data class CatalogEntry(
        val id: String,
        val name: String,
        val description: String,
        val version: String,
        val sourceKey: String,
        val sourceLabel: String,
        val required: Boolean,
        val compatible: Boolean,
        val incompatibilityReason: String?,
        val artifacts: List<SetupArtifact>,
        val totalBytes: Long
    )

    private data class CachedCatalog(
        val fetchedAtMs: Long,
        val mcVersion: String,
        val abi: String,
        val requiredJavaMajor: Int,
        val entries: LinkedHashMap<String, CatalogEntry>,
        val error: String?
    )

    private data class LiveProgress(
        val status: RealSetupStatus,
        val downloadedBytes: Long,
        val totalBytes: Long,
        val speedBytesPerSec: Long,
        val etaSeconds: Long?,
        val error: String?,
        val attempt: Int = 0,
        val maxAttempts: Int = MAX_QUEUE_ATTEMPTS,
        val retryable: Boolean = true,
        val phaseNote: String? = null,
        val extractionPct: Int = 0,
        val extractedFiles: Int = 0
    )

    init {
        listOf(
            filesRoot,
            runtimeDir,
            librariesDir,
            assetsDir,
            versionsDir,
            nativesDir,
            configDir,
            downloadsDir
        ).forEach { it.mkdirs() }
        cleanupLegacyExternalRuntimeDirs()
        loadState()
    }

    private fun cleanupLegacyExternalRuntimeDirs() {
        runCatching {
            val legacyExternal = File(filesRoot, "runtime")
            val legacyCanonical = legacyExternal.canonicalFile
            val internalCanonical = runtimeDir.canonicalFile
            if (legacyCanonical.path != internalCanonical.path && legacyExternal.exists()) {
                legacyExternal.deleteRecursively()
            }
        }
    }

    private fun loadState() {
        runCatching {
            if (stateFile.exists()) {
                val parsed = JSONObject(stateFile.readText(Charsets.UTF_8))
                if (parsed.has("components")) {
                    val comps = parsed.optJSONObject("components")
                    val removedStale = comps != null && comps.has("minecraft-core")
                    comps?.remove("minecraft-core")
                    stateJson = parsed
                    if (removedStale) saveState()
                    return
                }
            }
        }
        stateJson = JSONObject()
            .put("schemaVersion", 1)
            .put("components", JSONObject())
    }

    private fun saveState() {
        runCatching {
            JavaCoreEngine.atomicWrite(stateFile, stateJson.toString(2))
        }
    }

    private fun componentsRecord(): JSONObject {
        if (!stateJson.has("components")) {
            stateJson.put("components", JSONObject())
        }
        return stateJson.getJSONObject("components")
    }

    fun detectDeviceCompatibility(mcVersion: String, requiredJavaMajor: Int, requiredBytes: Long, catalogError: String?): DeviceCompatibility {
        val abi = JavaCoreEngine.targetAbi()
        val statFs = runCatching { StatFs(runtimeDir.absolutePath) }.getOrNull()
            ?: runCatching { StatFs(filesRoot.absolutePath) }.getOrNull()
        val freeBytes = statFs?.availableBytes ?: 0L
        val totalBytes = statFs?.totalBytes ?: 0L
        val online = isInternetAvailable()
        val enoughStorage = freeBytes == 0L || freeBytes >= requiredBytes + (128L * 1024L * 1024L)
        val sdkSupported = Build.VERSION.SDK_INT >= JavaRuntimeManager.MIN_ANDROID_SDK
        val mergedError = when {
            !sdkSupported -> "Android ${Build.VERSION.RELEASE} (API ${Build.VERSION.SDK_INT}) tidak didukung. Minimum Android 8.0 (API 26)."
            !JavaRuntimeManager.isValidAbi(abi) -> "Arsitektur CPU '$abi' tidak didukung. Hanya arm64-v8a dan armeabi-v7a yang didukung."
            else -> catalogError
        }
        return DeviceCompatibility(
            selectedAbi = abi,
            androidVersion = Build.VERSION.RELEASE ?: "unknown",
            sdkInt = Build.VERSION.SDK_INT,
            cpuArch = System.getProperty("os.arch") ?: abi,
            mcVersion = mcVersion,
            requiredJavaMajor = requiredJavaMajor,
            freeStorageBytes = freeBytes,
            totalStorageBytes = totalBytes,
            internetConnected = online,
            enoughStorage = enoughStorage,
            catalogError = mergedError
        )
    }

    private fun isInternetAvailable(): Boolean {
        return runCatching {
            val cm = context.getSystemService(Context.CONNECTIVITY_SERVICE) as? ConnectivityManager
                ?: return false
            val network = cm.activeNetwork ?: return false
            val caps = cm.getNetworkCapabilities(network) ?: return false
            caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)
        }.getOrDefault(false)
    }

    private fun openOfficialConnection(
        rawUrl: String,
        method: String = "GET",
        extraHeaders: Map<String, String> = emptyMap(),
        connectTimeoutMs: Int = 15000,
        readTimeoutMs: Int = 30000
    ): Pair<HttpURLConnection, String> {
        var current = rawUrl
        repeat(MAX_REDIRECTS) {
            val validatedUrl: URL = JavaCoreEngine.assertOfficialHttps(current)
            val conn = (validatedUrl.openConnection() as HttpURLConnection).apply {
                instanceFollowRedirects = false
                requestMethod = method
                connectTimeout = connectTimeoutMs
                readTimeout = readTimeoutMs
                setRequestProperty("User-Agent", USER_AGENT)
                setRequestProperty("Connection", "keep-alive")
                extraHeaders.forEach { (k, v) -> setRequestProperty(k, v) }
            }
            val code = conn.responseCode
            if (code in 300..399) {
                val loc = conn.getHeaderField("Location")
                conn.disconnect()
                if (loc.isNullOrBlank()) {
                    throw IllegalStateException("Redirect tanpa header Location dari $current")
                }
                current = URL(validatedUrl, loc).toString()
            } else {
                return Pair(conn, current)
            }
        }
        throw IllegalStateException("Terlalu banyak redirect saat mengakses $rawUrl")
    }

    private fun fetchText(url: String, accept: String? = null): String {
        val headers = if (accept != null) mapOf("Accept" to accept) else emptyMap()
        val (conn, _) = openOfficialConnection(url, "GET", headers, 15000, 20000)
        try {
            val code = conn.responseCode
            if (code !in 200..299) {
                throw IllegalStateException("HTTP $code dari $url")
            }
            return conn.inputStream.bufferedReader(Charsets.UTF_8).use { it.readText() }
        } finally {
            conn.disconnect()
        }
    }

    private data class ArchiveProbeResult(val ok: Boolean, val contentLength: Long, val error: String? = null)

    private fun probeContentLength(url: String): Long = probeDownloadableArchive(url).contentLength

    private fun probeDownloadableArchive(url: String): ArchiveProbeResult {
        if (!isAndroidRuntimeUrlAllowed(url)) {
            return ArchiveProbeResult(false, 0L, "URL bukan arsip OpenJDK Android yang didukung")
        }
        val headRes = runCatching {
            val (conn, _) = openOfficialConnection(
                url,
                "HEAD",
                mapOf("Accept-Encoding" to "identity"),
                7000,
                7000
            )
            try {
                val code = conn.responseCode
                if (code in 200..299) {
                    val len = conn.getHeaderFieldLong("Content-Length", 0L).coerceAtLeast(0L)
                    ArchiveProbeResult(true, len, null)
                } else {
                    ArchiveProbeResult(false, 0L, "HTTP $code")
                }
            } finally {
                conn.disconnect()
            }
        }
        if (headRes.isSuccess && headRes.getOrThrow().ok) {
            return headRes.getOrThrow()
        }
        // Fallback: some CDNs disallow HEAD — probe byte 0 with Range GET.
        val rangeRes = runCatching {
            val (conn, _) = openOfficialConnection(
                url,
                "GET",
                mapOf("Accept-Encoding" to "identity", "Range" to "bytes=0-0"),
                8000,
                8000
            )
            try {
                val code = conn.responseCode
                when (code) {
                    206 -> {
                        val cr = parseContentRange(conn.getHeaderField("Content-Range"))
                        val total = cr?.total ?: conn.getHeaderFieldLong("Content-Length", 0L).coerceAtLeast(0L)
                        ArchiveProbeResult(true, total, null)
                    }
                    in 200..299 -> {
                        val len = conn.getHeaderFieldLong("Content-Length", 0L).coerceAtLeast(0L)
                        ArchiveProbeResult(true, len, null)
                    }
                    else -> ArchiveProbeResult(false, 0L, "HTTP $code")
                }
            } finally {
                conn.disconnect()
            }
        }
        return rangeRes.getOrElse { err ->
            ArchiveProbeResult(false, 0L, err.message ?: err.javaClass.simpleName)
        }
    }

    private fun isAndroidRuntimeUrlAllowed(url: String): Boolean {
        if (url.startsWith("asset://")) return true
        val lower = url.lowercase()
        val forbiddenDesktop = listOf("linux-x64", "x86_64", "amd64", "windows", "macos", "darwin", "-x86.", "android-x86")
        if (lower.contains(".tar.xz") && forbiddenDesktop.any { lower.contains(it) }) {
            return false
        }
        return true
    }

    private fun resolveCatalog(mcVersion: String, forceRefresh: Boolean): CachedCatalog {
        val abi = JavaCoreEngine.targetAbi()
        val cleanMc = mcVersion.trim().ifBlank { "1.21.4" }
        val existing = cachedCatalog
        if (!forceRefresh && existing != null &&
            existing.mcVersion == cleanMc &&
            existing.abi == abi &&
            System.currentTimeMillis() - existing.fetchedAtMs < CACHE_TTL_MS
        ) {
            return existing
        }

        val errors = mutableListOf<String>()
        val targetSuffix = if (abi == "arm64-v8a") "android-arm64.tar.xz" else "android-arm.tar.xz"

        val offlinePack = loadOfflinePack(abi)

        // 1. Android OpenJDK builds — prefer bundled APK offline-pack first, fall back to AngelAuraMC API/releases
        data class JreMeta(val version: String, val tag: String, val url: String, val size: Long, val sha256: String?, val sourceLabel: String, val error: String?)
        val jreMap = mutableMapOf<Int, JreMeta>()
        for (major in listOf(8, 17, 21, 25)) {
            val bundled = offlinePack?.components?.get("java$major")?.artifacts?.firstOrNull()
            if (bundled != null) {
                jreMap[major] = JreMeta(
                    version = offlinePack.components["java$major"]?.version ?: "OpenJDK $major ($abi, offline-pack)",
                    tag = "offline-pack-jre$major",
                    url = bundled.url,
                    size = bundled.sizeBytes,
                    sha256 = bundled.sha256,
                    sourceLabel = "Bundled Offline (APK)",
                    error = null
                )
            }
        }
        val missingJreMajors = listOf(8, 17, 21, 25).filter { !jreMap.containsKey(it) }
        if (missingJreMajors.isNotEmpty()) {
            runCatching {
                val body = fetchText(
                    OPENJDK_RELEASES_API_URL,
                    "application/vnd.github+json"
                )
                val releases = JSONArray(body)
                for (major in missingJreMajors) {
                    val assetName = "jre$major-$targetSuffix"
                    val preferredTag = "download_jre$major"
                    val orderedIndices = (0 until releases.length()).sortedByDescending { idx ->
                        if (releases.getJSONObject(idx).optString("tag_name") == preferredTag) 1 else 0
                    }
                    var found: JreMeta? = null
                    for (i in orderedIndices) {
                        val rel = releases.getJSONObject(i)
                        val tag = rel.optString("tag_name")
                        val published = rel.optString("published_at").take(10)
                        val assets = rel.optJSONArray("assets") ?: continue
                        for (j in 0 until assets.length()) {
                            val asset = assets.getJSONObject(j)
                            if (asset.optString("name") == assetName) {
                                val digestRaw = asset.optString("digest", "")
                                val sha256 = if (digestRaw.startsWith("sha256:")) digestRaw.removePrefix("sha256:").lowercase() else null
                                found = JreMeta(
                                    version = "OpenJDK $major ($abi${if (published.isNotBlank()) ", $published" else ""})",
                                    tag = tag,
                                    url = asset.getString("browser_download_url"),
                                    size = asset.optLong("size", 0L),
                                    sha256 = sha256,
                                    sourceLabel = "AngelAuraMC OpenJDK",
                                    error = null
                                )
                                break
                            }
                        }
                        if (found != null) break
                    }
                    if (found != null) {
                        jreMap[major] = found
                    }
                }
            }.onFailure { err ->
                errors.add("OpenJDK API: ${err.message}")
            }
            // Fall back to canonical direct GitHub release URLs (dedicated tag first, then AngelAuraMC unified `download` tag).
            // Never fall back to desktop Linux or x86_64 builds.
            for (major in missingJreMajors) {
                if (!jreMap.containsKey(major)) {
                    val assetName = "jre$major-$targetSuffix"
                    val candidateTags = listOf("download_jre$major", "download")
                    var resolvedMeta: JreMeta? = null
                    val tagErrors = mutableListOf<String>()
                    for (tag in candidateTags) {
                        val directUrl = "$OPENJDK_RELEASES_DOWNLOAD_BASE/$tag/$assetName"
                        val probeResult = probeDownloadableArchive(directUrl)
                        if (probeResult.ok) {
                            resolvedMeta = JreMeta(
                                version = "OpenJDK $major ($abi)",
                                tag = tag,
                                url = directUrl,
                                size = probeResult.contentLength,
                                sha256 = null,
                                sourceLabel = if (tag == "download") "AngelAuraMC OpenJDK (fallback)" else "AngelAuraMC OpenJDK",
                                error = null
                            )
                            break
                        } else {
                            tagErrors.add("$tag: ${probeResult.error}")
                        }
                    }
                    if (resolvedMeta != null) {
                        jreMap[major] = resolvedMeta
                    } else {
                        val primaryTag = "download_jre$major"
                        val reason = when {
                            major == 25 -> "Runtime Java 25 ($abi) belum tersedia atau belum terverifikasi kompatibilitasnya."
                            else -> "Sumber runtime Android Java $major ($abi) tidak dapat dijangkau (${tagErrors.joinToString("; ")})."
                        }
                        jreMap[major] = JreMeta(
                            version = "OpenJDK $major ($abi)",
                            tag = primaryTag,
                            url = "$OPENJDK_RELEASES_DOWNLOAD_BASE/$primaryTag/$assetName",
                            size = 0L,
                            sha256 = null,
                            sourceLabel = "AngelAuraMC OpenJDK",
                            error = reason
                        )
                    }
                }
            }
        }

        // 2. LWJGL/JNA & required Java version — prefer bundled offline-pack first, fall back to Mojang manifest
        var requiredJavaMajor = 21
        var lwjglVersion = "unknown"
        var jnaVersion = "unknown"
        val lwjglArtifacts = mutableListOf<SetupArtifact>()
        val jnaArtifacts = mutableListOf<SetupArtifact>()
        var mojangErr: String? = null
        var lwjglSourceLabel = "Mojang Official + PojavLauncher"
        var jnaSourceLabel = "Mojang Official"

        val offlineLwjgl = offlinePack?.components?.get("lwjgl")
        val offlineJna = offlinePack?.components?.get("jna")
        if (offlineLwjgl != null && offlineLwjgl.artifacts.isNotEmpty()) {
            lwjglVersion = offlineLwjgl.version
            lwjglArtifacts.addAll(offlineLwjgl.artifacts)
            lwjglSourceLabel = offlineLwjgl.sourceLabel
        }
        if (offlineJna != null && offlineJna.artifacts.isNotEmpty()) {
            jnaVersion = offlineJna.version
            jnaArtifacts.addAll(offlineJna.artifacts)
            jnaSourceLabel = offlineJna.sourceLabel
        }

        val cachedMetaFile = File(versionsDir, "$cleanMc.json")
        if (cachedMetaFile.exists()) {
            runCatching {
                val meta = JSONObject(cachedMetaFile.readText(Charsets.UTF_8))
                requiredJavaMajor = meta.optJSONObject("javaVersion")?.optInt("majorVersion", 21) ?: 21
            }
        }

        val needLwjglFallback = lwjglArtifacts.isEmpty()
        val needJnaFallback = jnaArtifacts.isEmpty()
        if (needLwjglFallback || needJnaFallback) runCatching {
            val manifest = JSONObject(fetchText(JavaCoreEngine.MOJANG_MANIFEST_URL))
            val versions = manifest.getJSONArray("versions")
            var chosenUrl: String? = null
            var chosenId = cleanMc
            for (i in 0 until versions.length()) {
                val v = versions.getJSONObject(i)
                if (v.optString("id") == cleanMc) {
                    chosenUrl = v.optString("url")
                    chosenId = v.optString("id")
                    break
                }
            }
            if (chosenUrl == null && versions.length() > 0) {
                val fallback = (0 until versions.length())
                    .map { versions.getJSONObject(it) }
                    .firstOrNull { it.optString("id") == "1.21.4" }
                    ?: versions.getJSONObject(0)
                chosenUrl = fallback.optString("url")
                chosenId = fallback.optString("id")
            }
            if (chosenUrl == null) throw IllegalStateException("Versi Minecraft $cleanMc tidak ditemukan.")

            val metaRaw = fetchText(chosenUrl)
            val metaFile = File(versionsDir, "$chosenId.json")
            JavaCoreEngine.atomicWrite(metaFile, metaRaw)
            val meta = JSONObject(metaRaw)
            requiredJavaMajor = meta.optJSONObject("javaVersion")?.optInt("majorVersion", 8) ?: 8

            val libs = meta.optJSONArray("libraries") ?: JSONArray()
            val seenPaths = mutableSetOf<String>()
            for (i in 0 until libs.length()) {
                val lib = libs.getJSONObject(i)
                val name = lib.optString("name")
                if (name.contains(":natives-")) continue
                val artifact = lib.optJSONObject("downloads")?.optJSONObject("artifact") ?: continue
                val artPath = artifact.optString("path")
                val artUrl = artifact.optString("url")
                if (artPath.isBlank() || artUrl.isBlank() || !seenPaths.add(artPath)) continue

                val parts = name.split(":")
                val parsedVer = if (parts.size >= 3) parts[2] else "unknown"
                if (needLwjglFallback && (name.startsWith("org.lwjgl:") || name.startsWith("org.lwjgl.lwjgl:"))) {
                    if (lwjglVersion == "unknown") lwjglVersion = parsedVer
                    lwjglArtifacts.add(
                        SetupArtifact(
                            id = name,
                            fileName = File(artPath).name,
                            url = artUrl,
                            relativePath = "libraries/lwjgl/$chosenId/$artPath",
                            sizeBytes = artifact.optLong("size", 0L),
                            sha1 = artifact.optString("sha1").takeIf { it.isNotBlank() }?.lowercase(),
                            validateZip = true
                        )
                    )
                } else if (needJnaFallback && name.startsWith("net.java.dev.jna:")) {
                    if (jnaVersion == "unknown") jnaVersion = parsedVer
                    jnaArtifacts.add(
                        SetupArtifact(
                            id = name,
                            fileName = File(artPath).name,
                            url = artUrl,
                            relativePath = "libraries/jna/$chosenId/$artPath",
                            sizeBytes = artifact.optLong("size", 0L),
                            sha1 = artifact.optString("sha1").takeIf { it.isNotBlank() }?.lowercase(),
                            validateZip = true
                        )
                    )
                }
            }

            if (needLwjglFallback && lwjglVersion.startsWith("3.")) {
                val glfwUrl = "$POJAV_BASE/lwjgl3/lwjgl-glfw-classes.jar"
                lwjglArtifacts.add(
                    SetupArtifact(
                        id = "org.lwjgl:lwjgl-glfw-classes:android",
                        fileName = "lwjgl-glfw-classes.jar",
                        url = glfwUrl,
                        relativePath = "libraries/lwjgl/$chosenId/lwjgl-glfw-classes.jar",
                        sizeBytes = probeContentLength(glfwUrl),
                        validateZip = true
                    )
                )
            }
        }.onFailure { err ->
            mojangErr = err.message
            errors.add("Mojang: ${err.message}")
            val cachedMeta = File(versionsDir, "$cleanMc.json")
            if (cachedMeta.exists()) {
                runCatching {
                    val meta = JSONObject(cachedMeta.readText(Charsets.UTF_8))
                    requiredJavaMajor = meta.optJSONObject("javaVersion")?.optInt("majorVersion", 8) ?: 8
                }
            }
        }

        // 3. authlib-injector — prefer bundled APK offline-pack first, fall back to yushi.moe
        var authlibVer = "unknown"
        val authlibArtifacts = mutableListOf<SetupArtifact>()
        var authlibErr: String? = null
        var authlibSourceLabel = "yushi.moe Official"
        val offlineAuth = offlinePack?.components?.get("authlib-injector")
        if (offlineAuth != null && offlineAuth.artifacts.isNotEmpty()) {
            authlibVer = offlineAuth.version
            authlibArtifacts.addAll(offlineAuth.artifacts)
            authlibSourceLabel = offlineAuth.sourceLabel
        } else {
            runCatching {
                val authJson = JSONObject(fetchText("https://authlib-injector.yushi.moe/artifact/latest.json"))
                val ver = authJson.getString("version")
                val buildNum = authJson.optInt("build_number", 0)
                val dlUrl = authJson.getString("download_url")
                val sha256 = authJson.optJSONObject("checksums")?.optString("sha256")?.takeIf { it.isNotBlank() }?.lowercase()
                authlibVer = "v$ver (build $buildNum)"
                authlibArtifacts.add(
                    SetupArtifact(
                        id = "authlib-injector",
                        fileName = "authlib-injector-$ver.jar",
                        url = dlUrl,
                        relativePath = "libraries/authlib-injector/authlib-injector-$ver.jar",
                        sizeBytes = probeContentLength(dlUrl),
                        sha256 = sha256,
                        validateZip = true
                    )
                )
            }.onFailure { err ->
                authlibErr = err.message
                errors.add("authlib-injector: ${err.message}")
            }
        }

        // 4. caciocavallo / caciocavallo17 / launcher security pack — prefer bundled APK offline-pack
        val offlineCacio8 = offlinePack?.components?.get("caciocavallo")
        val cacio8Artifacts = offlineCacio8?.artifacts?.takeIf { it.isNotEmpty() }
            ?: CACIOCAVALLO_FILES.map { file ->
                val url = "$POJAV_BASE/caciocavallo/$file"
                SetupArtifact("caciocavallo:$file", file, url, "libraries/caciocavallo/$file", 0L, validateZip = true)
            }
        val offlineCacio17 = offlinePack?.components?.get("caciocavallo17")
        val cacio17Artifacts = offlineCacio17?.artifacts?.takeIf { it.isNotEmpty() }
            ?: CACIOCAVALLO17_FILES.map { file ->
                val url = "$POJAV_BASE/caciocavallo17/$file"
                SetupArtifact("caciocavallo17:$file", file, url, "libraries/caciocavallo17/$file", 0L, validateZip = true)
            }
        val offlineCore = offlinePack?.components?.get("launcher-core")
        val coreArtifacts = offlineCore?.artifacts?.takeIf { it.isNotEmpty() }
            ?: SECURITY_FILES.map { (file, isJar) ->
                val url = "$POJAV_BASE/security/$file"
                SetupArtifact("security:$file", file, url, "libraries/launcher-core/$file", 0L, validateZip = isJar)
            }

        val reqJavaId = when {
            requiredJavaMajor <= 8 -> "java8"
            requiredJavaMajor <= 17 -> "java17"
            requiredJavaMajor <= 21 -> "java21"
            else -> "java25"
        }

        val entries = LinkedHashMap<String, CatalogEntry>()
        fun addJava(id: String, major: Int, desc: String) {
            val info = jreMap[major]
            val availInfo = info?.takeIf { it.url.isNotBlank() && it.error == null }
            val avail = availInfo != null
            val arts = if (availInfo != null) {
                listOf(
                    SetupArtifact(
                        id = "jre$major-$abi",
                        fileName = "jre$major-$targetSuffix",
                        url = availInfo.url,
                        relativePath = ".downloads/jre$major-$targetSuffix",
                        sizeBytes = availInfo.size,
                        sha256 = availInfo.sha256,
                        extractTarXzTo = "runtime/java$major/$abi"
                    )
                )
            } else emptyList()
            entries[id] = CatalogEntry(
                id = id,
                name = "Java $major",
                description = desc,
                version = info?.version ?: "OpenJDK $major ($abi)",
                sourceKey = "$abi:${info?.sha256 ?: info?.tag ?: "jre$major"}",
                sourceLabel = info?.sourceLabel ?: "AngelAuraMC OpenJDK",
                required = reqJavaId == id,
                compatible = avail,
                incompatibilityReason = if (avail) null else info?.error ?: "Metadata runtime tidak tersedia.",
                artifacts = arts,
                totalBytes = arts.sumOf { it.sizeBytes }
            )
        }

        addJava("java8", 8, "Untuk Minecraft 1.16 ke bawah")
        addJava("java17", 17, "Untuk Minecraft 1.17–1.20.4")
        addJava("java21", 21, "Untuk Minecraft 1.20.5–1.21.x")
        addJava("java25", 25, "Untuk Minecraft 26.1+ / eksperimental")

        entries["lwjgl"] = CatalogEntry(
            id = "lwjgl",
            name = if (lwjglVersion != "unknown") "LWJGL ${lwjglVersion.substringBefore(" ")}" else "LWJGL",
            description = "Grafis, suara & input (MC $cleanMc)",
            version = if (lwjglVersion != "unknown") lwjglVersion else "MC $cleanMc",
            sourceKey = "$cleanMc:$lwjglVersion:${lwjglArtifacts.size}",
            sourceLabel = lwjglSourceLabel,
            required = true,
            compatible = lwjglArtifacts.isNotEmpty(),
            incompatibilityReason = if (lwjglArtifacts.isNotEmpty()) null else mojangErr ?: "Metadata LWJGL tidak tersedia.",
            artifacts = lwjglArtifacts,
            totalBytes = lwjglArtifacts.sumOf { it.sizeBytes }
        )
        entries["jna"] = CatalogEntry(
            id = "jna",
            name = "JNA",
            description = "Akses fungsi native (MC $cleanMc)",
            version = if (jnaVersion != "unknown") jnaVersion else "MC $cleanMc",
            sourceKey = "$cleanMc:$jnaVersion:${jnaArtifacts.size}",
            sourceLabel = jnaSourceLabel,
            required = true,
            compatible = jnaArtifacts.isNotEmpty(),
            incompatibilityReason = if (jnaArtifacts.isNotEmpty()) null else mojangErr ?: "Metadata JNA tidak tersedia.",
            artifacts = jnaArtifacts,
            totalBytes = jnaArtifacts.sumOf { it.sizeBytes }
        )
        entries["authlib-injector"] = CatalogEntry(
            id = "authlib-injector",
            name = "authlib-injector",
            description = "Login akun eksternal",
            version = authlibVer,
            sourceKey = authlibArtifacts.firstOrNull()?.sha256 ?: authlibVer,
            sourceLabel = authlibSourceLabel,
            required = true,
            compatible = authlibArtifacts.isNotEmpty(),
            incompatibilityReason = if (authlibArtifacts.isNotEmpty()) null else authlibErr ?: "Metadata authlib-injector tidak tersedia.",
            artifacts = authlibArtifacts,
            totalBytes = authlibArtifacts.sumOf { it.sizeBytes }
        )
        entries["caciocavallo"] = CatalogEntry(
            id = "caciocavallo",
            name = "caciocavallo",
            description = "Tampilan AWT Java 8",
            version = offlineCacio8?.version ?: "1.10-SNAPSHOT",
            sourceKey = "cacio8:${CACIOCAVALLO_FILES.joinToString(",")}",
            sourceLabel = offlineCacio8?.sourceLabel ?: "PojavLauncher Official",
            required = requiredJavaMajor <= 8,
            compatible = true,
            incompatibilityReason = null,
            artifacts = cacio8Artifacts,
            totalBytes = offlineCacio8?.totalBytes ?: 0L
        )
        entries["caciocavallo17"] = CatalogEntry(
            id = "caciocavallo17",
            name = "caciocavallo 17",
            description = "Tampilan AWT Java 17+",
            version = offlineCacio17?.version ?: "1.18-SNAPSHOT",
            sourceKey = "cacio17:${CACIOCAVALLO17_FILES.joinToString(",")}",
            sourceLabel = offlineCacio17?.sourceLabel ?: "PojavLauncher Official",
            required = requiredJavaMajor >= 17,
            compatible = true,
            incompatibilityReason = null,
            artifacts = cacio17Artifacts,
            totalBytes = offlineCacio17?.totalBytes ?: 0L
        )
        entries["launcher-core"] = CatalogEntry(
            id = "launcher-core",
            name = "Komponen launcher",
            description = "Policy keamanan & patch Log4j",
            version = offlineCore?.version ?: "v3_openjdk security pack",
            sourceKey = "sec:${SECURITY_FILES.joinToString(",") { it.first }}",
            sourceLabel = offlineCore?.sourceLabel ?: "PojavLauncher Official",
            required = true,
            compatible = true,
            incompatibilityReason = null,
            artifacts = coreArtifacts,
            totalBytes = offlineCore?.totalBytes ?: 0L
        )
        val rendererCheck = runCatching { probeRendererDependencies(abi) }.getOrNull()
        val rendererCompat = rendererCheck?.first != false
        val rendererDetail = rendererCheck?.second ?: "Dependency renderer siap diverifikasi."
        entries["renderer-deps"] = CatalogEntry(
            id = "renderer-deps",
            name = "Dependency renderer",
            description = "Validasi EGL/OpenGL ES & native renderer ($abi)",
            version = "libnexora_renderer ($abi)",
            sourceKey = "renderer-deps:$abi:v1",
            sourceLabel = "Native Bridge & RendererManager",
            required = true,
            compatible = rendererCompat,
            incompatibilityReason = if (rendererCompat) null else rendererDetail,
            artifacts = emptyList(),
            totalBytes = 0L
        )

        val result = CachedCatalog(
            fetchedAtMs = System.currentTimeMillis(),
            mcVersion = cleanMc,
            abi = abi,
            requiredJavaMajor = requiredJavaMajor,
            entries = entries,
            error = if (errors.isNotEmpty()) errors.joinToString(" | ") else null
        )
        if (errors.isEmpty()) {
            cachedCatalog = result
        }
        return result
    }

    private fun safeChild(relativePath: String): File {
        val baseCanonical: File = canonicalFileSafe(filesRoot)
        val target: File = canonicalFileSafe(File(baseCanonical, relativePath))
        require(target.path == baseCanonical.path || target.path.startsWith(baseCanonical.path + File.separator)) {
            "Akses path di luar direktori aplikasi ditolak: $relativePath"
        }
        return target
    }

    private fun relativeToRuntimeParent(file: File): String {
        val baseCanonical = canonicalFileSafe(runtimeParentDir)
        val targetCanonical = canonicalFileSafe(file)
        require(
            targetCanonical.path == baseCanonical.path ||
                targetCanonical.path.startsWith(baseCanonical.path + File.separator)
        ) {
            "Path runtime berada di luar direktori internal aplikasi: ${targetCanonical.path}"
        }
        return targetCanonical.relativeTo(baseCanonical).path
    }

    private fun safeRuntimeChild(relativePath: String): File {
        val baseCanonical = canonicalFileSafe(runtimeParentDir)
        val target = canonicalFileSafe(File(baseCanonical, relativePath))
        require(target.path == baseCanonical.path || target.path.startsWith(baseCanonical.path + File.separator)) {
            "Akses path runtime di luar direktori internal aplikasi ditolak: $relativePath"
        }
        return target
    }

    private fun probeRendererDependencies(abi: String): Pair<Boolean, String> {
        if (!JavaRuntimeManager.isValidAbi(abi)) {
            return false to "Arsitektur ABI '$abi' tidak didukung untuk renderer native."
        }
        val capsRaw = runCatching { NativeBridge.safeProbeGraphicsCaps() }.getOrDefault("")
        val caps = runCatching { JSONObject(capsRaw) }.getOrNull()
        val nativeLoaded = caps?.optBoolean("nativeLoaded", false) == true ||
            caps?.optBoolean("ok", false) == true
        val glesVer = caps?.optString("glesVersion").orEmpty()
            .ifBlank { caps?.optString("glVersion").orEmpty() }
        val gpuName = caps?.optString("renderer").orEmpty()
            .ifBlank { caps?.optString("gpuRenderer").orEmpty() }
        val installedCustom = runCatching {
            val base = File(context.getExternalFilesDir(null) ?: context.filesDir, "renderers")
            val dirs = base.listFiles { f -> f.isDirectory }.orEmpty()
            val valid = mutableListOf<String>()
            val rm = com.nexora.launcher.renderer.RendererManager()
            for (d in dirs) {
                val res = runCatching { JSONObject(rm.verifyRenderer(d.name)) }.getOrNull()
                if (res?.optBoolean("ok", false) == true) valid.add(d.name)
            }
            valid
        }.getOrDefault(emptyList())

        val detail = buildString {
            append(if (nativeLoaded) "libnexora_renderer.so OK" else "Native bridge belum termuat (akan diuji ulang)")
            if (glesVer.isNotBlank()) append(" · $glesVer")
            if (gpuName.isNotBlank()) append(" · $gpuName")
            if (installedCustom.isNotEmpty()) append(" · Backend: ${installedCustom.joinToString(", ")}")
        }
        return if (nativeLoaded || caps == null || capsRaw.isBlank()) {
            // Do not falsely fail before native EGL context probe on devices where caps JSON is minimal;
            // only mark incompatible when native library explicitly reports ABI/link failure.
            val errMsg = caps?.optString("error").orEmpty()
            if (errMsg.contains("ABI mismatch", ignoreCase = true) ||
                errMsg.contains("wrong ELF class", ignoreCase = true)
            ) {
                false to errMsg
            } else {
                true to detail
            }
        } else {
            val errMsg = caps.optString("error").ifBlank { detail }
            if (errMsg.contains("not loaded", ignoreCase = true) ||
                errMsg.contains("unsatisfied", ignoreCase = true) ||
                errMsg.contains("missing", ignoreCase = true)
            ) {
                false to "Dependency renderer native bermasalah: $errMsg"
            } else {
                true to detail
            }
        }
    }

    private data class DiskIntegrityResult(
        val intact: Boolean,
        val outdated: Boolean,
        val verifiedBytes: Long,
        val failureReason: String? = null
    )

    private fun checkDiskIntegrity(id: String, entry: CatalogEntry): Triple<Boolean, Boolean, Long> {
        val res = checkDiskIntegrityWithReason(id, entry)
        return Triple(res.intact, res.outdated, res.verifiedBytes)
    }

    private fun checkDiskIntegrityWithReason(id: String, entry: CatalogEntry): DiskIntegrityResult {
        val rec = componentsRecord().optJSONObject(id) ?: return DiskIntegrityResult(false, false, 0L)
        if (id == "renderer-deps") {
            val currentAbi = JavaCoreEngine.targetAbi()
            val savedAbi = rec.optString("abi")
            val verified = rec.optBoolean("rendererVerified", false)
            if (!verified || (savedAbi.isNotBlank() && savedAbi != currentAbi)) {
                return DiskIntegrityResult(false, false, 0L, "Verifikasi renderer belum selesai atau ABI berubah ($savedAbi -> $currentAbi).")
            }
            val (ok, detail) = probeRendererDependencies(currentAbi)
            if (!ok) return DiskIntegrityResult(false, false, 0L, detail)
            return DiskIntegrityResult(true, false, 0L)
        }
        val major = javaMajorFromId(id)
        val marker = rec.optString("extractedMarkerPath").takeIf { it.isNotBlank() }
        if (major != null) {
            if (Build.VERSION.SDK_INT < JavaRuntimeManager.MIN_ANDROID_SDK) {
                return DiskIntegrityResult(false, false, 0L, "Android API ${Build.VERSION.SDK_INT} tidak didukung (minimum API 26).")
            }
            val savedAbi = rec.optString("abi")
            val currentAbi = JavaCoreEngine.targetAbi()
            if (!JavaRuntimeManager.isValidAbi(currentAbi)) {
                return DiskIntegrityResult(false, false, 0L, "ABI perangkat tidak didukung: $currentAbi.")
            }
            if (savedAbi.isNotBlank() && savedAbi != currentAbi) {
                return DiskIntegrityResult(false, false, 0L, "ABI tersimpan ($savedAbi) tidak cocok dengan perangkat ($currentAbi).")
            }
            if (marker == null) {
                return DiskIntegrityResult(false, false, 0L, "Path marker libjvm.so kosong di setup_state.json.")
            }
            val file = runCatching { safeRuntimeChild(marker) }.getOrNull()
                ?: return DiskIntegrityResult(false, false, 0L, "Path libjvm.so tidak valid atau di luar direktori internal: $marker.")
            val runtimeCanonical = canonicalFileSafe(runtimeDir)
            if (!file.path.startsWith(runtimeCanonical.path + File.separator)) {
                return DiskIntegrityResult(false, false, 0L, "libjvm.so berada di luar direktori runtime internal (${file.path}).")
            }
            if (!file.isFile || file.length() <= 1024L || !file.canRead()) {
                return DiskIntegrityResult(false, false, 0L, "libjvm.so hilang, kosong, atau tidak bisa dibaca (${file.length()} byte).")
            }
            val expectedClass = if (currentAbi == "arm64-v8a") 2 else 1
            val expectedMachine = if (currentAbi == "arm64-v8a") 183 else 40
            if (readElfClass(file) != expectedClass || readElfMachine(file) != expectedMachine) {
                return DiskIntegrityResult(false, false, 0L, "Header ELF libjvm.so tidak cocok dengan $currentAbi.")
            }
            val runtimeBase = File(runtimeCanonical, "java$major/$currentAbi").let { perAbi ->
                if (perAbi.isDirectory && findFileRecursive(perAbi, "libjvm.so", 6) != null) perAbi
                else File(runtimeCanonical, "internal-$major")
            }
            if (!runtimeBase.isDirectory) {
                return DiskIntegrityResult(false, false, 0L, "Direktori runtime tidak ditemukan: ${runtimeBase.name}.")
            }
            val javaHome = JavaRuntimeManager.findJavaHome(file, runtimeBase)
            val releaseMeta = JavaRuntimeManager.parseReleaseMetadata(File(javaHome, "release"))
            if (releaseMeta.javaVersion != null && !JvmProbeService.versionMatchesMajor(releaseMeta.javaVersion, major)) {
                return DiskIntegrityResult(false, false, 0L, "Versi release Java (${releaseMeta.javaVersion}) tidak cocok dengan Java $major.")
            }
            if (releaseMeta.osArch != null && !JvmProbeService.osArchMatchesAbi(releaseMeta.osArch, currentAbi)) {
                return DiskIntegrityResult(false, false, 0L, "OS_ARCH release (${releaseMeta.osArch}) tidak cocok dengan $currentAbi.")
            }
            val missing = JavaRuntimeManager.REQUIRED_NATIVE_LIBS.filter { libName ->
                if (libName == "libjvm.so") false
                else JavaRuntimeManager.findFileRecursive(javaHome, libName, 6)?.let { lib ->
                    lib.isFile && lib.length() > 0L && lib.canRead() &&
                        readElfClass(lib) == expectedClass && readElfMachine(lib) == expectedMachine
                } != true
            }
            if (missing.isNotEmpty()) {
                return DiskIntegrityResult(false, false, 0L, "Library native belum lengkap atau ABI tidak cocok: ${missing.joinToString(", ")}.")
            }
            val cfgFile = File(runtimeBase, "runtime_config.json")
            if (!cfgFile.isFile) {
                return DiskIntegrityResult(false, false, 0L, "runtime_config.json tidak ditemukan di ${runtimeBase.name}.")
            }
            val cfg = runCatching { JSONObject(cfgFile.readText(Charsets.UTF_8)) }.getOrNull()
                ?: return DiskIntegrityResult(false, false, 0L, "runtime_config.json rusak (JSON tidak valid).")
            if (cfg.optInt("majorVersion", -1) != major || cfg.optString("abi") != currentAbi) {
                return DiskIntegrityResult(false, false, 0L, "Metadata runtime_config.json tidak cocok (major=${cfg.optInt("majorVersion", -1)}, abi=${cfg.optString("abi")}).")
            }
            val cfgJvmPath = cfg.optString("libjvmPath")
            if (cfgJvmPath.isBlank()) {
                return DiskIntegrityResult(false, false, 0L, "libjvmPath kosong di runtime_config.json.")
            }
            val cfgJvmFile = runCatching {
                val raw = File(cfgJvmPath)
                if (raw.isAbsolute) canonicalFileSafe(raw) else safeRuntimeChild(cfgJvmPath)
            }.getOrNull() ?: return DiskIntegrityResult(false, false, 0L, "libjvmPath tidak valid di runtime_config.json: $cfgJvmPath.")
            if (cfgJvmFile.path != canonicalFileSafe(file).path) {
                return DiskIntegrityResult(false, false, 0L, "libjvmPath di runtime_config.json tidak sinkron dengan libjvm.so terpasang.")
            }
            val jvmVerified = cfg.optBoolean("jvmVerified", false) && cfg.optBoolean("testPassed", false)
            if (!jvmVerified) {
                return DiskIntegrityResult(false, false, 0L, "Runtime Java $major belum lulus verifikasi boot JVM.")
            }
            if (rec.has("testPassed") && !rec.optBoolean("testPassed", false)) {
                return DiskIntegrityResult(false, false, 0L, "Status verifikasi JVM sebelumnya gagal.")
            }
            val savedKey = rec.optString("sourceKey")
            val outdated = entry.sourceKey.isNotBlank() &&
                !entry.sourceKey.contains("missing-") &&
                entry.compatible &&
                savedKey.isNotBlank() && savedKey != entry.sourceKey
            return DiskIntegrityResult(true, outdated, rec.optLong("totalBytes", entry.totalBytes))
        }
        if (marker != null) {
            val file = safeChild(marker)
            if (!file.exists() || file.length() <= 0L) {
                return DiskIntegrityResult(false, false, 0L, "File marker komponen hilang: $marker.")
            }
            return DiskIntegrityResult(true, false, rec.optLong("totalBytes", entry.totalBytes))
        }

        val filesArr = rec.optJSONArray("files") ?: return DiskIntegrityResult(false, false, 0L, "Daftar file komponen tidak ditemukan.")
        if (filesArr.length() == 0) return DiskIntegrityResult(false, false, 0L, "Daftar file komponen kosong.")
        var verifiedBytes = 0L
        for (i in 0 until filesArr.length()) {
            val fObj = filesArr.getJSONObject(i)
            val rel = fObj.optString("relativePath")
            val expectedSize = fObj.optLong("sizeBytes", 0L)
            val f = safeChild(rel)
            if (!f.exists() || f.length() <= 0L || (expectedSize > 0L && f.length() != expectedSize)) {
                return DiskIntegrityResult(false, false, verifiedBytes, "File komponen hilang atau ukurannya berubah: $rel.")
            }
            verifiedBytes += f.length()
        }
        val savedKey = rec.optString("sourceKey")
        val outdated = entry.sourceKey.isNotBlank() &&
            entry.sourceKey != "unknown" &&
            !entry.sourceKey.endsWith(":0") &&
            savedKey.isNotBlank() && savedKey != entry.sourceKey
        return DiskIntegrityResult(true, outdated, verifiedBytes)
    }

    fun isInternetCurrentlyAvailable(): Boolean = isInternetAvailable()

    fun isComponentBundledOffline(componentId: String, mcVersion: String): Boolean {
        if (componentId == "renderer-deps") return true
        val catalog = resolveCatalog(mcVersion, false)
        val entry = catalog.entries[componentId] ?: return false
        return entry.artifacts.isNotEmpty() && entry.artifacts.all { it.url.startsWith("asset://") }
    }

    private fun loadOfflinePack(abi: String): OfflinePackManifest? {
        if (!offlinePackLoaded) {
            synchronized(this) {
                if (!offlinePackLoaded) {
                    cachedOfflinePack = runCatching {
                        val raw = context.assets.open("offline-pack/offline_manifest.json")
                            .bufferedReader(Charsets.UTF_8)
                            .use { it.readText() }
                        val obj = JSONObject(raw)
                        val packAbi = obj.optString("abi")
                        val compsObj = obj.optJSONObject("components") ?: JSONObject()
                        val compMap = linkedMapOf<String, OfflineComponentBundle>()
                        val keys = compsObj.keys()
                        while (keys.hasNext()) {
                            val id = keys.next()
                            val c = compsObj.optJSONObject(id) ?: continue
                            val artsArr = c.optJSONArray("artifacts") ?: JSONArray()
                            val arts = mutableListOf<SetupArtifact>()
                            for (i in 0 until artsArr.length()) {
                                val a = artsArr.optJSONObject(i) ?: continue
                                val assetPath = a.optString("assetPath")
                                if (!assetPath.startsWith("offline-pack/")) continue
                                val relPath = a.optString("relativePath")
                                if (relPath.isBlank()) continue
                                val fn = a.optString("fileName", File(relPath).name)
                                if (javaMajorFromId(id) != null) {
                                    val expectedSuffix = if (packAbi == "arm64-v8a") "android-arm64.tar.xz" else "android-arm.tar.xz"
                                    val artAbi = a.optString("abi", packAbi)
                                    if (artAbi != packAbi || !fn.endsWith(expectedSuffix)) {
                                        continue
                                    }
                                }
                                arts.add(
                                    SetupArtifact(
                                        id = a.optString("id", id),
                                        fileName = fn,
                                        url = "asset://$assetPath",
                                        relativePath = relPath,
                                        sizeBytes = a.optLong("sizeBytes", 0L),
                                        sha256 = a.optString("sha256").takeIf { it.isNotBlank() }?.lowercase(),
                                        extractTarXzTo = if (a.isNull("extractTarXzTo")) null else a.optString("extractTarXzTo").takeIf { it.isNotBlank() },
                                        validateZip = a.optBoolean("validateZip", false)
                                    )
                                )
                            }
                            if (arts.isNotEmpty()) {
                                compMap[id] = OfflineComponentBundle(
                                    version = c.optString("version", "offline-pack"),
                                    sourceLabel = c.optString("sourceLabel", "Bundled Offline (APK)"),
                                    artifacts = arts,
                                    totalBytes = c.optLong("totalBytes", arts.sumOf { it.sizeBytes })
                                )
                            }
                        }
                        OfflinePackManifest(abi = packAbi, components = compMap)
                    }.getOrNull()
                    offlinePackLoaded = true
                }
            }
        }
        return cachedOfflinePack?.takeIf { it.abi == abi }
    }

    private fun copyAssetWithProgress(
        assetPath: String,
        destFile: File,
        expectedSize: Long,
        cancel: AtomicBoolean,
        onProgress: (done: Long, total: Long, speed: Long, eta: Long?) -> Unit
    ): Long {
        require(assetPath.startsWith("offline-pack/")) { "Asset path tidak diizinkan: $assetPath" }
        val tmpFile = File(destFile.parentFile, "${destFile.name}.part")
        var done = 0L
        val startedAt = System.currentTimeMillis()
        context.assets.open(assetPath).use { input ->
            FileOutputStream(tmpFile).use { output ->
                val buf = ByteArray(128 * 1024)
                while (true) {
                    if (cancel.get()) {
                        tmpFile.delete()
                        throw IllegalStateException("Instalasi offline dibatalkan.")
                    }
                    val read = input.read(buf)
                    if (read <= 0) break
                    output.write(buf, 0, read)
                    done += read
                    val elapsedSec = ((System.currentTimeMillis() - startedAt).coerceAtLeast(1L)) / 1000.0
                    val speed = (done / elapsedSec).toLong()
                    val tot = maxOf(expectedSize, done)
                    val eta = if (speed > 0L && tot > done) (tot - done) / speed else null
                    onProgress(done, tot, speed, eta)
                }
                output.fd.sync()
            }
        }
        if (destFile.exists()) destFile.delete()
        if (!tmpFile.renameTo(destFile)) {
            runCatching {
                tmpFile.copyTo(destFile, overwrite = true)
                tmpFile.delete()
            }.onFailure { err ->
                tmpFile.delete()
                throw IllegalStateException("Gagal menyalin paket offline ke ${destFile.name}: ${err.message ?: err.javaClass.simpleName}")
            }
        }
        return done
    }

    fun isComponentInstalledAndValid(componentId: String, mcVersion: String): Boolean {
        val catalog = resolveCatalog(mcVersion, false)
        val entry = catalog.entries[componentId] ?: return false
        val (intact, outdated, _) = checkDiskIntegrity(componentId, entry)
        return intact && !outdated
    }

    fun isComponentIncompatible(componentId: String, mcVersion: String): Pair<Boolean, String?> {
        val catalog = resolveCatalog(mcVersion, false)
        val entry = catalog.entries[componentId] ?: return false to null
        return if (!entry.compatible) true to (entry.incompatibilityReason ?: "Tidak kompatibel dengan perangkat ini.") else false to null
    }

    fun getRequiredInstallOrder(mcVersion: String): List<String> {
        val catalog = resolveCatalog(mcVersion, false)
        return catalog.entries.values
            .filter { it.required }
            .map { it.id }
    }

    /**
     * Queue order used by "Instal semua": checks & installs ALL Java versions
     * (Java 8 -> Java 17 -> Java 21 -> Java 25, skipping already valid and cleanly
     * marking incompatible ones), followed by all required launcher/game components
     * and any remaining compatible catalog components (such as caciocavallo for Java 8
     * and caciocavallo17 for Java 17+) so nothing in Siapkan Xora is skipped.
     */
    fun getInstallAllQueueOrder(mcVersion: String): List<String> {
        val catalog = resolveCatalog(mcVersion, false)
        val ordered = linkedSetOf<String>()
        for (javaId in listOf("java8", "java17", "java21", "java25")) {
            if (catalog.entries.containsKey(javaId)) {
                ordered.add(javaId)
            }
        }
        catalog.entries.values
            .filter { it.required }
            .forEach { ordered.add(it.id) }
        catalog.entries.values
            .forEach { ordered.add(it.id) }
        return ordered.toList()
    }

    fun setQueueOverlayState(
        active: Boolean,
        pausedOffline: Boolean,
        order: List<String>,
        activeComponentId: String?,
        activePhaseLabel: String? = null
    ) {
        queueActiveFlag = active
        queuePausedOfflineFlag = pausedOffline
        queueOrderOverride = order
        queueActiveComponentId = activeComponentId
        queueActivePhaseOverride = activePhaseLabel
    }

    fun markComponentQueued(componentId: String, attempt: Int = 0, maxAttempts: Int = MAX_QUEUE_ATTEMPTS) {
        val existing = liveProgress[componentId]
        liveProgress[componentId] = LiveProgress(
            status = RealSetupStatus.QUEUED,
            downloadedBytes = existing?.downloadedBytes ?: 0L,
            totalBytes = existing?.totalBytes ?: 0L,
            speedBytesPerSec = 0L,
            etaSeconds = null,
            error = null,
            attempt = attempt,
            maxAttempts = maxAttempts,
            retryable = true,
            phaseNote = "Menunggu giliran antrean"
        )
    }

    fun markComponentPausedOffline(componentId: String, message: String, attempt: Int = 0) {
        val existing = liveProgress[componentId]
        liveProgress[componentId] = LiveProgress(
            status = RealSetupStatus.PAUSED_OFFLINE,
            downloadedBytes = existing?.downloadedBytes ?: 0L,
            totalBytes = existing?.totalBytes ?: 0L,
            speedBytesPerSec = 0L,
            etaSeconds = null,
            error = message,
            attempt = attempt,
            maxAttempts = MAX_QUEUE_ATTEMPTS,
            retryable = true,
            phaseNote = "Menunggu koneksi internet kembali"
        )
    }

    fun markComponentRetrying(componentId: String, attempt: Int, maxAttempts: Int, reason: String) {
        val existing = liveProgress[componentId]
        liveProgress[componentId] = LiveProgress(
            status = RealSetupStatus.RETRYING,
            downloadedBytes = existing?.downloadedBytes ?: 0L,
            totalBytes = existing?.totalBytes ?: 0L,
            speedBytesPerSec = 0L,
            etaSeconds = null,
            error = "Percobaan ulang $attempt/$maxAttempts: $reason",
            attempt = attempt,
            maxAttempts = maxAttempts,
            retryable = true,
            phaseNote = "Mengunduh ulang ($attempt/$maxAttempts)"
        )
    }

    fun markComponentFailed(componentId: String, message: String, attempt: Int, retryable: Boolean) {
        val existing = liveProgress[componentId]
        liveProgress[componentId] = LiveProgress(
            status = RealSetupStatus.FAILED,
            downloadedBytes = existing?.downloadedBytes ?: 0L,
            totalBytes = existing?.totalBytes ?: 0L,
            speedBytesPerSec = 0L,
            etaSeconds = null,
            error = message,
            attempt = attempt,
            maxAttempts = MAX_QUEUE_ATTEMPTS,
            retryable = retryable
        )
    }

    fun clearComponentLiveState(componentId: String) {
        liveProgress.remove(componentId)
    }

    fun inspect(mcVersion: String, forceRefresh: Boolean = false): RealSetupSnapshot {
        val catalog = resolveCatalog(mcVersion, forceRefresh)
        val states = mutableListOf<SetupComponentState>()
        var totalReq = 0
        var installedReq = 0
        var failedReq = 0
        var queuedReq = 0
        var totalExpected = 0L
        var totalDownloaded = 0L
        var requiredRemaining = 0L
        var installingAny = false
        var dirtyState = false
        var activeName: String? = null
        var activePhase: String? = null
        val order = queueOrderOverride

        for ((id, entry) in catalog.entries) {
            val rec = componentsRecord().optJSONObject(id)
            val integrity = checkDiskIntegrityWithReason(id, entry)
            val intact = integrity.intact
            val outdated = integrity.outdated
            val verifiedBytes = integrity.verifiedBytes
            val live = liveProgress[id]

            val status: RealSetupStatus
            val dlBytes: Long
            var totBytes = if (entry.totalBytes > 0L) entry.totalBytes else rec?.optLong("totalBytes", 0L) ?: 0L
            var speed = 0L
            var eta: Long? = null
            var error: String? = null
            val attempt = live?.attempt ?: 0
            val maxAttempts = live?.maxAttempts ?: MAX_QUEUE_ATTEMPTS
            val retryable = live?.retryable ?: true
            val extractionPct = live?.extractionPct ?: if (intact) 100 else 0
            val extractedFiles = live?.extractedFiles ?: 0
            val validationNote = live?.phaseNote

            when {
                live != null && live.status in ACTIVE_STATUSES -> {
                    status = live.status
                    dlBytes = live.downloadedBytes
                    totBytes = maxOf(totBytes, live.totalBytes)
                    speed = live.speedBytesPerSec
                    eta = live.etaSeconds
                    error = live.error
                    installingAny = true
                    if (activeName == null || id == queueActiveComponentId) {
                        activeName = entry.name
                        activePhase = live.phaseNote ?: live.status.label
                    }
                }
                live != null && live.status == RealSetupStatus.PAUSED_OFFLINE -> {
                    status = RealSetupStatus.PAUSED_OFFLINE
                    dlBytes = live.downloadedBytes
                    totBytes = maxOf(totBytes, live.totalBytes)
                    error = live.error
                    if (activeName == null || id == queueActiveComponentId) {
                        activeName = entry.name
                        activePhase = live.phaseNote ?: status.label
                    }
                }
                live != null && live.status == RealSetupStatus.QUEUED -> {
                    status = RealSetupStatus.QUEUED
                    dlBytes = live.downloadedBytes
                    totBytes = maxOf(totBytes, live.totalBytes)
                    error = live.error
                }
                live != null && live.status == RealSetupStatus.FAILED -> {
                    status = if (!entry.compatible) RealSetupStatus.INCOMPATIBLE else RealSetupStatus.FAILED
                    dlBytes = live.downloadedBytes
                    totBytes = maxOf(totBytes, live.totalBytes)
                    error = live.error
                }
                intact -> {
                    status = if (outdated) RealSetupStatus.UPDATE_AVAILABLE else RealSetupStatus.INSTALLED
                    dlBytes = minOf(verifiedBytes, if (totBytes > 0L) totBytes else verifiedBytes)
                    totBytes = maxOf(totBytes, verifiedBytes)
                }
                !entry.compatible -> {
                    status = RealSetupStatus.INCOMPATIBLE
                    dlBytes = 0L
                    error = entry.incompatibilityReason ?: "Tidak kompatibel dengan perangkat ini."
                }
                else -> {
                    if (rec != null) {
                        val reason = integrity.failureReason ?: "File komponen hilang atau berubah di penyimpanan."
                        componentsRecord().remove(id)
                        dirtyState = true
                        status = RealSetupStatus.FAILED
                        dlBytes = 0L
                        error = reason
                        // Preserve the integrity failure reason across subsequent inspect() calls
                        // so finishQueue() never silently resets a broken install to "Belum diunduh".
                        liveProgress[id] = LiveProgress(
                            status = RealSetupStatus.FAILED,
                            downloadedBytes = 0L,
                            totalBytes = totBytes,
                            speedBytesPerSec = 0L,
                            etaSeconds = null,
                            error = reason,
                            attempt = attempt,
                            maxAttempts = maxAttempts,
                            retryable = true
                        )
                    } else {
                        status = RealSetupStatus.MISSING
                        dlBytes = 0L
                    }
                }
            }

            if (entry.required) {
                totalReq++
                when (status) {
                    RealSetupStatus.INSTALLED -> installedReq++
                    RealSetupStatus.FAILED, RealSetupStatus.INCOMPATIBLE -> {
                        failedReq++
                        requiredRemaining += maxOf(0L, totBytes - dlBytes)
                    }
                    RealSetupStatus.QUEUED, RealSetupStatus.PAUSED_OFFLINE -> {
                        queuedReq++
                        requiredRemaining += maxOf(0L, totBytes - dlBytes)
                    }
                    else -> requiredRemaining += maxOf(0L, totBytes - dlBytes)
                }
                totalExpected += totBytes
                totalDownloaded += minOf(dlBytes, if (totBytes > 0L) totBytes else dlBytes)
            }

            // Honest download progress: reaches 100% once download actually completes (never fakes 100% for unverified install).
            val pct = when {
                status == RealSetupStatus.INSTALLED -> 100
                status in POST_DOWNLOAD_STATUSES -> 100
                totBytes > 0L -> ((dlBytes * 100L) / totBytes).toInt().coerceIn(0, 99)
                else -> 0
            }

            states.add(
                SetupComponentState(
                    id = id,
                    name = entry.name,
                    description = entry.description,
                    version = entry.version,
                    installedVersion = if (intact) rec?.optString("version") else null,
                    required = entry.required,
                    status = status,
                    compatible = entry.compatible,
                    incompatibilityReason = entry.incompatibilityReason,
                    totalBytes = totBytes,
                    downloadedBytes = dlBytes,
                    progressPct = pct,
                    speedBytesPerSec = speed,
                    etaSeconds = eta,
                    sourceLabel = entry.sourceLabel,
                    fileCount = entry.artifacts.size,
                    checksumVerified = intact && (rec?.optBoolean("checksumVerified", false) == true),
                    runtimeTestNote = if (intact) rec?.optString("runtimeTestNote")?.takeIf { it.isNotBlank() } else null,
                    error = error,
                    attempt = attempt,
                    maxAttempts = maxAttempts,
                    queueIndex = order.indexOf(id),
                    retryable = retryable && entry.compatible,
                    extractionPct = extractionPct,
                    extractedFiles = extractedFiles,
                    validationNote = validationNote
                )
            )
        }

        if (dirtyState) saveState()

        val compat = detectDeviceCompatibility(
            mcVersion = catalog.mcVersion,
            requiredJavaMajor = catalog.requiredJavaMajor,
            requiredBytes = requiredRemaining,
            catalogError = catalog.error
        )

        val overallPct = when {
            totalReq > 0 && installedReq == totalReq -> 100
            totalExpected > 0L -> ((totalDownloaded * 100L) / totalExpected).toInt().coerceIn(0, 99)
            totalReq > 0 -> ((installedReq * 100) / totalReq).coerceIn(0, 99)
            else -> 0
        }
        val remainingReq = (totalReq - installedReq).coerceAtLeast(0)
        val allReqOk = totalReq > 0 && installedReq == totalReq
        val effectiveQueueActive = queueActiveFlag || installingAny

        return RealSetupSnapshot(
            components = states,
            compatibility = compat,
            totalRequiredCount = totalReq,
            installedRequiredCount = installedReq,
            allRequiredInstalled = allReqOk,
            totalBytesExpected = totalExpected,
            totalBytesDownloaded = totalDownloaded,
            overallProgressPct = overallPct,
            isInstallingAny = installingAny,
            queueActive = effectiveQueueActive,
            pausedOffline = queuePausedOfflineFlag,
            activeComponentId = queueActiveComponentId,
            activeComponentName = activeName ?: queueActiveComponentId?.let { catalog.entries[it]?.name },
            activePhaseLabel = queueActivePhaseOverride ?: activePhase,
            completedCount = installedReq,
            remainingCount = remainingReq,
            failedCount = failedReq,
            queuedCount = queuedReq,
            totalQueueCount = if (order.isNotEmpty()) order.size else totalReq,
            setupComplete = allReqOk && !effectiveQueueActive
        )
    }

    fun installComponent(
        componentId: String,
        mcVersion: String,
        onUpdate: (RealSetupSnapshot) -> Unit
    ): RealSetupSnapshot = installComponentAttempt(componentId, mcVersion, 1, MAX_QUEUE_ATTEMPTS, onUpdate)

    fun installComponentAttempt(
        componentId: String,
        mcVersion: String,
        attempt: Int,
        maxAttempts: Int,
        onUpdate: (RealSetupSnapshot) -> Unit
    ): RealSetupSnapshot {
        val catalog = resolveCatalog(mcVersion, false)
        val entry = catalog.entries[componentId]
            ?: throw IllegalArgumentException("Komponen tidak dikenal: $componentId")
        if (javaMajorFromId(componentId) != null) {
            if (Build.VERSION.SDK_INT < JavaRuntimeManager.MIN_ANDROID_SDK) {
                val reason = "Android ${Build.VERSION.RELEASE} (API ${Build.VERSION.SDK_INT}) tidak didukung. Minimum Android 8.0 (API 26)."
                liveProgress[componentId] = LiveProgress(RealSetupStatus.FAILED, 0L, 0L, 0L, null, reason)
                onUpdate(inspect(mcVersion, false))
                throw IllegalStateException(reason)
            }
            if (!JavaRuntimeManager.isValidAbi(catalog.abi)) {
                val reason = "Arsitektur CPU '${catalog.abi}' tidak didukung untuk runtime Java."
                liveProgress[componentId] = LiveProgress(RealSetupStatus.FAILED, 0L, 0L, 0L, null, reason)
                onUpdate(inspect(mcVersion, false))
                throw IllegalStateException(reason)
            }
        }
        if (componentId == "renderer-deps") {
            liveProgress[componentId] = LiveProgress(
                RealSetupStatus.VERIFYING, 0L, 0L, 0L, null, null, attempt, maxAttempts, true, "Memvalidasi EGL/OpenGL ES & renderer"
            )
            onUpdate(inspect(mcVersion, false))
            val (ok, detail) = probeRendererDependencies(catalog.abi)
            if (!ok) {
                liveProgress[componentId] = LiveProgress(
                    RealSetupStatus.FAILED, 0L, 0L, 0L, null, detail, attempt, maxAttempts, false
                )
                onUpdate(inspect(mcVersion, false))
                throw IllegalStateException(detail)
            }
            val rec = JSONObject()
                .put("id", componentId)
                .put("version", entry.version)
                .put("sourceKey", entry.sourceKey)
                .put("abi", catalog.abi)
                .put("totalBytes", 0L)
                .put("checksumVerified", true)
                .put("rendererVerified", true)
                .put("runtimeTestNote", detail)
                .put("installedAt", System.currentTimeMillis())
            componentsRecord().put(componentId, rec)
            saveState()
            liveProgress.remove(componentId)
            val snap = inspect(mcVersion, false)
            onUpdate(snap)
            return snap
        }
        if (!entry.compatible || entry.artifacts.isEmpty()) {
            val reason = entry.incompatibilityReason ?: "Komponen tidak kompatibel dengan perangkat ini."
            liveProgress[componentId] = LiveProgress(RealSetupStatus.INCOMPATIBLE, 0L, 0L, 0L, null, reason, attempt, maxAttempts, false)
            val snap = inspect(mcVersion, false)
            onUpdate(snap)
            throw IllegalStateException(reason)
        }

        val cancel = AtomicBoolean(false)
        cancelFlags[componentId] = cancel
        var baseBytes = 0L
        var totalExpected = entry.totalBytes
        var lastEmit = 0L

        fun emit(force: Boolean = false) {
            val now = System.currentTimeMillis()
            if (force || now - lastEmit >= 160L) {
                lastEmit = now
                onUpdate(inspect(mcVersion, false))
            }
        }

        try {
            val startDlStatus = if (attempt > 1) RealSetupStatus.RETRYING else RealSetupStatus.DOWNLOADING
            val majorLog = javaMajorFromId(componentId) ?: 0
            if (majorLog > 0) {
                UniversalJavaRuntimeInstaller.appendDiagnosticLog(
                    runtimeDir, majorLog, catalog.abi, "START",
                    "attempt=$attempt/$maxAttempts url=${entry.artifacts.firstOrNull()?.url.orEmpty()}"
                )
            }
            liveProgress[componentId] = LiveProgress(
                startDlStatus, 0L, totalExpected, 0L, null, null, attempt, maxAttempts, true,
                if (attempt > 1) "Mengunduh ulang ($attempt/$maxAttempts)" else "Mengunduh"
            )
            emit(true)

            val savedFiles = JSONArray()
            var extractedMarker: String? = null
            var runtimeNote: String? = null
            var allChecksumsVerified = true

            for (artifact in entry.artifacts) {
                if (cancel.get()) throw IllegalStateException("Unduhan dibatalkan.")
                val targetFile = safeChild(artifact.relativePath)
                targetFile.parentFile?.mkdirs()

                val fileSize = if (artifact.url.startsWith("asset://")) {
                    copyAssetWithProgress(
                        assetPath = artifact.url.removePrefix("asset://"),
                        destFile = targetFile,
                        expectedSize = artifact.sizeBytes,
                        cancel = cancel
                    ) { done, fileTotal, speed, eta ->
                        totalExpected = maxOf(totalExpected, baseBytes + fileTotal)
                        liveProgress[componentId] = LiveProgress(
                            status = RealSetupStatus.DOWNLOADING,
                            downloadedBytes = baseBytes + done,
                            totalBytes = totalExpected,
                            speedBytesPerSec = speed,
                            etaSeconds = eta,
                            error = null,
                            attempt = attempt,
                            maxAttempts = maxAttempts,
                            retryable = true,
                            phaseNote = "Menyalin dari APK offline: ${artifact.fileName}"
                        )
                        emit(false)
                    }
                } else {
                    downloadWithResume(
                        artifact = artifact,
                        destFile = targetFile,
                        cancel = cancel,
                        allowInnerRetry = false
                    ) { done, fileTotal, speed, eta ->
                        totalExpected = maxOf(totalExpected, baseBytes + fileTotal)
                        liveProgress[componentId] = LiveProgress(
                            status = startDlStatus,
                            downloadedBytes = baseBytes + done,
                            totalBytes = totalExpected,
                            speedBytesPerSec = speed,
                            etaSeconds = eta,
                            error = null,
                            attempt = attempt,
                            maxAttempts = maxAttempts,
                            retryable = true,
                            phaseNote = if (attempt > 1) "Mengunduh ulang ($attempt/$maxAttempts)" else "Mengunduh ${artifact.fileName}"
                        )
                        emit(false)
                    }
                }

                baseBytes += fileSize
                totalExpected = maxOf(totalExpected, baseBytes)

                // Explicit completion phase before archive validation
                liveProgress[componentId] = LiveProgress(
                    status = RealSetupStatus.DOWNLOAD_COMPLETE,
                    downloadedBytes = baseBytes,
                    totalBytes = totalExpected,
                    speedBytesPerSec = 0L,
                    etaSeconds = null,
                    error = null,
                    attempt = attempt,
                    maxAttempts = maxAttempts,
                    retryable = true,
                    phaseNote = "Download selesai (${formatBytesShort(fileSize)})"
                )
                emit(true)

                liveProgress[componentId] = LiveProgress(
                    status = RealSetupStatus.VERIFYING,
                    downloadedBytes = baseBytes,
                    totalBytes = totalExpected,
                    speedBytesPerSec = 0L,
                    etaSeconds = null,
                    error = null,
                    attempt = attempt,
                    maxAttempts = maxAttempts,
                    retryable = true,
                    phaseNote = "Memvalidasi arsip ${artifact.fileName}"
                )
                emit(true)

                val (sha1, sha256) = computeDigests(targetFile)
                if (!artifact.sha256.isNullOrBlank() && !sha256.equals(artifact.sha256, ignoreCase = true)) {
                    targetFile.delete()
                    File(targetFile.parentFile, "${targetFile.name}.part").delete()
                    throw IllegalStateException("Checksum SHA-256 tidak cocok untuk ${artifact.fileName} (file rusak, akan diunduh ulang bersih).")
                }
                if (!artifact.sha1.isNullOrBlank() && !sha1.equals(artifact.sha1, ignoreCase = true)) {
                    targetFile.delete()
                    File(targetFile.parentFile, "${targetFile.name}.part").delete()
                    throw IllegalStateException("Checksum SHA-1 tidak cocok untuk ${artifact.fileName} (file rusak, akan diunduh ulang bersih).")
                }
                if (artifact.sha1.isNullOrBlank() && artifact.sha256.isNullOrBlank()) {
                    allChecksumsVerified = false
                }
                if (artifact.validateZip) {
                    runCatching { ZipFile(targetFile).use { it.size() } }.onFailure {
                        targetFile.delete()
                        throw IllegalStateException("File JAR rusak: ${artifact.fileName}")
                    }
                }

                if (artifact.extractTarXzTo != null) {
                    val javaMajor = javaMajorFromId(componentId)
                        ?: throw IllegalStateException("Runtime Java tidak dikenal: $componentId")

                    if (!isAndroidRuntimeUrlAllowed(artifact.url) ||
                        !artifact.fileName.contains(if (catalog.abi == "arm64-v8a") "android-arm64" else "android-arm")
                    ) {
                        targetFile.delete()
                        throw IllegalStateException("Sumber arsip ${artifact.fileName} tidak sesuai untuk Android ${catalog.abi}.")
                    }

                    if (!UniversalJavaRuntimeInstaller.isValidXzHeader(targetFile)) {
                        targetFile.delete()
                        File(targetFile.parentFile, "${targetFile.name}.part").delete()
                        throw IllegalStateException("Header arsip XZ tidak valid untuk ${artifact.fileName}.")
                    }

                    val destDir = safeRuntimeChild(artifact.extractTarXzTo)
                    val destParent = destDir.parentFile ?: runtimeDir
                    destParent.mkdirs()

                    val (spaceOk, spaceErr) = UniversalJavaRuntimeInstaller.checkExtractionSpace(targetFile, destParent)
                    if (!spaceOk) {
                        throw IllegalStateException(spaceErr ?: "Penyimpanan tidak cukup untuk ekstraksi Java $javaMajor.")
                    }

                    UniversalJavaRuntimeInstaller.withRuntimeLock(javaMajor, catalog.abi) {
                        val stagingDir = File(destParent, "${destDir.name}.staging")
                        val backupDir = File(destParent, "${destDir.name}.prev")
                        if (stagingDir.exists()) stagingDir.deleteRecursively()
                        stagingDir.mkdirs()

                        try {
                            UniversalJavaRuntimeInstaller.appendDiagnosticLog(
                                runtimeDir, javaMajor, catalog.abi, "EXTRACT_START",
                                "archive=${targetFile.name} size=${targetFile.length()} sha256=$sha256"
                            )
                            val extractRes = UniversalJavaRuntimeInstaller.extractTarXzWithProgress(
                                archive = targetFile,
                                stagingDir = stagingDir,
                                cancel = cancel
                            ) { ep ->
                                liveProgress[componentId] = LiveProgress(
                                    status = RealSetupStatus.EXTRACTING,
                                    downloadedBytes = baseBytes,
                                    totalBytes = totalExpected,
                                    speedBytesPerSec = 0L,
                                    etaSeconds = null,
                                    error = null,
                                    attempt = attempt,
                                    maxAttempts = maxAttempts,
                                    retryable = true,
                                    phaseNote = "Mengekstrak ${ep.percent}% (${ep.filesExtracted} file)",
                                    extractionPct = ep.percent,
                                    extractedFiles = ep.filesExtracted
                                )
                                emit(ep.percent == 0 || ep.percent == 100)
                            }
                            UniversalJavaRuntimeInstaller.appendDiagnosticLog(
                                runtimeDir, javaMajor, catalog.abi, "EXTRACT_OK",
                                "files=${extractRes.filesExtracted} dirs=${extractRes.dirsCreated} symlinks=${extractRes.symlinksCreated}"
                            )

                            liveProgress[componentId] = LiveProgress(
                                status = RealSetupStatus.VALIDATING_RUNTIME,
                                downloadedBytes = baseBytes,
                                totalBytes = totalExpected,
                                speedBytesPerSec = 0L,
                                etaSeconds = null,
                                error = null,
                                attempt = attempt,
                                maxAttempts = maxAttempts,
                                retryable = false,
                                phaseNote = "Memvalidasi ELF, versi & library native (${extractRes.filesExtracted} file)",
                                extractionPct = 100,
                                extractedFiles = extractRes.filesExtracted
                            )
                            emit(true)

                            UniversalJavaRuntimeInstaller.fixRuntimePermissions(stagingDir)
                            val struct = UniversalJavaRuntimeInstaller.validateRuntimeStructure(
                                runtimeRoot = stagingDir,
                                expectedMajor = javaMajor,
                                targetAbi = catalog.abi
                            )
                            if (!struct.ok) {
                                UniversalJavaRuntimeInstaller.appendDiagnosticLog(
                                    runtimeDir, javaMajor, catalog.abi, "VALIDATE_FAIL",
                                    "${struct.errorCode}: ${struct.error}"
                                )
                                throw IllegalStateException(struct.error ?: "Struktur runtime Java $javaMajor tidak valid.")
                            }

                            val stagedJvm = struct.libJvm
                                ?: throw IllegalStateException("libjvm.so tidak ditemukan di direktori staging.")
                            val stagedHome = struct.javaHome
                                ?: throw IllegalStateException("JAVA_HOME tidak ditemukan di direktori staging.")
                            val stagedBin = struct.javaBin
                                ?: JavaRuntimeManager.findFileRecursive(stagedHome, "java", 4)
                            val stagedRelHome = runCatching {
                                "runtime/java$javaMajor/${catalog.abi}/" + stagedHome.canonicalFile.relativeTo(stagingDir.canonicalFile).path
                            }.getOrDefault("runtime/java$javaMajor/${catalog.abi}").trimEnd('/')
                            val stagedRelJvm = runCatching {
                                "runtime/java$javaMajor/${catalog.abi}/" + stagedJvm.canonicalFile.relativeTo(stagingDir.canonicalFile).path
                            }.getOrElse { relativeToRuntimeParent(stagedJvm) }
                            val stagedRelBin = stagedBin?.let { b ->
                                runCatching {
                                    "runtime/java$javaMajor/${catalog.abi}/" + b.canonicalFile.relativeTo(stagingDir.canonicalFile).path
                                }.getOrNull()
                            }
                            val stagedRelLd = JavaRuntimeManager.buildRelativeLdLibraryPath(stagedHome, stagedJvm, stagingDir)
                                .split(':')
                                .filter { it.isNotBlank() }
                                .joinToString(":") { rel -> "runtime/java$javaMajor/${catalog.abi}/$rel" }

                            // Step 10: Write initial runtime_config.json (NOT READY yet) before running JVM probe.
                            writeRuntimeConfigWithPaths(
                                configDir = stagingDir,
                                componentId = componentId,
                                major = javaMajor,
                                abi = catalog.abi,
                                relHome = stagedRelHome,
                                relJvm = stagedRelJvm,
                                relBin = stagedRelBin,
                                ldPathRelative = stagedRelLd,
                                libJvmInstalled = true,
                                elfClass = struct.elfClass,
                                elfMachine = struct.elfMachine,
                                releaseVersion = struct.releaseVersion,
                                releaseOsArch = struct.releaseOsArch,
                                nativeLibsOk = struct.nativeLibsOk,
                                missingLibs = emptyList(),
                                mismatchedLibs = emptyList(),
                                sha256 = sha256,
                                sourceUrl = artifact.url,
                                testPassed = false,
                                jvmVerified = false,
                                summary = "Menunggu hasil uji JVM…",
                                error = null
                            )

                            // Step 11: Real isolated JVM probe — runtime is NOT marked READY until this passes.
                            liveProgress[componentId] = LiveProgress(
                                status = RealSetupStatus.TESTING_JVM,
                                downloadedBytes = baseBytes,
                                totalBytes = totalExpected,
                                speedBytesPerSec = 0L,
                                etaSeconds = null,
                                error = null,
                                attempt = attempt,
                                maxAttempts = maxAttempts,
                                retryable = false,
                                phaseNote = "Menjalankan JVM probe Java $javaMajor (${catalog.abi})…",
                                extractionPct = 100,
                                extractedFiles = extractRes.filesExtracted
                            )
                            emit(true)

                            val probeCheck = UniversalJavaRuntimeInstaller.runIsolatedJvmTest(
                                context = context,
                                expectedMajor = javaMajor,
                                structure = struct,
                                targetAbi = catalog.abi
                            )
                            if (!probeCheck.ok) {
                                UniversalJavaRuntimeInstaller.appendDiagnosticLog(
                                    runtimeDir, javaMajor, catalog.abi, "JVM_FAIL",
                                    "${probeCheck.errorCode}: ${probeCheck.error} (${probeCheck.durationMs}ms)"
                                )
                                throw IllegalStateException(probeCheck.error ?: "Pengujian JVM Java $javaMajor gagal.")
                            }
                            runtimeNote = probeCheck.summary
                            UniversalJavaRuntimeInstaller.appendDiagnosticLog(
                                runtimeDir, javaMajor, catalog.abi, "JVM_OK",
                                "${probeCheck.summary} (${probeCheck.durationMs}ms)"
                            )

                            // Update runtime_config.json inside staging as verified BEFORE atomic swap.
                            writeRuntimeConfigWithPaths(
                                configDir = stagingDir,
                                componentId = componentId,
                                major = javaMajor,
                                abi = catalog.abi,
                                relHome = stagedRelHome,
                                relJvm = stagedRelJvm,
                                relBin = stagedRelBin,
                                ldPathRelative = stagedRelLd,
                                libJvmInstalled = true,
                                elfClass = struct.elfClass,
                                elfMachine = struct.elfMachine,
                                releaseVersion = probeCheck.javaVersion,
                                releaseOsArch = probeCheck.osArch,
                                nativeLibsOk = struct.nativeLibsOk,
                                missingLibs = emptyList(),
                                mismatchedLibs = emptyList(),
                                sha256 = sha256,
                                sourceUrl = artifact.url,
                                testPassed = true,
                                jvmVerified = true,
                                summary = probeCheck.summary,
                                error = null
                            )

                            // Step 12: Atomically move verified staging directory to files/runtime/java<major>/<abi>/
                            liveProgress[componentId] = LiveProgress(
                                status = RealSetupStatus.INSTALLING,
                                downloadedBytes = baseBytes,
                                totalBytes = totalExpected,
                                speedBytesPerSec = 0L,
                                etaSeconds = null,
                                error = null,
                                attempt = attempt,
                                maxAttempts = maxAttempts,
                                retryable = false,
                                phaseNote = "Memindahkan ke direktori final…",
                                extractionPct = 100,
                                extractedFiles = extractRes.filesExtracted
                            )
                            emit(true)

                            UniversalJavaRuntimeInstaller.swapStagingIntoFinal(stagingDir, destDir, backupDir)
                            targetFile.delete()

                            val finalJvm = JavaRuntimeManager.findFileRecursive(destDir, "libjvm.so", 6)
                                ?: throw IllegalStateException("libjvm.so hilang setelah pemasangan.")
                            val finalHome = JavaRuntimeManager.findJavaHome(finalJvm, destDir)
                            val finalBin = File(finalHome, "bin/java").takeIf { it.isFile }
                                ?: JavaRuntimeManager.findFileRecursive(finalHome, "java", 4)
                            val finalRelLd = JavaRuntimeManager.buildRelativeLdLibraryPath(finalHome, finalJvm, runtimeParentDir)
                            writeRuntimeConfig(
                                destDir = destDir,
                                componentId = componentId,
                                major = javaMajor,
                                abi = catalog.abi,
                                javaHome = finalHome,
                                libJvm = finalJvm,
                                javaBin = finalBin,
                                ldPathRelative = finalRelLd,
                                elfClass = struct.elfClass,
                                elfMachine = struct.elfMachine,
                                releaseVersion = probeCheck.javaVersion,
                                releaseOsArch = probeCheck.osArch,
                                nativeLibsOk = struct.nativeLibsOk,
                                missingLibs = emptyList(),
                                mismatchedLibs = emptyList(),
                                sha256 = sha256,
                                sourceUrl = artifact.url,
                                testPassed = true,
                                jvmVerified = true,
                                summary = probeCheck.summary,
                                error = null
                            )
                            extractedMarker = relativeToRuntimeParent(finalJvm)
                            savedFiles.put(
                                JSONObject()
                                    .put("relativePath", extractedMarker)
                                    .put("sizeBytes", fileSize)
                                    .put("sha256", sha256)
                                    .put("sourceUrl", artifact.url)
                            )
                        } catch (e: Throwable) {
                            runCatching { if (stagingDir.exists()) stagingDir.deleteRecursively() }
                            throw e
                        }
                    }
                } else {
                    savedFiles.put(
                        JSONObject()
                            .put("relativePath", artifact.relativePath)
                            .put("sizeBytes", fileSize)
                            .put("sha256", sha256)
                            .put("sha1", sha1)
                            .put("sourceUrl", artifact.url)
                    )
                }
            }

            val record = JSONObject()
                .put("id", componentId)
                .put("version", entry.version)
                .put("sourceKey", entry.sourceKey)
                .put("totalBytes", baseBytes)
                .put("files", savedFiles)
                .put("checksumVerified", allChecksumsVerified)
                .put("installedAt", System.currentTimeMillis())
            if (javaMajorFromId(componentId) != null) {
                record.put("abi", catalog.abi)
                record.put("testPassed", true)
                record.put("jvmVerified", true)
            }
            if (extractedMarker != null) record.put("extractedMarkerPath", extractedMarker)
            if (runtimeNote != null) record.put("runtimeTestNote", runtimeNote)

            componentsRecord().put(componentId, record)
            saveState()
            val finalCheck = checkDiskIntegrityWithReason(componentId, entry)
            if (!finalCheck.intact) {
                val reason = finalCheck.failureReason ?: "Verifikasi integritas akhir gagal untuk $componentId."
                componentsRecord().remove(componentId)
                saveState()
                throw IllegalStateException("Verifikasi akhir $componentId gagal: $reason")
            }
            liveProgress.remove(componentId)
            val snap = inspect(mcVersion, false)
            onUpdate(snap)
            return snap
        } catch (err: Throwable) {
            val msg = err.message?.takeIf { it.isNotBlank() } ?: "${err.javaClass.simpleName}: Instalasi gagal."
            val retryable = isTransientError(err)
            val majorLog = javaMajorFromId(componentId) ?: 0
            if (majorLog > 0) {
                UniversalJavaRuntimeInstaller.appendDiagnosticLog(
                    runtimeDir, majorLog, catalog.abi, "FAILED",
                    "retryable=$retryable type=${err.javaClass.simpleName} error=$msg"
                )
            }
            liveProgress[componentId] = LiveProgress(
                status = RealSetupStatus.FAILED,
                downloadedBytes = baseBytes,
                totalBytes = totalExpected,
                speedBytesPerSec = 0L,
                etaSeconds = null,
                error = msg,
                attempt = attempt,
                maxAttempts = maxAttempts,
                retryable = retryable,
                extractionPct = liveProgress[componentId]?.extractionPct ?: 0,
                extractedFiles = liveProgress[componentId]?.extractedFiles ?: 0
            )
            val snap = inspect(mcVersion, false)
            onUpdate(snap)
            throw err
        } finally {
            cancelFlags.remove(componentId)
        }
    }

    fun installAllRequired(mcVersion: String, onUpdate: (RealSetupSnapshot) -> Unit): RealSetupSnapshot {
        if (!installAllRunning.compareAndSet(false, true)) {
            return inspect(mcVersion, false)
        }
        installAllCancel.set(false)
        try {
            val initial = inspect(mcVersion, true)
            onUpdate(initial)
            val targets = initial.components.filter { it.required && it.status != RealSetupStatus.INSTALLED }
            for (comp in targets) {
                if (installAllCancel.get()) break
                runCatching {
                    installComponent(comp.id, mcVersion, onUpdate)
                }
            }
            val finalSnap = inspect(mcVersion, false)
            onUpdate(finalSnap)
            return finalSnap
        } finally {
            installAllRunning.set(false)
            installAllCancel.set(false)
        }
    }

    fun testRuntime(
        componentId: String,
        mcVersion: String,
        onUpdate: (RealSetupSnapshot) -> Unit
    ): JSONObject {
        val major = javaMajorFromId(componentId)
            ?: throw IllegalArgumentException("Pengujian JVM hanya untuk Java 8, 17, 21, dan 25.")
        val abi = JavaCoreEngine.targetAbi()
        val destDir = File(runtimeDir, "java$major/$abi").let { perAbi ->
            if (perAbi.isDirectory && findFileRecursive(perAbi, "libjvm.so", 6) != null) perAbi
            else File(runtimeDir, "internal-$major")
        }
        val rec = componentsRecord().optJSONObject(componentId)
        val sha = rec?.optJSONArray("files")?.optJSONObject(0)?.optString("sha256").orEmpty()
        val srcUrl = rec?.optJSONArray("files")?.optJSONObject(0)?.optString("sourceUrl").orEmpty()

        liveProgress[componentId] = LiveProgress(RealSetupStatus.VERIFYING, 0L, 0L, 0L, null, null)
        onUpdate(inspect(mcVersion, false))

        val check = verifyExtractedRuntime(componentId, major, destDir, abi, srcUrl, sha)
        val libJvm = JavaRuntimeManager.findFileRecursive(destDir, "libjvm.so", 6)
        if (check.ok && libJvm != null) {
            val home = JavaRuntimeManager.findJavaHome(libJvm, destDir)
            val bin = JavaRuntimeManager.findFileRecursive(home, "java", 4)
            val relLd = JavaRuntimeManager.buildRelativeLdLibraryPath(home, libJvm, runtimeParentDir)
            writeRuntimeConfig(
                destDir = destDir,
                componentId = componentId,
                major = major,
                abi = abi,
                javaHome = home,
                libJvm = libJvm,
                javaBin = bin,
                ldPathRelative = relLd,
                elfClass = check.elfClass,
                elfMachine = check.elfMachine,
                releaseVersion = check.releaseVersion,
                releaseOsArch = check.releaseOsArch,
                nativeLibsOk = check.nativeLibsOk,
                missingLibs = check.missingLibs,
                mismatchedLibs = check.mismatchedLibs,
                sha256 = sha,
                sourceUrl = srcUrl,
                testPassed = true,
                jvmVerified = check.jvmVerified,
                summary = check.summary,
                error = null
            )
            val relMarker = relativeToRuntimeParent(libJvm)
            val updatedRec = rec ?: JSONObject()
                .put("id", componentId)
                .put("version", "OpenJDK $major ($abi)")
                .put("files", JSONArray().put(JSONObject().put("relativePath", relMarker).put("sizeBytes", libJvm.length())))
            updatedRec
                .put("abi", abi)
                .put("extractedMarkerPath", relMarker)
                .put("testPassed", true)
                .put("jvmVerified", check.jvmVerified)
                .put("runtimeTestNote", check.summary)
                .put("installedAt", System.currentTimeMillis())
            componentsRecord().put(componentId, updatedRec)
            saveState()
            liveProgress.remove(componentId)
        } else {
            if (libJvm != null && destDir.isDirectory) {
                val home = JavaRuntimeManager.findJavaHome(libJvm, destDir)
                val bin = JavaRuntimeManager.findFileRecursive(home, "java", 4)
                val relLd = JavaRuntimeManager.buildRelativeLdLibraryPath(home, libJvm, runtimeParentDir)
                writeRuntimeConfig(
                    destDir = destDir,
                    componentId = componentId,
                    major = major,
                    abi = abi,
                    javaHome = home,
                    libJvm = libJvm,
                    javaBin = bin,
                    ldPathRelative = relLd,
                    elfClass = check.elfClass,
                    elfMachine = check.elfMachine,
                    releaseVersion = check.releaseVersion,
                    releaseOsArch = check.releaseOsArch,
                    nativeLibsOk = check.nativeLibsOk,
                    missingLibs = check.missingLibs,
                    mismatchedLibs = check.mismatchedLibs,
                    sha256 = sha,
                    sourceUrl = srcUrl,
                    testPassed = false,
                    jvmVerified = false,
                    summary = check.summary,
                    error = check.error ?: "Pengujian JVM gagal."
                )
            }
            if (rec != null) {
                rec.put("testPassed", false)
                    .put("jvmVerified", false)
                    .put("runtimeTestNote", check.error ?: check.summary)
                saveState()
            }
            liveProgress[componentId] = LiveProgress(RealSetupStatus.FAILED, 0L, 0L, 0L, null, check.error ?: "Pengujian JVM gagal.")
        }
        onUpdate(inspect(mcVersion, false))
        return JSONObject()
            .put("ok", check.ok)
            .put("runtimeId", "internal-$major")
            .put("abi", abi)
            .put("jvmVerified", check.jvmVerified)
            .put("releaseVersion", check.releaseVersion ?: "")
            .put("releaseOsArch", check.releaseOsArch ?: "")
            .put("nativeLibsOk", check.nativeLibsOk)
            .put("nativeLibsTotal", JavaRuntimeManager.REQUIRED_NATIVE_LIBS.size)
            .put("missingNativeLibs", JSONArray(check.missingLibs))
            .put("mismatchedNativeLibs", JSONArray(check.mismatchedLibs))
            .put("summary", check.summary)
            .put("error", check.error ?: "")
    }

    fun deleteRuntime(componentId: String, mcVersion: String, onUpdate: (RealSetupSnapshot) -> Unit): RealSetupSnapshot {
        val major = javaMajorFromId(componentId)
            ?: throw IllegalArgumentException("Penghapusan hanya didukung untuk runtime Java 8, 17, 21, dan 25.")
        if (cancelFlags.containsKey(componentId)) {
            throw IllegalStateException("Tidak dapat menghapus Java $major saat proses unduhan/instalasi berjalan.")
        }
        val abi = JavaCoreEngine.targetAbi()
        val perAbiDir = File(runtimeDir, "java$major/$abi")
        if (perAbiDir.exists()) {
            perAbiDir.deleteRecursively()
            perAbiDir.mkdirs()
        }
        val legacyDir = File(runtimeDir, "internal-$major")
        if (legacyDir.exists()) {
            val legacyJvm = findFileRecursive(legacyDir, "libjvm.so", 6)
            val expectedMachine = if (abi == "arm64-v8a") 183 else 40
            if (legacyJvm == null || readElfMachine(legacyJvm) == expectedMachine) {
                legacyDir.deleteRecursively()
            }
        }
        val suf = if (abi == "arm64-v8a") "android-arm64.tar.xz" else "android-arm.tar.xz"
        File(downloadsDir, "jre$major-$suf.part").delete()
        File(downloadsDir, "jre$major-$suf").delete()
        componentsRecord().remove(componentId)
        saveState()
        liveProgress.remove(componentId)
        val snap = inspect(mcVersion, false)
        onUpdate(snap)
        return snap
    }

    fun retryComponent(
        componentId: String,
        mcVersion: String,
        onUpdate: (RealSetupSnapshot) -> Unit
    ): RealSetupSnapshot {
        liveProgress.remove(componentId)
        val major = javaMajorFromId(componentId)
        if (major != null) {
            val abi = JavaCoreEngine.targetAbi()
            val destDir = File(runtimeDir, "java$major/$abi")
            val stagingDir = File(destDir.parentFile, "${destDir.name}.staging")
            val backupDir = File(destDir.parentFile, "${destDir.name}.prev")
            if (stagingDir.exists()) stagingDir.deleteRecursively()
            if (backupDir.exists()) backupDir.deleteRecursively()
            if (destDir.exists() && destDir.listFiles()?.isNotEmpty() == true) {
                val res = testRuntime(componentId, mcVersion, onUpdate)
                if (res.optBoolean("ok", false)) {
                    return inspect(mcVersion, false)
                }
                destDir.deleteRecursively()
                destDir.mkdirs()
            }
            val suf = if (abi == "arm64-v8a") "android-arm64.tar.xz" else "android-arm.tar.xz"
            File(downloadsDir, "jre$major-$suf.part").delete()
            File(downloadsDir, "jre$major-$suf").delete()
            componentsRecord().remove(componentId)
            saveState()
            liveProgress.remove(componentId)
        }
        resolveCatalog(mcVersion, true)
        return installComponent(componentId, mcVersion, onUpdate)
    }

    fun cancelComponent(componentId: String) {
        cancelFlags[componentId]?.set(true)
    }

    fun cancelAll() {
        installAllCancel.set(true)
        cancelFlags.values.forEach { it.set(true) }
    }

    fun isTransientError(err: Throwable?): Boolean {
        if (err == null) return false
        if (MinecraftDownloadEngine.isDiskFullError(err)) return false
        val msg = err.message.orEmpty().lowercase()
        if (msg.contains("dibatalkan") || msg.contains("aborted")) return false
        if (msg.contains("tidak kompatibel") || msg.contains("incompatible") ||
            msg.contains("wrong elf class") || msg.contains("abi mismatch") ||
            msg.contains("tidak cocok dengan") || msg.contains("tidak tersedia untuk arsitektur") ||
            msg.contains("tidak didukung") || msg.contains("penyimpanan tidak cukup") ||
            msg.contains("enospc") || msg.contains("libjvm.so") ||
            msg.contains("dlopen failed") || msg.contains("jni_createjavavm") ||
            msg.contains("uji jvm") || msg.contains("pengujian jvm") ||
            msg.contains("versi release tidak cocok") || msg.contains("arsitektur file release") ||
            msg.contains("arsitektur jvm tidak cocok") || msg.contains("dependensi native")
        ) return false
        if (Regex("\\bhttp (400|401|403|404|410|451)\\b").containsMatchIn(msg)) return false
        return err is java.io.IOException ||
            err is java.net.SocketTimeoutException ||
            err is java.net.UnknownHostException ||
            err is java.net.ConnectException ||
            msg.contains("timeout") || msg.contains("timed out") ||
            msg.contains("reset") || msg.contains("eof") ||
            msg.contains("broken pipe") || msg.contains("offline") ||
            msg.contains("dns") || msg.contains("network") ||
            msg.contains("checksum") || msg.contains("header arsip xz") ||
            msg.contains("content-range") || msg.contains("offset resume") ||
            msg.contains("http 206") || msg.contains("tidak lengkap") ||
            Regex("\\bhttp (408|429|500|502|503|504)\\b").containsMatchIn(msg)
    }

    private data class ContentRangeInfo(val start: Long, val end: Long, val total: Long?)

    private fun parseContentRange(header: String?): ContentRangeInfo? {
        if (header.isNullOrBlank()) return null
        val match = Regex("^bytes\\s+(\\d+)-(\\d+)/(\\*|\\d+)$", RegexOption.IGNORE_CASE)
            .matchEntire(header.trim()) ?: return null
        val start = match.groupValues[1].toLongOrNull() ?: return null
        val end = match.groupValues[2].toLongOrNull() ?: return null
        if (end < start) return null
        val total = if (match.groupValues[3] == "*") null else match.groupValues[3].toLongOrNull()
        if (total != null && (total <= 0L || end >= total)) return null
        return ContentRangeInfo(start, end, total)
    }

    private fun verifyCompletedDownloadFile(file: File, artifact: SetupArtifact, serverExpectedTotal: Long): Pair<Boolean, String?> {
        if (!file.isFile || file.length() <= 0L) {
            return false to "File unduhan kosong atau tidak ditemukan."
        }
        val actualLen = file.length()
        val expectedLen = when {
            artifact.sizeBytes > 0L -> artifact.sizeBytes
            serverExpectedTotal > 0L -> serverExpectedTotal
            else -> 0L
        }
        if (expectedLen > 0L && actualLen != expectedLen) {
            return false to "Ukuran file tidak cocok ($actualLen / $expectedLen byte)."
        }
        if (artifact.extractTarXzTo != null && !UniversalJavaRuntimeInstaller.isValidXzHeader(file)) {
            return false to "Header arsip XZ tidak valid atau terpotong."
        }
        if (!artifact.sha256.isNullOrBlank() || !artifact.sha1.isNullOrBlank()) {
            val (sha1, sha256) = computeDigests(file)
            if (!artifact.sha256.isNullOrBlank() && !sha256.equals(artifact.sha256, ignoreCase = true)) {
                return false to "Checksum SHA-256 tidak cocok (diharapkan ${artifact.sha256.take(12)}…, diterima ${sha256.take(12)}…)."
            }
            if (!artifact.sha1.isNullOrBlank() && !sha1.equals(artifact.sha1, ignoreCase = true)) {
                return false to "Checksum SHA-1 tidak cocok (diharapkan ${artifact.sha1.take(12)}…, diterima ${sha1.take(12)}…)."
            }
        }
        return true to null
    }

    private fun promotePartToDest(partFile: File, destFile: File) {
        if (destFile.exists()) destFile.delete()
        if (!partFile.renameTo(destFile)) {
            runCatching {
                partFile.copyTo(destFile, overwrite = true)
                partFile.delete()
            }.onFailure { err ->
                partFile.delete()
                throw IllegalStateException("Gagal menyimpan file ${destFile.name}: ${err.message ?: err.javaClass.simpleName}")
            }
        }
    }

    private fun downloadWithResume(
        artifact: SetupArtifact,
        destFile: File,
        cancel: AtomicBoolean,
        allowInnerRetry: Boolean = false,
        onBytes: (Long, Long, Long, Long?) -> Unit
    ): Long {
        if (!isAndroidRuntimeUrlAllowed(artifact.url)) {
            throw IllegalStateException("Sumber unduhan tidak diizinkan untuk Android: ${artifact.url}")
        }
        val partFile = File(destFile.parentFile, "${destFile.name}.part")

        // Only reuse an already-downloaded file when size + XZ header (if runtime) + checksum genuinely match.
        // Never accept a file simply because it is non-empty.
        if (destFile.isFile) {
            val canReuseWithoutFreshCheck = artifact.sizeBytes > 0L || !artifact.sha256.isNullOrBlank() || !artifact.sha1.isNullOrBlank()
            if (canReuseWithoutFreshCheck) {
                val (ok, _) = verifyCompletedDownloadFile(destFile, artifact, 0L)
                if (ok) {
                    val len = destFile.length()
                    onBytes(len, len, 0L, null)
                    return len
                }
            }
            destFile.delete()
        }

        val maxAttempts = if (allowInnerRetry) MAX_QUEUE_ATTEMPTS else 1
        var lastErr: Exception? = null
        var forceCleanRestart = false
        var attempt = 1

        while (attempt <= maxAttempts) {
            if (cancel.get()) throw IllegalStateException("Unduhan dibatalkan.")
            try {
                if (forceCleanRestart) {
                    partFile.delete()
                    forceCleanRestart = false
                }

                var existingBytes = 0L
                if (partFile.exists()) {
                    val len = partFile.length()
                    when {
                        len <= 0L -> partFile.delete()
                        artifact.sizeBytes > 0L && len == artifact.sizeBytes -> {
                            // Verify before promoting — never blindly trust a full-size .part file.
                            val (partOk, _) = verifyCompletedDownloadFile(partFile, artifact, artifact.sizeBytes)
                            if (partOk) {
                                promotePartToDest(partFile, destFile)
                                onBytes(len, len, 0L, null)
                                return destFile.length()
                            } else {
                                partFile.delete()
                            }
                        }
                        artifact.sizeBytes > 0L && len > artifact.sizeBytes -> {
                            partFile.delete()
                        }
                        else -> {
                            existingBytes = len
                        }
                    }
                }

                val headers = mutableMapOf("Accept-Encoding" to "identity")
                if (existingBytes > 0L) {
                    headers["Range"] = "bytes=$existingBytes-"
                }
                val (conn, _) = openOfficialConnection(artifact.url, "GET", headers, 20000, 45000)
                var serverExpectedTotal = 0L
                try {
                    val code = conn.responseCode
                    val contentRangeHeader = conn.getHeaderField("Content-Range")
                    val contentLen = conn.getHeaderFieldLong("Content-Length", -1L)

                    if (code == 416 && existingBytes > 0L) {
                        val cr = Regex("/(\\d+)$").find(contentRangeHeader.orEmpty())
                        val serverTotal = cr?.groupValues?.get(1)?.toLongOrNull() ?: 0L
                        if (serverTotal > 0L && partFile.length() == serverTotal) {
                            val (partOk, _) = verifyCompletedDownloadFile(partFile, artifact, serverTotal)
                            if (partOk) {
                                promotePartToDest(partFile, destFile)
                                onBytes(serverTotal, serverTotal, 0L, null)
                                return destFile.length()
                            }
                        }
                        partFile.delete()
                        throw IllegalStateException("HTTP 416 Range tidak valid untuk ${artifact.fileName}; file sementara dibersihkan untuk unduhan bersih.")
                    }

                    if (code != 200 && code != 206) {
                        throw IllegalStateException("HTTP $code saat mengunduh ${artifact.fileName}")
                    }

                    val resumed: Boolean
                    val totalSize: Long

                    if (code == 206) {
                        if (existingBytes <= 0L) {
                            partFile.delete()
                            forceCleanRestart = true
                            throw IllegalStateException("HTTP 206 tidak diharapkan saat memulai unduhan bersih ${artifact.fileName}.")
                        }
                        val rangeInfo = parseContentRange(contentRangeHeader)
                            ?: run {
                                partFile.delete()
                                forceCleanRestart = true
                                throw IllegalStateException("Header Content-Range tidak valid pada HTTP 206 untuk ${artifact.fileName}: '${contentRangeHeader.orEmpty()}'.")
                            }
                        if (rangeInfo.start != existingBytes) {
                            partFile.delete()
                            forceCleanRestart = true
                            throw IllegalStateException(
                                "Offset resume HTTP 206 tidak cocok untuk ${artifact.fileName} (diharapkan byte $existingBytes, server mengirim byte ${rangeInfo.start}). Mengulang unduhan bersih."
                            )
                        }
                        if (rangeInfo.total != null && artifact.sizeBytes > 0L && rangeInfo.total != artifact.sizeBytes) {
                            partFile.delete()
                            forceCleanRestart = true
                            throw IllegalStateException(
                                "Ukuran total Content-Range HTTP 206 berubah untuk ${artifact.fileName} (${rangeInfo.total} != ${artifact.sizeBytes}). Mengulang unduhan bersih."
                            )
                        }
                        resumed = true
                        val expectedChunkLen = rangeInfo.end - rangeInfo.start + 1L
                        if (contentLen > 0L && contentLen != expectedChunkLen) {
                            partFile.delete()
                            forceCleanRestart = true
                            throw IllegalStateException(
                                "Content-Length HTTP 206 tidak cocok untuk ${artifact.fileName} ($contentLen != $expectedChunkLen)."
                            )
                        }
                        serverExpectedTotal = rangeInfo.total ?: (existingBytes + expectedChunkLen)
                        totalSize = maxOf(artifact.sizeBytes, serverExpectedTotal)
                    } else {
                        // HTTP 200: always write from byte 0 even if we sent a Range header.
                        if (existingBytes > 0L) {
                            partFile.delete()
                        }
                        resumed = false
                        if (contentLen > 0L) {
                            serverExpectedTotal = contentLen
                        }
                        totalSize = when {
                            contentLen > 0L -> contentLen
                            artifact.sizeBytes > 0L -> artifact.sizeBytes
                            else -> 0L
                        }
                    }

                    val startMs = System.currentTimeMillis()
                    var downloaded = if (resumed) existingBytes else 0L
                    val startBytes = downloaded

                    BufferedInputStream(conn.inputStream, 64 * 1024).use { input ->
                        FileOutputStream(partFile, resumed).use { output ->
                            val buffer = ByteArray(64 * 1024)
                            while (true) {
                                if (cancel.get()) throw IllegalStateException("Unduhan dibatalkan.")
                                val read = input.read(buffer)
                                if (read == -1) break
                                output.write(buffer, 0, read)
                                downloaded += read
                                val elapsedSec = ((System.currentTimeMillis() - startMs) / 1000.0).coerceAtLeast(0.05)
                                val speed = ((downloaded - startBytes) / elapsedSec).toLong().coerceAtLeast(0L)
                                val eta = if (totalSize > downloaded && speed > 0L) (totalSize - downloaded) / speed else null
                                onBytes(downloaded, totalSize, speed, eta)
                            }
                            output.fd.sync()
                        }
                    }
                } finally {
                    conn.disconnect()
                }

                // Final strict validation: non-empty + exact expected size + XZ header + SHA256/SHA1
                val (validOk, validErr) = verifyCompletedDownloadFile(partFile, artifact, serverExpectedTotal)
                if (!validOk) {
                    val actual = partFile.length()
                    val expected = if (artifact.sizeBytes > 0L) artifact.sizeBytes else serverExpectedTotal
                    val shouldDeletePart = expected > 0L && actual > expected ||
                        validErr?.contains("Checksum", ignoreCase = true) == true ||
                        validErr?.contains("XZ", ignoreCase = true) == true ||
                        actual <= 0L
                    if (shouldDeletePart) {
                        partFile.delete()
                        forceCleanRestart = true
                    }
                    throw IllegalStateException("Unduhan ${artifact.fileName} gagal divalidasi: ${validErr ?: "file rusak"}")
                }

                promotePartToDest(partFile, destFile)
                return destFile.length()
            } catch (e: Exception) {
                lastErr = e
                val msg = e.message.orEmpty()
                val needsImmediateCleanRestart = msg.contains("Offset resume HTTP 206", ignoreCase = true) ||
                    msg.contains("Content-Range tidak valid", ignoreCase = true) ||
                    msg.contains("HTTP 206 tidak diharapkan", ignoreCase = true) ||
                    msg.contains("HTTP 416", ignoreCase = true) ||
                    msg.contains("Content-Length HTTP 206", ignoreCase = true)
                if (needsImmediateCleanRestart) {
                    partFile.delete()
                    forceCleanRestart = true
                }
                if (cancel.get() || attempt >= maxAttempts) {
                    if (!isTransientError(e)) {
                        partFile.delete()
                    }
                    break
                }
                val backoffMs = when (attempt) {
                    1 -> 600L
                    2 -> 1800L
                    else -> 4500L
                }
                Thread.sleep(backoffMs)
                attempt++
            }
        }
        throw lastErr ?: IllegalStateException("Gagal mengunduh ${artifact.fileName}")
    }

    private fun formatBytesShort(bytes: Long): String {
        if (bytes <= 0L) return "0 B"
        val kb = 1024.0
        val mb = kb * 1024.0
        return when {
            bytes >= mb -> String.format(java.util.Locale.US, "%.1f MB", bytes / mb)
            bytes >= kb -> String.format(java.util.Locale.US, "%.1f KB", bytes / kb)
            else -> "$bytes B"
        }
    }

    private data class RuntimeVerifyResult(
        val ok: Boolean,
        val jvmVerified: Boolean,
        val summary: String,
        val error: String?,
        val releaseVersion: String?,
        val releaseOsArch: String?,
        val elfClass: Int?,
        val elfMachine: Int?,
        val nativeLibsOk: Int,
        val missingLibs: List<String>,
        val mismatchedLibs: List<String>
    )

    private fun javaMajorFromId(id: String): Int? = when (id) {
        "java8" -> 8
        "java17" -> 17
        "java21" -> 21
        "java25" -> 25
        else -> null
    }

    private fun verifyExtractedRuntime(
        componentId: String,
        expectedMajor: Int,
        runtimeRoot: File,
        targetAbi: String,
        sourceUrl: String,
        sha256: String
    ): RuntimeVerifyResult {
        val struct = UniversalJavaRuntimeInstaller.validateRuntimeStructure(runtimeRoot, expectedMajor, targetAbi)
        if (!struct.ok) {
            return RuntimeVerifyResult(
                false, false, "",
                struct.error ?: "Struktur runtime Java $expectedMajor ($targetAbi) tidak valid.",
                struct.releaseVersion, struct.releaseOsArch, struct.elfClass, struct.elfMachine,
                struct.nativeLibsOk, struct.missingLibs, struct.mismatchedLibs
            )
        }
        val probe = UniversalJavaRuntimeInstaller.runIsolatedJvmTest(context, expectedMajor, struct, targetAbi)
        if (!probe.ok) {
            return RuntimeVerifyResult(
                false, false, "",
                probe.error ?: "Uji JVM Java $expectedMajor gagal.",
                struct.releaseVersion, struct.releaseOsArch, struct.elfClass, struct.elfMachine,
                struct.nativeLibsOk, emptyList(), emptyList()
            )
        }
        return RuntimeVerifyResult(
            true, true, probe.summary, null,
            probe.javaVersion ?: struct.releaseVersion,
            probe.osArch ?: struct.releaseOsArch,
            struct.elfClass, struct.elfMachine, struct.nativeLibsOk, emptyList(), emptyList()
        )
    }

    private fun writeRuntimeConfig(
        destDir: File,
        componentId: String,
        major: Int,
        abi: String,
        javaHome: File,
        libJvm: File,
        javaBin: File?,
        ldPathRelative: String,
        elfClass: Int?,
        elfMachine: Int?,
        releaseVersion: String?,
        releaseOsArch: String?,
        nativeLibsOk: Int,
        missingLibs: List<String>,
        mismatchedLibs: List<String>,
        sha256: String,
        sourceUrl: String,
        testPassed: Boolean,
        jvmVerified: Boolean,
        summary: String,
        error: String?
    ) {
        val relHome = runCatching { relativeToRuntimeParent(javaHome) }.getOrDefault("runtime/java$major/$abi")
        val relJvm = relativeToRuntimeParent(libJvm)
        val relBin = javaBin?.let { bin -> runCatching { relativeToRuntimeParent(bin) }.getOrNull() }
        writeRuntimeConfigWithPaths(
            configDir = destDir,
            componentId = componentId,
            major = major,
            abi = abi,
            relHome = relHome,
            relJvm = relJvm,
            relBin = relBin,
            ldPathRelative = ldPathRelative,
            libJvmInstalled = libJvm.isFile && libJvm.length() > 1024L,
            elfClass = elfClass,
            elfMachine = elfMachine,
            releaseVersion = releaseVersion,
            releaseOsArch = releaseOsArch,
            nativeLibsOk = nativeLibsOk,
            missingLibs = missingLibs,
            mismatchedLibs = mismatchedLibs,
            sha256 = sha256,
            sourceUrl = sourceUrl,
            testPassed = testPassed,
            jvmVerified = jvmVerified,
            summary = summary,
            error = error
        )
    }

    private fun writeRuntimeConfigWithPaths(
        configDir: File,
        componentId: String,
        major: Int,
        abi: String,
        relHome: String,
        relJvm: String,
        relBin: String?,
        ldPathRelative: String,
        libJvmInstalled: Boolean,
        elfClass: Int?,
        elfMachine: Int?,
        releaseVersion: String?,
        releaseOsArch: String?,
        nativeLibsOk: Int,
        missingLibs: List<String>,
        mismatchedLibs: List<String>,
        sha256: String,
        sourceUrl: String,
        testPassed: Boolean,
        jvmVerified: Boolean,
        summary: String,
        error: String?
    ) {
        val json = JSONObject()
            .put("schemaVersion", 2)
            .put("runtimeId", "internal-$major")
            .put("componentId", componentId)
            .put("majorVersion", major)
            .put("abi", abi)
            .put("storageDir", "runtime/java$major/$abi")
            .put("storageLocation", "internal-filesDir")
            .put("installed", libJvmInstalled)
            .put("elfClass", when (elfClass) { 2 -> 64; 1 -> 32; else -> JSONObject.NULL })
            .put("elfMachine", elfMachine ?: JSONObject.NULL)
            .put("bionicValid", testPassed)
            .put("dynamicLinker", if (abi == "arm64-v8a") "/system/bin/linker64" else "/system/bin/linker")
            .put("javaHome", relHome)
            .put("libjvmPath", relJvm)
            .put("javaBinPath", relBin ?: JSONObject.NULL)
            .put("ldLibraryPath", ldPathRelative)
            .put("releaseVersion", releaseVersion ?: JSONObject.NULL)
            .put("releaseOsArch", releaseOsArch ?: JSONObject.NULL)
            .put("requiredNativeLibs", JSONArray(JavaRuntimeManager.REQUIRED_NATIVE_LIBS))
            .put("nativeLibsOk", nativeLibsOk)
            .put("nativeLibsTotal", JavaRuntimeManager.REQUIRED_NATIVE_LIBS.size)
            .put("missingNativeLibs", JSONArray(missingLibs))
            .put("mismatchedLibs", JSONArray(mismatchedLibs))
            .put("checksumSha256", sha256)
            .put("sourceUrl", sourceUrl)
            .put("testMode", "android-jvm")
            .put("testPassed", testPassed)
            .put("jvmVerified", jvmVerified)
            .put("testSummary", summary)
            .put("testError", error ?: JSONObject.NULL)
            .put("testedAt", System.currentTimeMillis())
        val cfgFile = File(configDir, "runtime_config.json")
        JavaCoreEngine.atomicWrite(cfgFile, json.toString(2))
        if (!cfgFile.isFile || cfgFile.length() <= 0L) {
            throw IllegalStateException("Gagal menulis runtime_config.json di ${configDir.absolutePath}.")
        }
    }

    private fun findJavaHome(libJvm: File): File =
        JavaRuntimeManager.findJavaHome(libJvm, runtimeParentDir)

    private fun buildLdPath(libJvm: File, javaHome: File): String =
        JavaRuntimeManager.buildLdLibraryPath(javaHome, libJvm)

    private fun computeDigests(file: File): Pair<String, String> =
        UniversalJavaRuntimeInstaller.computeDigests(file)

    private fun readElfClass(file: File): Int? =
        UniversalJavaRuntimeInstaller.readElfHeader(file)?.elfClass

    private fun readElfMachine(file: File): Int? =
        UniversalJavaRuntimeInstaller.readElfHeader(file)?.eMachine

    private fun findFileRecursive(dir: File, name: String, maxDepth: Int): File? {
        if (maxDepth < 0 || !dir.isDirectory) return null
        val children = dir.listFiles() ?: return null
        for (c in children) {
            if (c.isFile && c.name == name) return c
        }
        for (c in children) {
            if (c.isDirectory) {
                val found = findFileRecursive(c, name, maxDepth - 1)
                if (found != null) return found
            }
        }
        return null
    }

    companion object {
        const val MAX_QUEUE_ATTEMPTS = 3

        private fun canonicalFileSafe(file: File): File =
            runCatching { file.canonicalFile }.getOrElse { file }

        private const val USER_AGENT = "XoraLauncher-Android/1.0"
        private const val MAX_REDIRECTS = 8
        private const val CACHE_TTL_MS = 5 * 60 * 1000L
        private const val OPENJDK_RELEASES_API_URL =
            "https://api.github.com/repos/AngelAuraMC/angelauramc-openjdk-build/releases?per_page=30"
        private const val OPENJDK_RELEASES_DOWNLOAD_BASE =
            "https://github.com/AngelAuraMC/angelauramc-openjdk-build/releases/download"
        private const val POJAV_BASE =
            "https://raw.githubusercontent.com/PojavLauncherTeam/PojavLauncher/v3_openjdk/app_pojavlauncher/src/main/assets/components"

        private val POST_DOWNLOAD_STATUSES = setOf(
            RealSetupStatus.DOWNLOAD_COMPLETE,
            RealSetupStatus.VERIFYING,
            RealSetupStatus.EXTRACTING,
            RealSetupStatus.VALIDATING_RUNTIME,
            RealSetupStatus.TESTING_JVM,
            RealSetupStatus.INSTALLING
        )

        private val ACTIVE_STATUSES = setOf(
            RealSetupStatus.DOWNLOADING,
            RealSetupStatus.RETRYING,
            RealSetupStatus.DOWNLOAD_COMPLETE,
            RealSetupStatus.VERIFYING,
            RealSetupStatus.EXTRACTING,
            RealSetupStatus.VALIDATING_RUNTIME,
            RealSetupStatus.TESTING_JVM,
            RealSetupStatus.INSTALLING
        )

        private val CACIOCAVALLO_FILES = listOf(
            "ResConfHack.jar",
            "cacio-androidnw-1.10-SNAPSHOT.jar",
            "cacio-shared-1.10-SNAPSHOT.jar"
        )

        private val CACIOCAVALLO17_FILES = listOf(
            "cacio-shared-1.18-SNAPSHOT.jar",
            "cacio-tta-1.18-SNAPSHOT.jar"
        )

        private val SECURITY_FILES = listOf(
            "java_sandbox.policy" to false,
            "log4j-rce-patch-1.7.xml" to false,
            "log4j-rce-patch-1.12.xml" to false,
            "log4j-rce-patch-1.21.2.xml" to false,
            "pro-grade.jar" to true
        )
    }
}
