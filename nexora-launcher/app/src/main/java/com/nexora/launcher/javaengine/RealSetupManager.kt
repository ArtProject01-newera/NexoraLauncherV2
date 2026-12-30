package com.nexora.launcher.javaengine

import android.content.Context
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import android.os.Build
import android.os.StatFs
import com.nexora.launcher.bridge.NativeBridge
import org.apache.commons.compress.archivers.tar.TarArchiveInputStream
import org.json.JSONArray
import org.json.JSONObject
import org.tukaani.xz.XZInputStream
import java.io.BufferedInputStream
import java.io.File
import java.io.FileInputStream
import java.io.FileOutputStream
import java.io.RandomAccessFile
import java.net.HttpURLConnection
import java.net.URL
import java.security.MessageDigest
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.atomic.AtomicBoolean
import java.util.zip.ZipFile

enum class RealSetupStatus(val label: String) {
    MISSING("Belum terpasang"),
    DOWNLOADING("Mengunduh"),
    VERIFYING("Memverifikasi"),
    EXTRACTING("Mengekstrak"),
    INSTALLING("Memasang"),
    INSTALLED("Terpasang"),
    FAILED("Gagal"),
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
    val error: String?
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
    val isInstallingAny: Boolean
)

/**
 * Real non-simulated Minecraft Java Edition component setup manager for Android.
 * Downloads official AngelAuraMC OpenJDK runtimes, Mojang version-matched LWJGL/JNA,
 * authlib-injector, CacioCavallo, and security patches with checksum verification,
 * HTTP Range resume, safe tar.xz extraction, ELF validation, and real JVM boot testing.
 */
class RealSetupManager(
    private val context: Context,
    baseStorageDir: File
) {
    private val filesRoot = File(baseStorageDir, "files")
    private val runtimeDir = File(filesRoot, "runtime")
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

    @Volatile private var cachedCatalog: CachedCatalog? = null
    @Volatile private var stateJson: JSONObject = JSONObject()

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
        val error: String?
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
        loadState()
    }

    private fun loadState() {
        runCatching {
            if (stateFile.exists()) {
                val parsed = JSONObject(stateFile.readText(Charsets.UTF_8))
                if (parsed.has("components")) {
                    stateJson = parsed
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
        val statFs = runCatching { StatFs(filesRoot.absolutePath) }.getOrNull()
        val freeBytes = statFs?.availableBytes ?: 0L
        val totalBytes = statFs?.totalBytes ?: 0L
        val online = isInternetAvailable()
        val enoughStorage = freeBytes == 0L || freeBytes >= requiredBytes + (128L * 1024L * 1024L)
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
            catalogError = catalogError
        )
    }

    private fun isInternetAvailable(): Boolean {
        return runCatching {
            val cm = context.getSystemService(Context.CONNECTIVITY_SERVICE) as? ConnectivityManager
                ?: return false
            val network = cm.activeNetwork ?: return false
            val caps = cm.getNetworkCapabilities(network) ?: return false
            caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET) &&
                caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_VALIDATED)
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

    private fun probeContentLength(url: String): Long {
        return runCatching {
            val (conn, _) = openOfficialConnection(
                url,
                "HEAD",
                mapOf("Accept-Encoding" to "identity"),
                7000,
                7000
            )
            try {
                if (conn.responseCode in 200..299) {
                    val len = conn.getHeaderFieldLong("Content-Length", 0L)
                    if (len > 0L) len else 0L
                } else 0L
            } finally {
                conn.disconnect()
            }
        }.getOrDefault(0L)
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

        // 1. Live Android OpenJDK builds from AngelAuraMC/openjdk-build-multiarch
        data class JreMeta(val version: String, val tag: String, val url: String, val size: Long, val sha256: String?, val error: String?)
        val jreMap = mutableMapOf<Int, JreMeta>()
        runCatching {
            val body = fetchText(
                "https://api.github.com/repos/AngelAuraMC/openjdk-build-multiarch/releases?per_page=15",
                "application/vnd.github+json"
            )
            val releases = JSONArray(body)
            for (major in listOf(8, 17, 21, 25)) {
                val assetName = "jre$major-$targetSuffix"
                var found: JreMeta? = null
                for (i in 0 until releases.length()) {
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
                                error = null
                            )
                            break
                        }
                    }
                    if (found != null) break
                }
                jreMap[major] = found ?: JreMeta("Java $major ($abi)", "missing-$major", "", 0L, null, "Aset $assetName tidak ditemukan pada rilis resmi.")
            }
        }.onFailure { err ->
            errors.add("OpenJDK: ${err.message}")
        }

        // 2. Mojang official version manifest for version-specific LWJGL/JNA/Java requirement
        var requiredJavaMajor = 21
        var lwjglVersion = "unknown"
        var jnaVersion = "unknown"
        val lwjglArtifacts = mutableListOf<SetupArtifact>()
        val jnaArtifacts = mutableListOf<SetupArtifact>()
        var mojangErr: String? = null

        runCatching {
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
                if (name.startsWith("org.lwjgl:") || name.startsWith("org.lwjgl.lwjgl:")) {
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
                } else if (name.startsWith("net.java.dev.jna:")) {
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

            if (lwjglVersion.startsWith("3.")) {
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

        // 3. authlib-injector latest release
        var authlibVer = "unknown"
        val authlibArtifacts = mutableListOf<SetupArtifact>()
        var authlibErr: String? = null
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

        // 4. PojavLauncher caciocavallo / caciocavallo17 / launcher security pack
        val cacio8Artifacts = CACIOCAVALLO_FILES.map { file ->
            val url = "$POJAV_BASE/caciocavallo/$file"
            SetupArtifact("caciocavallo:$file", file, url, "libraries/caciocavallo/$file", 0L, validateZip = true)
        }
        val cacio17Artifacts = CACIOCAVALLO17_FILES.map { file ->
            val url = "$POJAV_BASE/caciocavallo17/$file"
            SetupArtifact("caciocavallo17:$file", file, url, "libraries/caciocavallo17/$file", 0L, validateZip = true)
        }
        val coreArtifacts = SECURITY_FILES.map { (file, isJar) ->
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
            val avail = info != null && info.url.isNotBlank() && info.error == null
            val arts = if (avail) {
                listOf(
                    SetupArtifact(
                        id = "jre$major-$abi",
                        fileName = "jre$major-$targetSuffix",
                        url = info!!.url,
                        relativePath = ".downloads/jre$major-$targetSuffix",
                        sizeBytes = info.size,
                        sha256 = info.sha256,
                        extractTarXzTo = "runtime/internal-$major"
                    )
                )
            } else emptyList()
            entries[id] = CatalogEntry(
                id = id,
                name = "Java $major",
                description = desc,
                version = info?.version ?: "OpenJDK $major ($abi)",
                sourceKey = info?.sha256 ?: info?.tag ?: "jre$major-$abi",
                sourceLabel = "AngelAuraMC OpenJDK",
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
            name = if (lwjglVersion != "unknown") "LWJGL $lwjglVersion" else "LWJGL",
            description = "Grafis, suara & input (MC $cleanMc)",
            version = if (lwjglVersion != "unknown") "$lwjglVersion (MC $cleanMc)" else "MC $cleanMc",
            sourceKey = "$cleanMc:$lwjglVersion:${lwjglArtifacts.size}",
            sourceLabel = "Mojang Official + PojavLauncher",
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
            version = if (jnaVersion != "unknown") "$jnaVersion (MC $cleanMc)" else "MC $cleanMc",
            sourceKey = "$cleanMc:$jnaVersion:${jnaArtifacts.size}",
            sourceLabel = "Mojang Official",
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
            sourceLabel = "yushi.moe Official",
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
            version = "1.10-SNAPSHOT",
            sourceKey = "cacio8:${CACIOCAVALLO_FILES.joinToString(",")}",
            sourceLabel = "PojavLauncher Official",
            required = requiredJavaMajor <= 8,
            compatible = true,
            incompatibilityReason = null,
            artifacts = cacio8Artifacts,
            totalBytes = 0L
        )
        entries["caciocavallo17"] = CatalogEntry(
            id = "caciocavallo17",
            name = "caciocavallo 17",
            description = "Tampilan AWT Java 17+",
            version = "1.18-SNAPSHOT",
            sourceKey = "cacio17:${CACIOCAVALLO17_FILES.joinToString(",")}",
            sourceLabel = "PojavLauncher Official",
            required = requiredJavaMajor >= 17,
            compatible = true,
            incompatibilityReason = null,
            artifacts = cacio17Artifacts,
            totalBytes = 0L
        )
        entries["launcher-core"] = CatalogEntry(
            id = "launcher-core",
            name = "Komponen launcher",
            description = "Policy keamanan & patch Log4j",
            version = "v3_openjdk security pack",
            sourceKey = "sec:${SECURITY_FILES.joinToString(",") { it.first }}",
            sourceLabel = "PojavLauncher Official",
            required = true,
            compatible = true,
            incompatibilityReason = null,
            artifacts = coreArtifacts,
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
        cachedCatalog = result
        return result
    }

    private fun safeChild(relativePath: String): File {
        val baseCanonical = filesRoot.canonicalFile
        val target = File(filesRoot, relativePath).canonicalFile
        require(target.path == baseCanonical.path || target.path.startsWith(baseCanonical.path + File.separator)) {
            "Akses path di luar direktori aplikasi ditolak: $relativePath"
        }
        return target
    }

    private fun checkDiskIntegrity(id: String, entry: CatalogEntry): Triple<Boolean, Boolean, Long> {
        val rec = componentsRecord().optJSONObject(id) ?: return Triple(false, false, 0L)
        val marker = rec.optString("extractedMarkerPath").takeIf { it.isNotBlank() }
        if (marker != null) {
            val file = safeChild(marker)
            if (!file.exists() || file.length() <= 0L) return Triple(false, false, 0L)
            val savedKey = rec.optString("sourceKey")
            val outdated = entry.sourceKey.isNotBlank() &&
                !entry.sourceKey.startsWith("missing-") &&
                !entry.sourceKey.startsWith("jre") &&
                savedKey.isNotBlank() && savedKey != entry.sourceKey
            return Triple(true, outdated, rec.optLong("totalBytes", entry.totalBytes))
        }

        val filesArr = rec.optJSONArray("files") ?: return Triple(false, false, 0L)
        if (filesArr.length() == 0) return Triple(false, false, 0L)
        var verifiedBytes = 0L
        for (i in 0 until filesArr.length()) {
            val fObj = filesArr.getJSONObject(i)
            val rel = fObj.optString("relativePath")
            val expectedSize = fObj.optLong("sizeBytes", 0L)
            val f = safeChild(rel)
            if (!f.exists() || f.length() <= 0L || (expectedSize > 0L && f.length() != expectedSize)) {
                return Triple(false, false, verifiedBytes)
            }
            verifiedBytes += f.length()
        }
        val savedKey = rec.optString("sourceKey")
        val outdated = entry.sourceKey.isNotBlank() &&
            entry.sourceKey != "unknown" &&
            !entry.sourceKey.endsWith(":0") &&
            savedKey.isNotBlank() && savedKey != entry.sourceKey
        return Triple(true, outdated, verifiedBytes)
    }

    fun inspect(mcVersion: String, forceRefresh: Boolean = false): RealSetupSnapshot {
        val catalog = resolveCatalog(mcVersion, forceRefresh)
        val states = mutableListOf<SetupComponentState>()
        var totalReq = 0
        var installedReq = 0
        var totalExpected = 0L
        var totalDownloaded = 0L
        var requiredRemaining = 0L
        var installingAny = false
        var dirtyState = false

        for ((id, entry) in catalog.entries) {
            val rec = componentsRecord().optJSONObject(id)
            val (intact, outdated, verifiedBytes) = checkDiskIntegrity(id, entry)
            val live = liveProgress[id]

            val status: RealSetupStatus
            val dlBytes: Long
            var totBytes = if (entry.totalBytes > 0L) entry.totalBytes else rec?.optLong("totalBytes", 0L) ?: 0L
            var speed = 0L
            var eta: Long? = null
            var error: String? = null

            when {
                live != null && live.status in ACTIVE_STATUSES -> {
                    status = live.status
                    dlBytes = live.downloadedBytes
                    totBytes = maxOf(totBytes, live.totalBytes)
                    speed = live.speedBytesPerSec
                    eta = live.etaSeconds
                    error = live.error
                    installingAny = true
                }
                live != null && live.status == RealSetupStatus.FAILED -> {
                    status = RealSetupStatus.FAILED
                    dlBytes = live.downloadedBytes
                    totBytes = maxOf(totBytes, live.totalBytes)
                    error = live.error
                }
                intact -> {
                    status = if (outdated) RealSetupStatus.UPDATE_AVAILABLE else RealSetupStatus.INSTALLED
                    dlBytes = minOf(verifiedBytes, if (totBytes > 0L) totBytes else verifiedBytes)
                    totBytes = maxOf(totBytes, verifiedBytes)
                }
                else -> {
                    status = RealSetupStatus.MISSING
                    dlBytes = 0L
                    if (rec != null) {
                        componentsRecord().remove(id)
                        dirtyState = true
                        error = "File komponen hilang atau berubah di penyimpanan."
                    } else if (!entry.compatible) {
                        error = entry.incompatibilityReason
                    }
                }
            }

            if (entry.required) {
                totalReq++
                if (status == RealSetupStatus.INSTALLED) {
                    installedReq++
                } else {
                    requiredRemaining += maxOf(0L, totBytes - dlBytes)
                }
                totalExpected += totBytes
                totalDownloaded += minOf(dlBytes, if (totBytes > 0L) totBytes else dlBytes)
            }

            val pct = when {
                status == RealSetupStatus.INSTALLED -> 100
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
                    error = error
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
            else -> 0
        }

        return RealSetupSnapshot(
            components = states,
            compatibility = compat,
            totalRequiredCount = totalReq,
            installedRequiredCount = installedReq,
            allRequiredInstalled = totalReq > 0 && installedReq == totalReq,
            totalBytesExpected = totalExpected,
            totalBytesDownloaded = totalDownloaded,
            overallProgressPct = overallPct,
            isInstallingAny = installingAny
        )
    }

    fun installComponent(
        componentId: String,
        mcVersion: String,
        onUpdate: (RealSetupSnapshot) -> Unit
    ): RealSetupSnapshot {
        val catalog = resolveCatalog(mcVersion, false)
        val entry = catalog.entries[componentId]
            ?: throw IllegalArgumentException("Komponen tidak dikenal: $componentId")
        if (!entry.compatible || entry.artifacts.isEmpty()) {
            val reason = entry.incompatibilityReason ?: "Komponen tidak kompatibel dengan perangkat ini."
            liveProgress[componentId] = LiveProgress(RealSetupStatus.FAILED, 0L, 0L, 0L, null, reason)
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
            liveProgress[componentId] = LiveProgress(RealSetupStatus.DOWNLOADING, 0L, totalExpected, 0L, null, null)
            emit(true)

            val savedFiles = JSONArray()
            var extractedMarker: String? = null
            var runtimeNote: String? = null
            var allChecksumsVerified = true

            for (artifact in entry.artifacts) {
                if (cancel.get()) throw IllegalStateException("Unduhan dibatalkan.")
                val targetFile = safeChild(artifact.relativePath)
                targetFile.parentFile?.mkdirs()

                val fileSize = downloadWithResume(artifact, targetFile, cancel) { done, fileTotal, speed, eta ->
                    totalExpected = maxOf(totalExpected, baseBytes + fileTotal)
                    liveProgress[componentId] = LiveProgress(
                        status = RealSetupStatus.DOWNLOADING,
                        downloadedBytes = baseBytes + done,
                        totalBytes = totalExpected,
                        speedBytesPerSec = speed,
                        etaSeconds = eta,
                        error = null
                    )
                    emit(false)
                }

                baseBytes += fileSize
                totalExpected = maxOf(totalExpected, baseBytes)

                liveProgress[componentId] = LiveProgress(RealSetupStatus.VERIFYING, baseBytes, totalExpected, 0L, null, null)
                emit(true)

                val (sha1, sha256) = computeDigests(targetFile)
                if (!artifact.sha256.isNullOrBlank() && sha256 != artifact.sha256) {
                    targetFile.delete()
                    throw IllegalStateException("Checksum SHA-256 tidak cocok untuk ${artifact.fileName}.")
                }
                if (!artifact.sha1.isNullOrBlank() && sha1 != artifact.sha1) {
                    targetFile.delete()
                    throw IllegalStateException("Checksum SHA-1 tidak cocok untuk ${artifact.fileName}.")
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
                    liveProgress[componentId] = LiveProgress(RealSetupStatus.EXTRACTING, baseBytes, totalExpected, 0L, null, null)
                    emit(true)
                    val destDir = safeChild(artifact.extractTarXzTo)
                    val stagingDir = File(destDir.parentFile, "${destDir.name}.staging")
                    if (stagingDir.exists()) stagingDir.deleteRecursively()
                    stagingDir.mkdirs()

                    extractTarXzSafely(targetFile, stagingDir, cancel)

                    liveProgress[componentId] = LiveProgress(RealSetupStatus.INSTALLING, baseBytes, totalExpected, 0L, null, null)
                    emit(true)

                    val libJvm = findFileRecursive(stagingDir, "libjvm.so", 6)
                        ?: run {
                            stagingDir.deleteRecursively()
                            throw IllegalStateException("libjvm.so tidak ditemukan dalam arsip ${artifact.fileName}.")
                        }

                    val expectedMachine = if (catalog.abi == "arm64-v8a") 183 else 40
                    val actualMachine = readElfMachine(libJvm)
                    if (actualMachine != expectedMachine) {
                        stagingDir.deleteRecursively()
                        throw IllegalStateException("Arsitektur biner runtime tidak cocok dengan ${catalog.abi} (machine=$actualMachine).")
                    }

                    val javaBin = findFileRecursive(stagingDir, "java", 6)
                    javaBin?.setExecutable(true, false)
                    javaBin?.parentFile?.listFiles()?.forEach { f ->
                        if (f.isFile) f.setExecutable(true, false)
                    }

                    // Test Java runtime strictly before marking installed
                    val javaHome = findJavaHome(libJvm)
                    val ldPath = buildLdPath(libJvm, javaHome)
                    runtimeNote = verifyJavaRuntime(libJvm, javaHome, ldPath, javaBin)

                    // Swap staging into final runtime directory cleanly
                    val backupDir = File(destDir.parentFile, "${destDir.name}.prev")
                    if (backupDir.exists()) backupDir.deleteRecursively()
                    if (destDir.exists()) destDir.renameTo(backupDir)
                    if (!stagingDir.renameTo(destDir)) {
                        if (backupDir.exists()) backupDir.renameTo(destDir)
                        throw IllegalStateException("Gagal memindahkan runtime ke direktori akhir.")
                    }
                    if (backupDir.exists()) backupDir.deleteRecursively()
                    targetFile.delete()

                    val finalJvm = findFileRecursive(destDir, "libjvm.so", 6)
                        ?: throw IllegalStateException("libjvm.so hilang setelah pemasangan.")
                    extractedMarker = finalJvm.relativeTo(filesRoot).path
                    savedFiles.put(
                        JSONObject()
                            .put("relativePath", extractedMarker)
                            .put("sizeBytes", fileSize)
                            .put("sha256", sha256)
                    )
                } else {
                    savedFiles.put(
                        JSONObject()
                            .put("relativePath", artifact.relativePath)
                            .put("sizeBytes", fileSize)
                            .put("sha256", sha256)
                            .put("sha1", sha1)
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
            if (extractedMarker != null) record.put("extractedMarkerPath", extractedMarker)
            if (runtimeNote != null) record.put("runtimeTestNote", runtimeNote)

            componentsRecord().put(componentId, record)
            saveState()
            liveProgress.remove(componentId)
            val snap = inspect(mcVersion, false)
            onUpdate(snap)
            return snap
        } catch (err: Exception) {
            val msg = err.message ?: "Instalasi gagal."
            liveProgress[componentId] = LiveProgress(RealSetupStatus.FAILED, baseBytes, totalExpected, 0L, null, msg)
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

    fun cancelComponent(componentId: String) {
        cancelFlags[componentId]?.set(true)
    }

    fun cancelAll() {
        installAllCancel.set(true)
        cancelFlags.values.forEach { it.set(true) }
    }

    private fun downloadWithResume(
        artifact: SetupArtifact,
        destFile: File,
        cancel: AtomicBoolean,
        onBytes: (Long, Long, Long, Long?) -> Unit
    ): Long {
        val partFile = File(destFile.parentFile, "${destFile.name}.part")
        var existingBytes = 0L
        if (partFile.exists()) {
            val len = partFile.length()
            if (len > 0L && (artifact.sizeBytes == 0L || len < artifact.sizeBytes)) {
                existingBytes = len
            } else if (artifact.sizeBytes > 0L && len > artifact.sizeBytes) {
                partFile.delete()
            }
        }

        val headers = if (existingBytes > 0L) mapOf("Range" to "bytes=$existingBytes-") else emptyMap()
        val (conn, _) = openOfficialConnection(artifact.url, "GET", headers, 20000, 45000)
        try {
            val code = conn.responseCode
            if (code !in 200..299 && code != 206) {
                throw IllegalStateException("HTTP $code saat mengunduh ${artifact.fileName}")
            }
            val resumed = code == 206 && existingBytes > 0L
            val contentLen = conn.getHeaderFieldLong("Content-Length", 0L)
            val totalSize = when {
                resumed && contentLen > 0L -> existingBytes + contentLen
                contentLen > 0L -> contentLen
                artifact.sizeBytes > 0L -> artifact.sizeBytes
                else -> 0L
            }

            val startMs = System.currentTimeMillis()
            var downloaded = if (resumed) existingBytes else 0L
            val startBytes = downloaded

            conn.inputStream.use { input ->
                FileOutputStream(partFile, resumed).use { output ->
                    val buffer = ByteArray(16 * 1024)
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

        if (!partFile.exists() || partFile.length() <= 0L) {
            partFile.delete()
            throw IllegalStateException("Hasil unduhan kosong: ${artifact.fileName}")
        }
        if (destFile.exists()) destFile.delete()
        if (!partFile.renameTo(destFile)) {
            partFile.copyTo(destFile, overwrite = true)
            partFile.delete()
        }
        return destFile.length()
    }

    private fun extractTarXzSafely(archive: File, destDir: File, cancel: AtomicBoolean) {
        val destCanonical = destDir.canonicalFile
        FileInputStream(archive).use { fis ->
            BufferedInputStream(fis).use { bis ->
                XZInputStream(bis).use { xzis ->
                    TarArchiveInputStream(xzis).use { tais ->
                        var entry = tais.nextEntry
                        val buffer = ByteArray(16 * 1024)
                        while (entry != null) {
                            if (cancel.get()) throw IllegalStateException("Ekstraksi dibatalkan.")
                            val entryName = entry.name
                            if (entryName.startsWith("/") || entryName.split("/").contains("..")) {
                                throw IllegalStateException("Path arsip tidak aman diblokir: $entryName")
                            }
                            val target = File(destCanonical, entryName).canonicalFile
                            if (target.path != destCanonical.path && !target.path.startsWith(destCanonical.path + File.separator)) {
                                throw IllegalStateException("Path traversal diblokir: $entryName")
                            }
                            if (entry.isDirectory) {
                                target.mkdirs()
                            } else if (entry.isSymbolicLink) {
                                val linkDest = File(target.parentFile, entry.linkName).canonicalFile
                                if (linkDest.path == destCanonical.path || linkDest.path.startsWith(destCanonical.path + File.separator)) {
                                    runCatching {
                                        android.system.Os.symlink(entry.linkName, target.absolutePath)
                                    }
                                }
                            } else if (entry.isFile) {
                                target.parentFile?.mkdirs()
                                FileOutputStream(target).use { fos ->
                                    var len = tais.read(buffer)
                                    while (len != -1) {
                                        fos.write(buffer, 0, len)
                                        len = tais.read(buffer)
                                    }
                                }
                                if ((entry.mode and 0b001_000_000) != 0) {
                                    target.setExecutable(true, false)
                                }
                            }
                            entry = tais.nextEntry
                        }
                    }
                }
            }
        }
    }

    private fun verifyJavaRuntime(libJvm: File, javaHome: File, ldPath: String, javaBin: File?): String {
        if (NativeBridge.isReady()) {
            val resultRaw = runCatching {
                NativeBridge.nativeTestJvmBoot(
                    libJvm.absolutePath,
                    javaHome.absolutePath,
                    ldPath,
                    arrayOf("-Xms32m", "-Xmx64m")
                )
            }.getOrNull()
            if (!resultRaw.isNullOrBlank()) {
                val json = runCatching { JSONObject(resultRaw) }.getOrNull()
                if (json != null && json.optBoolean("ok", false)) {
                    val ver = json.optString("javaVersion").ifBlank { "OK" }
                    return "JVM terverifikasi ($ver)"
                }
            }
        }
        if (javaBin != null && javaBin.exists()) {
            val proc = runCatching {
                ProcessBuilder(javaBin.absolutePath, "-version")
                    .apply { environment()["LD_LIBRARY_PATH"] = ldPath }
                    .redirectErrorStream(true)
                    .start()
            }.getOrNull()
            if (proc != null) {
                val out = proc.inputStream.bufferedReader().use { it.readText() }.trim()
                val exit = proc.waitFor()
                if (exit == 0 && out.isNotBlank()) {
                    return out.lineSequence().firstOrNull() ?: "java -version OK"
                }
            }
        }
        throw IllegalStateException("Uji eksekusi runtime Java gagal. Runtime belum bisa dijalankan di perangkat ini.")
    }

    private fun findJavaHome(libJvm: File): File {
        var cur: File? = libJvm.parentFile
        repeat(6) {
            if (cur == null) return@repeat
            if (File(cur, "bin/java").exists() || File(cur, "lib").isDirectory) {
                if (File(cur, "release").exists() || File(cur, "bin").isDirectory) return cur
            }
            cur = cur?.parentFile
        }
        return libJvm.parentFile?.parentFile ?: filesRoot
    }

    private fun buildLdPath(libJvm: File, javaHome: File): String {
        val dirs = linkedSetOf<String>()
        libJvm.parentFile?.absolutePath?.let { dirs.add(it) }
        File(javaHome, "lib").takeIf { it.isDirectory }?.let { dirs.add(it.absolutePath) }
        File(javaHome, "lib/jli").takeIf { it.isDirectory }?.let { dirs.add(it.absolutePath) }
        File(javaHome, "lib/aarch64").takeIf { it.isDirectory }?.let { dirs.add(it.absolutePath) }
        File(javaHome, "lib/arm").takeIf { it.isDirectory }?.let { dirs.add(it.absolutePath) }
        return dirs.joinToString(":")
    }

    private fun computeDigests(file: File): Pair<String, String> {
        val h1 = MessageDigest.getInstance("SHA-1")
        val h256 = MessageDigest.getInstance("SHA-256")
        FileInputStream(file).use { fis ->
            val buf = ByteArray(16 * 1024)
            var r = fis.read(buf)
            while (r != -1) {
                h1.update(buf, 0, r)
                h256.update(buf, 0, r)
                r = fis.read(buf)
            }
        }
        return Pair(
            h1.digest().joinToString("") { "%02x".format(it) },
            h256.digest().joinToString("") { "%02x".format(it) }
        )
    }

    private fun readElfMachine(file: File): Int? {
        return runCatching {
            RandomAccessFile(file, "r").use { raf ->
                val header = ByteArray(20)
                if (raf.read(header) < 20) return null
                if (header[0] != 0x7f.toByte() || header[1] != 0x45.toByte() || header[2] != 0x4c.toByte() || header[3] != 0x46.toByte()) {
                    return null
                }
                val le = header[5] == 1.toByte()
                if (le) {
                    (header[18].toInt() and 0xFF) or ((header[19].toInt() and 0xFF) shl 8)
                } else {
                    ((header[18].toInt() and 0xFF) shl 8) or (header[19].toInt() and 0xFF)
                }
            }
        }.getOrNull()
    }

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
        private const val USER_AGENT = "XoraLauncher-Android/1.0"
        private const val MAX_REDIRECTS = 8
        private const val CACHE_TTL_MS = 5 * 60 * 1000L
        private const val POJAV_BASE =
            "https://raw.githubusercontent.com/PojavLauncherTeam/PojavLauncher/v3_openjdk/app_pojavlauncher/src/main/assets/components"

        private val ACTIVE_STATUSES = setOf(
            RealSetupStatus.DOWNLOADING,
            RealSetupStatus.VERIFYING,
            RealSetupStatus.EXTRACTING,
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
