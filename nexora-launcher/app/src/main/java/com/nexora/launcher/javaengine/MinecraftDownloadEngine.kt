package com.nexora.launcher.javaengine

import android.os.StatFs
import org.json.JSONArray
import org.json.JSONObject
import java.io.BufferedInputStream
import java.io.File
import java.io.FileInputStream
import java.io.FileOutputStream
import java.io.IOException
import java.net.ConnectException
import java.net.HttpURLConnection
import java.net.NoRouteToHostException
import java.net.SocketTimeoutException
import java.net.URL
import java.net.UnknownHostException
import java.security.MessageDigest
import java.util.Collections
import java.util.Locale
import java.util.concurrent.Executors
import java.util.concurrent.Future
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicInteger
import java.util.concurrent.atomic.AtomicLong
import java.util.zip.ZipFile
import kotlin.math.max
import kotlin.math.min
import kotlin.math.pow

/**
 * Official Mojang Minecraft Download & Verification Engine for Android.
 *
 * Guarantees:
 * 1. Official Mojang HTTPS sources only.
 * 2. Parses full dependency graph from version JSON (including inheritsFrom,
 *    client JAR, libraries with OS/arch/feature rules, native classifiers,
 *    asset index, asset objects, and logging configuration).
 * 3. Verifies exact file size AND SHA-1 checksum (plus JSON syntax and ZIP integrity).
 * 4. Exponential-backoff retry on transient failures; fast-fail on ENOSPC/4xx.
 * 5. HTTP Range resume using `.part` files with fsync + atomic rename.
 * 6. Real progress telemetry (bytes, files, speed, ETA, phase, persisted job JSON).
 * 7. Deduplicates libraries/natives by canonical path and assets by SHA-1 hash.
 * 8. Follows standard Minecraft directory layout.
 * 9. Skips valid existing files on disk; re-downloads missing or corrupt files.
 * 10. Pre-flight StatFs disk space check (+64 MB margin) and clear Indonesian errors.
 */
class MinecraftDownloadEngine(
    private val minecraftRoot: File,
    private val cacheRoot: File
) {
    companion object {
        const val MOJANG_MANIFEST_URL = "https://piston-meta.mojang.com/mc/game/version_manifest_v2.json"
        private const val USER_AGENT = "NexoraLauncher/2.0 (Android)"
        private const val CONNECT_TIMEOUT_MS = 15_000
        private const val READ_TIMEOUT_MS = 30_000
        private const val MAX_REDIRECTS = 6
        private const val MAX_RETRIES = 3
        private const val MIN_FREE_MARGIN_BYTES = 64L * 1024L * 1024L // 64 MB safety buffer
        private const val BUFFER_SIZE = 64 * 1024

        private val SAFE_VERSION_ID_RE = Regex("^[a-zA-Z0-9._-]{1,64}$")
        private val SHA1_RE = Regex("^[a-fA-F0-9]{40}$")

        private val ALLOWED_MOJANG_HOSTS = setOf(
            "piston-meta.mojang.com",
            "piston-data.mojang.com",
            "launchermeta.mojang.com",
            "launcher.mojang.com",
            "libraries.minecraft.net",
            "resources.download.minecraft.net"
        )

        fun assertSafeVersionId(versionId: String): String {
            val clean = versionId.trim()
            require(SAFE_VERSION_ID_RE.matches(clean) && !clean.contains("..")) {
                "ID versi Minecraft tidak valid: '$versionId'"
            }
            return clean
        }

        fun assertAllowedMojangUrl(rawUrl: String): URL {
            val parsed = URL(rawUrl.trim())
            require(parsed.protocol.equals("https", ignoreCase = true)) {
                "Hanya HTTPS yang diizinkan untuk server resmi Mojang: $rawUrl"
            }
            val host = parsed.host.lowercase(Locale.US)
            require(ALLOWED_MOJANG_HOSTS.contains(host)) {
                "Host ditolak (bukan server resmi Mojang): $host"
            }
            return parsed
        }

        fun resolveInside(baseDir: File, vararg segments: String): File {
            val baseCanonical = baseDir.canonicalFile
            var target = baseCanonical
            for (seg in segments) {
                target = File(target, seg)
            }
            val targetCanonical = target.canonicalFile
            val basePath = baseCanonical.path
            val targetPath = targetCanonical.path
            require(targetPath == basePath || targetPath.startsWith(basePath + File.separator)) {
                "Akses path di luar direktori Minecraft ditolak: ${segments.joinToString("/")}"
            }
            return targetCanonical
        }

        fun mavenNameToPath(coord: String): String? {
            val trimmed = coord.trim()
            if (trimmed.isEmpty()) return null
            val atIdx = trimmed.indexOf('@')
            val ext = if (atIdx >= 0) trimmed.substring(atIdx + 1).trim().ifEmpty { "jar" } else "jar"
            val base = if (atIdx >= 0) trimmed.substring(0, atIdx) else trimmed
            val parts = base.split(":")
            if (parts.size < 3) return null
            val group = parts[0].trim()
            val artifact = parts[1].trim()
            val version = parts[2].trim()
            val classifier = parts.getOrNull(3)?.trim().orEmpty()
            if (group.isEmpty() || artifact.isEmpty() || version.isEmpty()) return null
            val groupPath = group.replace('.', '/')
            val suffix = if (classifier.isNotEmpty()) "-$classifier" else ""
            val rel = "$groupPath/$artifact/$version/$artifact-$version$suffix.$ext"
            return if (rel.contains("..") || rel.contains('\u0000')) null else rel
        }

        /**
         * Evaluates Mojang library rules for Linux/Android runtime on the given ABI.
         */
        fun isLibraryAllowed(rules: JSONArray?, abi: String): Boolean {
            if (rules == null || rules.length() == 0) return true
            val targetArch = if (abi == "armeabi-v7a") "arm" else "aarch64"
            var allowed = false
            for (i in 0 until rules.length()) {
                val rule = rules.optJSONObject(i) ?: continue
                val features = rule.optJSONObject("features")
                if (features != null && features.length() > 0) continue

                val osObj = rule.optJSONObject("os")
                val osName = osObj?.optString("name", "")?.lowercase(Locale.US).orEmpty()
                val osArch = osObj?.optString("arch", "")?.lowercase(Locale.US).orEmpty()

                val nameMatch = osName.isEmpty() || osName == "linux"
                val archMatch = osArch.isEmpty() ||
                    osArch == targetArch ||
                    (osArch == "arm64" && targetArch == "aarch64") ||
                    (osArch == "arm32" && targetArch == "arm")

                if (nameMatch && archMatch) {
                    allowed = rule.optString("action", "disallow") == "allow"
                }
            }
            return allowed
        }

        fun isCoreAssetKey(key: String): Boolean =
            key.startsWith("icons/") ||
                key.startsWith("minecraft/icons/") ||
                key.endsWith("pack.mcmeta") ||
                key.contains("lang/en_us") ||
                key.contains("lang/id_id") ||
                key.contains("sounds.json")

        /**
         * Offline recursive loader for `<versionId>.json` that merges `inheritsFrom`
         * parent metadata (libraries, arguments.game, arguments.jvm, downloads, logging)
         * without triggering network requests during launch preflight.
         */
        fun loadAndMergeLocalVersionJson(
            versionsDir: File,
            versionId: String,
            visited: MutableSet<String> = mutableSetOf()
        ): JSONObject {
            val safeId = assertSafeVersionId(versionId)
            if (!visited.add(safeId)) {
                throw IllegalStateException("Rantai inheritsFrom melingkar terdeteksi pada $safeId")
            }
            val versionDir = resolveInside(versionsDir, safeId)
            val jsonFile = resolveInside(versionDir, "$safeId.json")
            require(jsonFile.exists()) { "Version JSON $safeId.json tidak ditemukan." }

            val meta = JSONObject(jsonFile.readText(Charsets.UTF_8))
            val parentId = meta.optString("inheritsFrom", "").trim()
            if (parentId.isEmpty()) return meta

            val parentDir = resolveInside(versionsDir, parentId)
            val parentJsonFile = resolveInside(parentDir, "$parentId.json")
            if (!parentJsonFile.exists()) {
                meta.put("_missingParent", parentId)
                return meta
            }

            val parentMeta = loadAndMergeLocalVersionJson(versionsDir, parentId, visited)
            val merged = JSONObject(parentMeta.toString())
            val keys = meta.keys()
            while (keys.hasNext()) {
                val k = keys.next()
                if (k != "libraries" && k != "arguments" && k != "downloads" && k != "logging") {
                    merged.put(k, meta.get(k))
                }
            }

            val childDownloads = meta.optJSONObject("downloads")
            if (childDownloads != null && childDownloads.has("client")) {
                merged.put("downloads", childDownloads)
            }
            val childLogging = meta.optJSONObject("logging")
            if (childLogging?.optJSONObject("client")?.has("file") == true) {
                merged.put("logging", childLogging)
            }

            val mergedLibs = JSONArray()
            val parentLibs = parentMeta.optJSONArray("libraries") ?: JSONArray()
            val childLibs = meta.optJSONArray("libraries") ?: JSONArray()
            for (i in 0 until parentLibs.length()) mergedLibs.put(parentLibs.get(i))
            for (i in 0 until childLibs.length()) mergedLibs.put(childLibs.get(i))
            merged.put("libraries", mergedLibs)

            val parentArgs = parentMeta.optJSONObject("arguments")
            val childArgs = meta.optJSONObject("arguments")
            if (parentArgs != null || childArgs != null) {
                val mergedArgs = JSONObject()
                for (section in listOf("game", "jvm")) {
                    val arr = JSONArray()
                    val pArr = parentArgs?.optJSONArray(section) ?: JSONArray()
                    val cArr = childArgs?.optJSONArray(section) ?: JSONArray()
                    for (i in 0 until pArr.length()) arr.put(pArr.get(i))
                    for (i in 0 until cArr.length()) arr.put(cArr.get(i))
                    mergedArgs.put(section, arr)
                }
                merged.put("arguments", mergedArgs)
            }

            val chain = parentMeta.optJSONArray("_inheritsFromChain") ?: JSONArray()
            val nextChain = JSONArray()
            nextChain.put(parentId)
            for (i in 0 until chain.length()) nextChain.put(chain.get(i))
            merged.put("_inheritsFromChain", nextChain)
            return merged
        }

        fun isDiskFullError(err: Throwable?): Boolean {
            var cur = err
            while (cur != null) {
                val msg = cur.message.orEmpty().lowercase(Locale.US)
                if (msg.contains("enospc") ||
                    msg.contains("edquot") ||
                    msg.contains("no space left") ||
                    msg.contains("disk full") ||
                    msg.contains("penyimpanan tidak cukup")
                ) {
                    return true
                }
                cur = cur.cause
            }
            return false
        }

        fun isNonRetryableError(err: Throwable?): Boolean {
            if (isDiskFullError(err)) return true
            val msg = err?.message.orEmpty()
            if (msg.contains("Host ditolak") || msg.contains("Hanya HTTPS") || msg.contains("ABORTED")) {
                return true
            }
            return Regex("\\bHTTP (400|401|403|404|410|451)\\b").containsMatchIn(msg)
        }

        fun classifyError(err: Throwable, label: String): String {
            if (isDiskFullError(err)) {
                return "Penyimpanan tidak cukup ($label). Kosongkan ruang perangkat lalu coba lagi."
            }
            return when (err) {
                is UnknownHostException -> "Koneksi DNS gagal ke server resmi Mojang ($label). Periksa koneksi internet."
                is ConnectException, is NoRouteToHostException -> "Tidak dapat terhubung ke server resmi Mojang ($label)."
                is SocketTimeoutException -> "Waktu tunggu koneksi habis saat mengunduh $label."
                else -> err.message?.takeIf { it.isNotBlank() } ?: "Gagal mengunduh $label"
            }
        }

        fun verifyFile(
            file: File,
            expectedSha1: String,
            expectedSize: Long = 0L
        ): FileCheck {
            if (!file.exists() || !file.isFile) {
                return FileCheck(false, null, 0L, "File hilang")
            }
            val size = file.length()
            if (size <= 0L && expectedSize > 0L) {
                return FileCheck(false, null, 0L, "File kosong (0 byte)")
            }
            if (expectedSize > 0L && size != expectedSize) {
                return FileCheck(false, null, size, "Ukuran tidak cocok (diharapkan $expectedSize B, didapat $size B)")
            }
            val sha1 = runCatching { computeSha1(file) }.getOrNull()
                ?: return FileCheck(false, null, size, "Gagal membaca file")
            if (expectedSha1.isNotBlank() && SHA1_RE.matches(expectedSha1)) {
                val ok = sha1.equals(expectedSha1, ignoreCase = true)
                return FileCheck(ok, sha1, size, if (ok) null else "SHA-1 tidak cocok (korup)")
            }
            return FileCheck(size > 0L, sha1, size, if (size > 0L) null else "File kosong")
        }

        fun computeSha1(file: File): String {
            val md = MessageDigest.getInstance("SHA-1")
            val buf = ByteArray(BUFFER_SIZE)
            FileInputStream(file).use { fis ->
                while (true) {
                    val read = fis.read(buf)
                    if (read <= 0) break
                    md.update(buf, 0, read)
                }
            }
            return md.digest().joinToString("") { "%02x".format(it) }
        }

        fun verifyZipReadable(file: File): Pair<Boolean, String?> {
            if (!file.exists() || file.length() == 0L) {
                return false to "File ZIP/JAR kosong atau hilang"
            }
            return try {
                ZipFile(file).use { zip ->
                    if (zip.size() == 0) false to "Arsip ZIP/JAR kosong" else true to null
                }
            } catch (e: Exception) {
                false to "Arsip ZIP/JAR rusak: ${e.message ?: "format tidak valid"}"
            }
        }

        private fun formatBytes(bytes: Long): String = when {
            bytes >= 1024L * 1024L * 1024L -> String.format(Locale.US, "%.2f GB", bytes / (1024.0 * 1024.0 * 1024.0))
            bytes >= 1024L * 1024L -> String.format(Locale.US, "%.1f MB", bytes / (1024.0 * 1024.0))
            bytes >= 1024L -> String.format(Locale.US, "%.1f KB", bytes / 1024.0)
            else -> "$bytes B"
        }
    }

    data class FileCheck(
        val ok: Boolean,
        val actualSha1: String?,
        val sizeBytes: Long,
        val reason: String?
    )

    private data class DownloadTask(
        val kind: String,
        val label: String,
        val url: String,
        val sha1: String,
        val size: Long,
        val destFile: File
    )

    data class ProgressSnapshot(
        val versionId: String,
        val state: String,
        val phase: String,
        val currentFile: String,
        val progressPercent: Int,
        val bytesDone: Long,
        val bytesTotal: Long,
        val filesDone: Int,
        val filesTotal: Int,
        val skippedVerified: Int,
        val verified: Int,
        val repaired: Int,
        val failed: Int,
        val speedBytesPerSec: Long,
        val etaSeconds: Long?,
        val error: String?
    )

    private val versionsDir = File(minecraftRoot, "versions")
    private val librariesDir = File(minecraftRoot, "libraries")
    private val assetsDir = File(minecraftRoot, "assets")
    private val assetsIndexesDir = File(assetsDir, "indexes")
    private val assetsObjectsDir = File(assetsDir, "objects")
    private val assetsLogConfigsDir = File(assetsDir, "log_configs")
    private val manifestCacheFile = File(cacheRoot, "downloads/version_manifest_v2.json")
    private val jobsFile = File(minecraftRoot, "download_jobs.json")

    private val cancelFlag = AtomicBoolean(false)

    init {
        listOf(
            minecraftRoot,
            versionsDir,
            librariesDir,
            assetsDir,
            assetsIndexesDir,
            assetsObjectsDir,
            assetsLogConfigsDir,
            manifestCacheFile.parentFile
        ).forEach { it?.mkdirs() }
    }

    fun cancelActiveDownload() {
        cancelFlag.set(true)
    }

    private fun checkFreeSpace(requiredBytes: Long): Pair<Boolean, Long?> {
        val needed = max(0L, requiredBytes) + MIN_FREE_MARGIN_BYTES
        return try {
            minecraftRoot.mkdirs()
            val stat = StatFs(minecraftRoot.absolutePath)
            val freeBytes = stat.availableBytes
            (freeBytes >= needed) to freeBytes
        } catch (_: Exception) {
            true to null
        }
    }

    private fun persistJob(snap: ProgressSnapshot) {
        runCatching {
            val existing = if (jobsFile.exists()) {
                runCatching { JSONArray(jobsFile.readText(Charsets.UTF_8)) }.getOrElse { JSONArray() }
            } else {
                JSONArray()
            }
            val updated = JSONArray()
            val entry = JSONObject()
                .put("versionId", snap.versionId)
                .put("state", snap.state)
                .put("phase", snap.phase)
                .put("currentFile", snap.currentFile)
                .put("progress", snap.progressPercent)
                .put("bytesDone", snap.bytesDone)
                .put("bytesTotal", snap.bytesTotal)
                .put("filesDone", snap.filesDone)
                .put("filesTotal", snap.filesTotal)
                .put("skippedVerifiedCount", snap.skippedVerified)
                .put("verifiedCount", snap.verified)
                .put("repairedCount", snap.repaired)
                .put("failedCount", snap.failed)
                .put("speedBytesPerSec", snap.speedBytesPerSec)
                .put("etaSeconds", snap.etaSeconds ?: JSONObject.NULL)
                .put("error", snap.error ?: JSONObject.NULL)
                .put("updatedAt", System.currentTimeMillis())
            updated.put(entry)
            for (i in 0 until min(29, existing.length())) {
                val obj = existing.optJSONObject(i) ?: continue
                if (obj.optString("versionId") != snap.versionId) {
                    updated.put(obj)
                }
            }
            JavaCoreEngine.atomicWrite(jobsFile, updated.toString(2))
        }
    }

    fun fetchManifest(forceRefresh: Boolean = false): JSONObject {
        val fresh = manifestCacheFile.exists() &&
            System.currentTimeMillis() - manifestCacheFile.lastModified() < 10 * 60 * 1000L
        if (!forceRefresh && fresh) {
            runCatching { return JSONObject(manifestCacheFile.readText(Charsets.UTF_8)) }
        }
        val bundledFallback = File(JavaCoreEngine.requireInternalDir(), "version_manifest_cache.json")
        return runCatching {
            val text = fetchTextWithRedirects(MOJANG_MANIFEST_URL)
            val parsed = JSONObject(text)
            require(parsed.has("versions") && parsed.has("latest")) {
                "Format manifest resmi Mojang tidak valid."
            }
            JavaCoreEngine.atomicWrite(manifestCacheFile, text)
            parsed
        }.getOrElse { err ->
            when {
                manifestCacheFile.exists() && manifestCacheFile.length() > 0L ->
                    JSONObject(manifestCacheFile.readText(Charsets.UTF_8))
                bundledFallback.exists() && bundledFallback.length() > 0L ->
                    JSONObject(bundledFallback.readText(Charsets.UTF_8))
                else -> throw err
            }
        }
    }

    private fun fetchTextWithRedirects(rawUrl: String): String {
        var currentUrl = rawUrl
        for (hop in 0..MAX_REDIRECTS) {
            val url = assertAllowedMojangUrl(currentUrl)
            val conn = (url.openConnection() as HttpURLConnection).apply {
                instanceFollowRedirects = false
                requestMethod = "GET"
                connectTimeout = CONNECT_TIMEOUT_MS
                readTimeout = READ_TIMEOUT_MS
                setRequestProperty("User-Agent", USER_AGENT)
                setRequestProperty("Accept-Encoding", "identity")
            }
            try {
                val code = conn.responseCode
                if (code in 300..399) {
                    val loc = conn.getHeaderField("Location")
                        ?: throw IOException("Redirect tanpa header Location dari ${url.host}")
                    val nextUrl = URL(url, loc).toString()
                    assertAllowedMojangUrl(nextUrl)
                    currentUrl = nextUrl
                    continue
                }
                if (code !in 200..299) {
                    throw IOException("HTTP $code saat mengambil metadata dari ${url.host}")
                }
                return conn.inputStream.bufferedReader(Charsets.UTF_8).use { it.readText() }
            } finally {
                conn.disconnect()
            }
        }
        throw IOException("Terlalu banyak redirect dari $rawUrl")
    }

    private fun resolveVersionEntry(versionId: String, forceRefreshManifest: Boolean = false): JSONObject {
        val safeId = assertSafeVersionId(versionId)
        val manifest = fetchManifest(forceRefreshManifest)
        val versions = manifest.optJSONArray("versions") ?: JSONArray()
        for (i in 0 until versions.length()) {
            val item = versions.optJSONObject(i) ?: continue
            if (item.optString("id") == safeId) return item
        }
        if (!forceRefreshManifest) {
            val refreshed = fetchManifest(true)
            val refArr = refreshed.optJSONArray("versions") ?: JSONArray()
            for (i in 0 until refArr.length()) {
                val item = refArr.optJSONObject(i) ?: continue
                if (item.optString("id") == safeId) return item
            }
        }
        throw IllegalArgumentException("Versi Minecraft '$safeId' tidak ditemukan di manifest resmi Mojang.")
    }

    /**
     * Resolves version JSON and merges optional `inheritsFrom` parent metadata.
     */
    private fun loadAndMergeVersionJson(
        versionId: String,
        visited: MutableSet<String> = mutableSetOf()
    ): JSONObject {
        val safeId = assertSafeVersionId(versionId)
        if (!visited.add(safeId)) {
            throw IllegalStateException("Rantai inheritsFrom melingkar terdeteksi pada $safeId")
        }
        val versionDir = resolveInside(versionsDir, safeId)
        val jsonFile = resolveInside(versionDir, "$safeId.json")
        require(jsonFile.exists()) { "Version JSON $safeId.json tidak ditemukan." }

        val meta = JSONObject(jsonFile.readText(Charsets.UTF_8))
        val parentId = meta.optString("inheritsFrom", "").trim()
        if (parentId.isEmpty()) return meta

        val parentEntry = runCatching { resolveVersionEntry(parentId) }.getOrNull()
        val parentDir = resolveInside(versionsDir, parentId)
        val parentJsonFile = resolveInside(parentDir, "$parentId.json")
        if (parentEntry != null) {
            val expectedSha1 = parentEntry.optString("sha1", "")
            val check = verifyFile(parentJsonFile, expectedSha1, 0L)
            if (!check.ok) {
                downloadWithResumeAndVerify(
                    url = parentEntry.getString("url"),
                    destFile = parentJsonFile,
                    expectedSha1 = expectedSha1,
                    expectedSize = 0L,
                    label = "$parentId.json",
                    onDelta = {}
                )
            }
        }
        if (!parentJsonFile.exists()) return meta

        val parentMeta = loadAndMergeVersionJson(parentId, visited)
        val merged = JSONObject(parentMeta.toString())
        val keys = meta.keys()
        while (keys.hasNext()) {
            val k = keys.next()
            if (k != "libraries" && k != "arguments" && k != "downloads" && k != "logging") {
                merged.put(k, meta.get(k))
            }
        }

        // Prefer child downloads/logging when populated, otherwise keep inherited parent values
        val childDownloads = meta.optJSONObject("downloads")
        if (childDownloads != null && childDownloads.has("client")) {
            merged.put("downloads", childDownloads)
        }
        val childLogging = meta.optJSONObject("logging")
        if (childLogging?.optJSONObject("client")?.has("file") == true) {
            merged.put("logging", childLogging)
        }

        // Merge libraries (parent first, then child)
        val mergedLibs = JSONArray()
        val parentLibs = parentMeta.optJSONArray("libraries") ?: JSONArray()
        val childLibs = meta.optJSONArray("libraries") ?: JSONArray()
        for (i in 0 until parentLibs.length()) mergedLibs.put(parentLibs.get(i))
        for (i in 0 until childLibs.length()) mergedLibs.put(childLibs.get(i))
        merged.put("libraries", mergedLibs)

        // Merge arguments.game and arguments.jvm
        val parentArgs = parentMeta.optJSONObject("arguments")
        val childArgs = meta.optJSONObject("arguments")
        if (parentArgs != null || childArgs != null) {
            val mergedArgs = JSONObject()
            for (section in listOf("game", "jvm")) {
                val arr = JSONArray()
                val pArr = parentArgs?.optJSONArray(section) ?: JSONArray()
                val cArr = childArgs?.optJSONArray(section) ?: JSONArray()
                for (i in 0 until pArr.length()) arr.put(pArr.get(i))
                for (i in 0 until cArr.length()) arr.put(cArr.get(i))
                mergedArgs.put(section, arr)
            }
            merged.put("arguments", mergedArgs)
        }

        val chain = parentMeta.optJSONArray("_inheritsFromChain") ?: JSONArray()
        val nextChain = JSONArray()
        nextChain.put(parentId)
        for (i in 0 until chain.length()) nextChain.put(chain.get(i))
        merged.put("_inheritsFromChain", nextChain)
        return merged
    }

    /**
     * Downloads a single file from an official Mojang host with:
     * - Skip-if-already-valid (size + SHA-1)
     * - HTTP Range resume using `.part`
     * - Exponential backoff retry (max 3 attempts)
     * - Fast-fail on ENOSPC / 4xx / untrusted host
     * - fsync + atomic rename
     */
    private fun downloadWithResumeAndVerify(
        url: String,
        destFile: File,
        expectedSha1: String,
        expectedSize: Long,
        label: String,
        forceReinstall: Boolean = false,
        onDelta: (Long) -> Unit
    ): Pair<Boolean, Boolean> {
        assertAllowedMojangUrl(url)
        destFile.parentFile?.mkdirs()

        val hadExisting = destFile.exists()
        // Skip if existing file already matches size + SHA-1 (unless forceReinstall requested)
        if (hadExisting && !forceReinstall) {
            val existingCheck = verifyFile(destFile, expectedSha1, expectedSize)
            if (existingCheck.ok) {
                return true to false // skipped=true, repaired=false
            }
            destFile.delete()
        } else if (hadExisting && forceReinstall) {
            destFile.delete()
        }

        val partFile = File(destFile.parentFile, "${destFile.name}.part")
        var lastError: Throwable? = null

        for (attempt in 1..MAX_RETRIES) {
            if (cancelFlag.get()) throw IOException("ABORTED")
            var currentUrl = url
            try {
                var existingBytes = if (partFile.exists()) partFile.length() else 0L
                if (expectedSize > 0L && existingBytes > expectedSize) {
                    partFile.delete()
                    existingBytes = 0L
                }

                var finalConn: HttpURLConnection? = null
                for (hop in 0..MAX_REDIRECTS) {
                    val parsed = assertAllowedMojangUrl(currentUrl)
                    val conn = (parsed.openConnection() as HttpURLConnection).apply {
                        instanceFollowRedirects = false
                        requestMethod = "GET"
                        connectTimeout = CONNECT_TIMEOUT_MS
                        readTimeout = READ_TIMEOUT_MS
                        setRequestProperty("User-Agent", USER_AGENT)
                        setRequestProperty("Accept-Encoding", "identity")
                        if (existingBytes > 0L) {
                            setRequestProperty("Range", "bytes=$existingBytes-")
                        }
                    }
                    val code = conn.responseCode
                    if (code in 300..399) {
                        val loc = conn.getHeaderField("Location")
                        conn.disconnect()
                        if (loc.isNullOrBlank()) throw IOException("Redirect kosong dari ${parsed.host}")
                        val nextUrl = URL(parsed, loc).toString()
                        assertAllowedMojangUrl(nextUrl)
                        currentUrl = nextUrl
                        continue
                    }
                    finalConn = conn
                    break
                }

                val conn = finalConn ?: throw IOException("Terlalu banyak redirect untuk $label")
                try {
                    val code = conn.responseCode
                    if (code == 416) {
                        partFile.delete()
                        continue
                    }
                    if (code !in 200..299 && code != 206) {
                        throw IOException("HTTP $code saat mengunduh $label")
                    }

                    val append = code == 206 && existingBytes > 0L
                    BufferedInputStream(conn.inputStream, BUFFER_SIZE).use { input ->
                        FileOutputStream(partFile, append).use { fos ->
                            val buf = ByteArray(BUFFER_SIZE)
                            while (true) {
                                if (cancelFlag.get()) throw IOException("ABORTED")
                                val read = input.read(buf)
                                if (read <= 0) break
                                fos.write(buf, 0, read)
                                onDelta(read.toLong())
                            }
                            fos.fd.sync()
                        }
                    }
                } finally {
                    conn.disconnect()
                }

                val check = verifyFile(partFile, expectedSha1, expectedSize)
                if (!check.ok) {
                    partFile.delete()
                    throw IOException("Verifikasi gagal untuk $label: ${check.reason}")
                }

                if (destFile.exists()) destFile.delete()
                if (!partFile.renameTo(destFile)) {
                    partFile.copyTo(destFile, overwrite = true)
                    partFile.delete()
                }
                return false to hadExisting
            } catch (err: Throwable) {
                if (cancelFlag.get() || err.message == "ABORTED") throw IOException("ABORTED")
                lastError = err
                if (isNonRetryableError(err) || attempt == MAX_RETRIES) {
                    throw IOException(classifyError(err, label), err)
                }
                val backoffMs = min(8000L, (500.0 * 3.0.pow(attempt - 1)).toLong())
                Thread.sleep(backoffMs)
            }
        }
        throw IOException(classifyError(lastError ?: IOException("Gagal"), label))
    }

    private fun extractNativesFromJar(jarFile: File, targetDir: File): List<String> {
        targetDir.mkdirs()
        val extracted = mutableListOf<String>()
        val targetCanonical = targetDir.canonicalFile
        ZipFile(jarFile).use { zip ->
            val entries = zip.entries()
            while (entries.hasMoreElements()) {
                val entry = entries.nextElement()
                if (entry.isDirectory) continue
                val name = entry.name
                if (name.startsWith("META-INF/") || name.contains("..") || name.startsWith("/")) continue
                val lower = name.lowercase(Locale.US)
                if (!lower.endsWith(".so") && !lower.contains(".so.")) continue
                val baseName = File(name).name
                val outFile = File(targetCanonical, baseName).canonicalFile
                if (!outFile.path.startsWith(targetCanonical.path + File.separator)) continue
                zip.getInputStream(entry).use { input ->
                    FileOutputStream(outFile).use { output ->
                        input.copyTo(output, BUFFER_SIZE)
                        output.fd.sync()
                    }
                }
                extracted.add(baseName)
            }
        }
        return extracted
    }

    /**
     * Downloads, verifies, and installs a complete official Mojang version.
     */
    fun installVersion(
        versionId: String,
        abi: String = JavaCoreEngine.targetAbi(),
        assetScope: String = "full",
        forceReinstall: Boolean = false,
        onProgress: ((ProgressSnapshot) -> Unit)? = null
    ): JSONObject {
        cancelFlag.set(false)
        val safeId = assertSafeVersionId(versionId)
        val scope = if (assetScope == "core") "core" else "full"
        val versionDir = resolveInside(versionsDir, safeId)
        val versionJsonFile = resolveInside(versionDir, "$safeId.json")
        val clientJarFile = resolveInside(versionDir, "$safeId.jar")
        val nativesDir = resolveInside(versionDir, "natives", abi)
        versionDir.mkdirs()
        nativesDir.mkdirs()

        val skippedAtomic = AtomicInteger(0)
        val verifiedAtomic = AtomicInteger(0)
        val repairedAtomic = AtomicInteger(0)
        val failedAtomic = AtomicInteger(0)
        val bytesDoneAtomic = AtomicLong(0L)
        val filesDoneAtomic = AtomicInteger(0)
        val lastReportMs = AtomicLong(0L)
        val failedFilesList = Collections.synchronizedList(mutableListOf<JSONObject>())
        var bytesTotal = 0L
        var filesTotal = 0
        val startMs = System.currentTimeMillis()

        fun report(state: String, phase: String, currentFile: String, error: String? = null, force: Boolean = false) {
            val now = System.currentTimeMillis()
            if (!force && state == "downloading" && now - lastReportMs.get() < 120L) return
            lastReportMs.set(now)
            val bDone = bytesDoneAtomic.get()
            val fDone = filesDoneAtomic.get()
            val elapsedSec = max(0.25, (now - startMs) / 1000.0)
            val speed = (bDone / elapsedSec).toLong()
            val eta = if (speed > 0L && bytesTotal > bDone) (bytesTotal - bDone) / speed else null
            val pct = if (state == "completed") 100 else if (bytesTotal > 0L) {
                min(97, ((bDone * 96L) / bytesTotal).toInt())
            } else if (filesTotal > 0) {
                min(97, (fDone * 96) / filesTotal)
            } else 0
            val snap = ProgressSnapshot(
                versionId = safeId,
                state = state,
                phase = phase,
                currentFile = currentFile,
                progressPercent = pct,
                bytesDone = bDone,
                bytesTotal = bytesTotal,
                filesDone = fDone,
                filesTotal = filesTotal,
                skippedVerified = skippedAtomic.get(),
                verified = verifiedAtomic.get(),
                repaired = repairedAtomic.get(),
                failed = failedAtomic.get(),
                speedBytesPerSec = speed,
                etaSeconds = eta,
                error = error
            )
            persistJob(snap)
            onProgress?.invoke(snap)
        }

        return try {
            report("downloading", "Mengambil manifest resmi Mojang...", "version_manifest_v2.json", force = true)
            val entry = resolveVersionEntry(safeId)
            val jsonSha1 = entry.optString("sha1", "")

            // 1. Version JSON
            report("downloading", "Mengunduh version JSON...", "$safeId.json", force = true)
            val (jsonSkipped, jsonRepaired) = downloadWithResumeAndVerify(
                url = entry.getString("url"),
                destFile = versionJsonFile,
                expectedSha1 = jsonSha1,
                expectedSize = 0L,
                label = "$safeId.json",
                forceReinstall = forceReinstall,
                onDelta = {}
            )
            if (jsonSkipped) skippedAtomic.incrementAndGet() else {
                verifiedAtomic.incrementAndGet()
                if (jsonRepaired) repairedAtomic.incrementAndGet()
            }

            val meta = loadAndMergeVersionJson(safeId)

            // 2. Asset index JSON
            val assetIndexObj = meta.optJSONObject("assetIndex")
            var assetIndexData: JSONObject? = null
            var assetIndexId = meta.optString("assets", "legacy")
            if (assetIndexObj != null) {
                assetIndexId = assetIndexObj.optString("id", assetIndexId)
                val indexFile = resolveInside(assetsIndexesDir, "$assetIndexId.json")
                report("downloading", "Mengunduh asset index $assetIndexId.json...", "assets/indexes/$assetIndexId.json", force = true)
                val (idxSkipped, idxRepaired) = downloadWithResumeAndVerify(
                    url = assetIndexObj.getString("url"),
                    destFile = indexFile,
                    expectedSha1 = assetIndexObj.optString("sha1", ""),
                    expectedSize = assetIndexObj.optLong("size", 0L),
                    label = "asset index $assetIndexId",
                    forceReinstall = forceReinstall,
                    onDelta = {}
                )
                if (idxSkipped) skippedAtomic.incrementAndGet() else {
                    verifiedAtomic.incrementAndGet()
                    if (idxRepaired) repairedAtomic.incrementAndGet()
                }
                assetIndexData = runCatching { JSONObject(indexFile.readText(Charsets.UTF_8)) }.getOrElse {
                    indexFile.delete()
                    throw IOException("Asset index $assetIndexId.json rusak (JSON tidak valid).")
                }
            }

            // 3. Build deduplicated task list
            val tasks = mutableListOf<DownloadTask>()
            val seenPaths = mutableSetOf<String>()
            fun addUnique(task: DownloadTask): Boolean {
                val canonical = task.destFile.canonicalPath
                if (!seenPaths.add(canonical)) return false
                tasks.add(task)
                return true
            }

            // Logging config (log4j2 XML)
            val loggingClient = meta.optJSONObject("logging")?.optJSONObject("client")
            val loggingFileObj = loggingClient?.optJSONObject("file")
            val loggingArg = loggingClient?.optString("argument", "-Dlog4j.configurationFile=\${path}")
            var loggingFile: File? = null
            if (loggingFileObj != null && loggingFileObj.optString("url").isNotBlank()) {
                val logName = File(loggingFileObj.getString("id")).name
                loggingFile = resolveInside(assetsLogConfigsDir, logName)
                addUnique(
                    DownloadTask(
                        kind = "logging-config",
                        label = "log config $logName",
                        url = loggingFileObj.getString("url"),
                        sha1 = loggingFileObj.optString("sha1", ""),
                        size = loggingFileObj.optLong("size", 0L),
                        destFile = loggingFile
                    )
                )
            }

            // Client JAR
            val clientObj = meta.optJSONObject("downloads")?.optJSONObject("client")
            if (clientObj != null) {
                addUnique(
                    DownloadTask(
                        kind = "client-jar",
                        label = "$safeId.jar",
                        url = clientObj.getString("url"),
                        sha1 = clientObj.optString("sha1", ""),
                        size = clientObj.optLong("size", 0L),
                        destFile = clientJarFile
                    )
                )
            }

            // Libraries & native classifiers
            val nativeJars = mutableListOf<File>()
            val seenNativeJars = mutableSetOf<String>()
            var librariesCount = 0
            var librariesBytes = 0L
            var nativesCount = 0
            val libsArr = meta.optJSONArray("libraries") ?: JSONArray()
            for (i in 0 until libsArr.length()) {
                val lib = libsArr.optJSONObject(i) ?: continue
                if (!isLibraryAllowed(lib.optJSONArray("rules"), abi)) continue
                val libName = lib.optString("name", "")
                val downloads = lib.optJSONObject("downloads")
                val art = downloads?.optJSONObject("artifact")
                if (art != null && art.optString("url").isNotBlank()) {
                    val rel = art.optString("path", "").ifBlank { mavenNameToPath(libName).orEmpty() }
                    if (rel.isNotBlank()) {
                        val dest = resolveInside(librariesDir, rel)
                        if (addUnique(
                                DownloadTask(
                                    kind = "library",
                                    label = libName.ifBlank { rel },
                                    url = art.getString("url"),
                                    sha1 = art.optString("sha1", ""),
                                    size = art.optLong("size", 0L),
                                    destFile = dest
                                )
                            )
                        ) {
                            librariesCount++
                            librariesBytes += art.optLong("size", 0L)
                        }
                    }
                }
                val nativeKey = lib.optJSONObject("natives")?.optString("linux", "").orEmpty()
                val nativeArt = if (nativeKey.isNotEmpty()) {
                    downloads?.optJSONObject("classifiers")?.optJSONObject(nativeKey)
                } else null
                if (nativeArt != null && nativeArt.optString("url").isNotBlank()) {
                    val rel = nativeArt.optString("path", "")
                        .ifBlank { mavenNameToPath("$libName:$nativeKey").orEmpty() }
                    if (rel.isNotBlank()) {
                        val dest = resolveInside(librariesDir, rel)
                        if (addUnique(
                                DownloadTask(
                                    kind = "native",
                                    label = "$libName ($nativeKey)",
                                    url = nativeArt.getString("url"),
                                    sha1 = nativeArt.optString("sha1", ""),
                                    size = nativeArt.optLong("size", 0L),
                                    destFile = dest
                                )
                            )
                        ) {
                            nativesCount++
                        }
                        if (seenNativeJars.add(dest.canonicalPath)) {
                            nativeJars.add(dest)
                        }
                    }
                }
            }

            // Asset objects (deduplicated by SHA-1 hash)
            val objectsObj = assetIndexData?.optJSONObject("objects") ?: JSONObject()
            val allUniqueHashes = mutableSetOf<String>()
            val seenAssetHashes = mutableSetOf<String>()
            var assetsBytes = 0L
            val assetKeys = objectsObj.keys()
            while (assetKeys.hasNext()) {
                val key = assetKeys.next()
                val obj = objectsObj.optJSONObject(key) ?: continue
                val hash = obj.optString("hash", "").lowercase(Locale.US)
                if (!SHA1_RE.matches(hash)) continue
                allUniqueHashes.add(hash)
                if (scope == "core" && !isCoreAssetKey(key)) continue
                if (!seenAssetHashes.add(hash)) continue
                val prefix = hash.substring(0, 2)
                val dest = resolveInside(assetsObjectsDir, prefix, hash)
                val url = "https://resources.download.minecraft.net/$prefix/$hash"
                val size = obj.optLong("size", 0L)
                if (addUnique(DownloadTask("asset", key, url, hash, size, dest))) {
                    assetsBytes += size
                }
            }

            // 4. Pre-flight disk space check (only count missing or mismatched files)
            var remainingBytes = 0L
            for (t in tasks) {
                if (forceReinstall || !t.destFile.exists() || (t.size > 0L && t.destFile.length() != t.size)) {
                    remainingBytes += t.size
                }
            }
            val (hasSpace, freeBytes) = checkFreeSpace(remainingBytes)
            if (!hasSpace) {
                val msg = "Penyimpanan tidak cukup untuk Minecraft $safeId. " +
                    "Dibutuhkan ${formatBytes(remainingBytes + MIN_FREE_MARGIN_BYTES)}, tersedia ${formatBytes(freeBytes ?: 0L)}."
                report("failed", msg, "", msg, force = true)
                return JSONObject().put("ok", false).put("versionId", safeId).put("error", msg)
            }

            // 5. Execute bounded parallel downloads (4 workers), continue on single-file failure
            filesTotal = tasks.size
            bytesTotal = tasks.sumOf { it.size }
            report("downloading", "Mengunduh $filesTotal file resmi Mojang...", tasks.firstOrNull()?.label.orEmpty(), force = true)

            val workerCount = max(1, min(4, tasks.size))
            val pool = Executors.newFixedThreadPool(workerCount)
            val futures = mutableListOf<Future<Unit>>()
            try {
                for (task in tasks) {
                    futures.add(pool.submit<Unit> {
                        if (cancelFlag.get()) return@submit
                        try {
                            val (wasSkipped, wasRepaired) = downloadWithResumeAndVerify(
                                url = task.url,
                                destFile = task.destFile,
                                expectedSha1 = task.sha1,
                                expectedSize = task.size,
                                label = task.label,
                                forceReinstall = forceReinstall,
                                onDelta = { delta ->
                                    bytesDoneAtomic.addAndGet(delta)
                                    report("downloading", "Mengunduh ${task.kind}...", task.label)
                                }
                            )
                            if (wasSkipped) {
                                skippedAtomic.incrementAndGet()
                                bytesDoneAtomic.addAndGet(task.size)
                            } else {
                                verifiedAtomic.incrementAndGet()
                                if (wasRepaired) repairedAtomic.incrementAndGet()
                            }
                        } catch (err: Throwable) {
                            if (cancelFlag.get() || err.message == "ABORTED") return@submit
                            failedAtomic.incrementAndGet()
                            val reason = classifyError(err, task.label)
                            if (failedFilesList.size < 200) {
                                failedFilesList.add(
                                    JSONObject()
                                        .put("kind", task.kind)
                                        .put("path", task.label)
                                        .put("reason", reason)
                                )
                            }
                        } finally {
                            val done = filesDoneAtomic.incrementAndGet()
                            report("downloading", "Terverifikasi $done/$filesTotal", task.label)
                        }
                    })
                }
                for (f in futures) {
                    runCatching { f.get() }
                }
            } finally {
                pool.shutdownNow()
            }

            if (cancelFlag.get()) {
                report("cancelled", "Unduhan dibatalkan.", "", force = true)
                return JSONObject().put("ok", false).put("versionId", safeId).put("status", "cancelled")
            }

            // 6. Verify client JAR ZIP integrity & extract natives
            report("installing", "Memverifikasi client JAR & mengekstrak natives...", "$safeId.jar", force = true)
            val clientJarOk = if (clientJarFile.exists() && clientJarFile.length() > 0L) {
                val (jarOk, jarErr) = verifyZipReadable(clientJarFile)
                if (!jarOk) {
                    clientJarFile.delete()
                    failedAtomic.incrementAndGet()
                    failedFilesList.add(
                        JSONObject().put("kind", "client-jar").put("path", "versions/$safeId/$safeId.jar").put("reason", jarErr ?: "JAR rusak")
                    )
                    false
                } else true
            } else {
                false
            }

            val extractedNatives = mutableSetOf<String>()
            val extractErrors = JSONArray()
            for (jar in nativeJars) {
                if (!jar.exists()) continue
                runCatching { extractedNatives.addAll(extractNativesFromJar(jar, nativesDir)) }
                    .onFailure { extractErrors.put("${jar.name}: ${it.message}") }
            }

            val nativesManifest = JSONObject()
                .put("versionId", safeId)
                .put("abi", abi)
                .put("extractedSharedLibraries", JSONArray(extractedNatives.toList()))
                .put("extractionErrors", extractErrors)
                .put("generatedAt", System.currentTimeMillis())
            JavaCoreEngine.atomicWrite(File(nativesDir, "natives-manifest.json"), nativesManifest.toString(2))

            // 7. Save install-manifest.json honestly
            val failedCount = failedAtomic.get()
            val corruptedArr = JSONArray().apply { failedFilesList.forEach { put(it) } }
            val allAssetsDone = scope == "full" && seenAssetHashes.size >= allUniqueHashes.size && failedCount == 0
            val hasLogging = loggingFile == null || (loggingFile.exists() && loggingFile.length() > 0L)
            val readyToLaunch = failedCount == 0 && allAssetsDone && hasLogging && extractErrors.length() == 0 && clientJarOk
            val integrityStatus = when {
                !clientJarOk -> "corrupted"
                failedCount > 0 -> "partial"
                !readyToLaunch -> "partial"
                else -> "installed"
            }

            val installManifest = JSONObject()
                .put("versionId", safeId)
                .put("type", meta.optString("type", entry.optString("type", "release")))
                .put("manifestSha1", jsonSha1)
                .put("mainClass", meta.optString("mainClass", "net.minecraft.client.main.Main"))
                .put("requiredJavaMajor", meta.optJSONObject("javaVersion")?.optInt("majorVersion", 0) ?: 0)
                .put("deviceAbi", abi)
                .put("assetScope", scope)
                .put("assetIndexId", assetIndexId)
                .put("clientJarSize", clientObj?.optLong("size", clientJarFile.length()) ?: clientJarFile.length())
                .put("clientJarSha1", clientObj?.optString("sha1", "").orEmpty())
                .put("librariesCount", librariesCount)
                .put("librariesBytes", librariesBytes)
                .put("nativesCount", nativesCount)
                .put("nativesDir", "versions/$safeId/natives/$abi")
                .put("nativesExtracted", JSONArray(extractedNatives.toList()))
                .put("assetsTotalInIndex", objectsObj.length())
                .put("assetsDownloaded", seenAssetHashes.size)
                .put("assetsBytes", assetsBytes)
                .put("loggingConfigId", loggingFileObj?.optString("id", "")?.takeIf { it.isNotBlank() } ?: JSONObject.NULL)
                .put("loggingConfigPath", if (loggingFile != null) "assets/log_configs/${loggingFile.name}" else JSONObject.NULL)
                .put("loggingConfigSha1", loggingFileObj?.optString("sha1", "") ?: JSONObject.NULL)
                .put("loggingConfigSize", loggingFileObj?.optLong("size", 0L) ?: 0L)
                .put("loggingConfigArgument", loggingArg ?: JSONObject.NULL)
                .put("integrityStatus", integrityStatus)
                .put("readyToLaunch", readyToLaunch)
                .put("corruptedFiles", corruptedArr)
                .put("lastVerifiedAt", System.currentTimeMillis())

            JavaCoreEngine.atomicWrite(File(versionDir, "install-manifest.json"), installManifest.toString(2))

            if (failedCount > 0) {
                val errMsg = "$failedCount file gagal diunduh/diverifikasi. Gunakan tombol Repair untuk mengulangi file yang gagal."
                report("failed", errMsg, "", errMsg, force = true)
                return JSONObject()
                    .put("ok", false)
                    .put("versionId", safeId)
                    .put("status", integrityStatus)
                    .put("readyToLaunch", false)
                    .put("failed", failedCount)
                    .put("corruptedFiles", corruptedArr)
                    .put("skippedVerified", skippedAtomic.get())
                    .put("repaired", repairedAtomic.get())
                    .put("error", errMsg)
            }

            report(
                "completed",
                if (readyToLaunch) "Lengkap & siap dimainkan." else "Core terinstal (unduh aset lengkap sebelum Play).",
                "Selesai",
                force = true
            )
            JSONObject()
                .put("ok", true)
                .put("versionId", safeId)
                .put("status", integrityStatus)
                .put("readyToLaunch", readyToLaunch)
                .put("librariesCount", librariesCount)
                .put("assetsDownloaded", seenAssetHashes.size)
                .put("assetsTotalInIndex", objectsObj.length())
                .put("skippedVerified", skippedAtomic.get())
                .put("repaired", repairedAtomic.get())
                .put("failed", 0)
        } catch (err: Throwable) {
            failedAtomic.incrementAndGet()
            val msg = classifyError(err, safeId)
            report("failed", "Gagal: $msg", "", msg, force = true)
            JSONObject()
                .put("ok", false)
                .put("versionId", safeId)
                .put("status", "failed")
                .put("readyToLaunch", false)
                .put("failed", failedAtomic.get())
                .put("error", msg)
        }
    }

    /**
     * Strictly verifies every required file for a version (version JSON, client JAR,
     * allowed libraries, native classifiers, asset index, assets, and logging config).
     */
    fun verifyVersion(versionId: String, abi: String = JavaCoreEngine.targetAbi()): JSONObject {
        val safeId = assertSafeVersionId(versionId)
        val versionDir = resolveInside(versionsDir, safeId)
        val jsonFile = resolveInside(versionDir, "$safeId.json")
        val clientJarFile = resolveInside(versionDir, "$safeId.jar")
        val installManifestFile = File(versionDir, "install-manifest.json")
        val rec = if (installManifestFile.exists()) {
            runCatching { JSONObject(installManifestFile.readText(Charsets.UTF_8)) }.getOrNull()
        } else null
        val scope = rec?.optString("assetScope", "full") ?: "full"

        val corrupted = JSONArray()
        var checked = 0
        var valid = 0
        var missing = 0

        fun addIssue(kind: String, path: String, reason: String) {
            corrupted.put(JSONObject().put("kind", kind).put("path", path).put("reason", reason))
        }

        // 1. Version JSON
        checked++
        val expectedJsonSha = runCatching { resolveVersionEntry(safeId).optString("sha1", "") }
            .getOrElse { rec?.optString("manifestSha1", "").orEmpty() }
        val jsonCheck = verifyFile(jsonFile, expectedJsonSha, 0L)
        if (!jsonCheck.ok) {
            if (!jsonFile.exists()) missing++
            addIssue("version-json", "versions/$safeId/$safeId.json", jsonCheck.reason ?: "Korup")
            return JSONObject()
                .put("ok", false)
                .put("versionId", safeId)
                .put("status", if (missing > 0) "missing" else "corrupted")
                .put("readyToLaunch", false)
                .put("checkedFiles", checked)
                .put("validFiles", valid)
                .put("missingFiles", missing)
                .put("corruptedFiles", corrupted)
        }
        val meta = runCatching { loadAndMergeLocalVersionJson(versionsDir, safeId) }.getOrNull()
        if (meta == null) {
            addIssue("version-json", "versions/$safeId/$safeId.json", "Format JSON tidak valid")
            return JSONObject()
                .put("ok", false)
                .put("versionId", safeId)
                .put("status", "corrupted")
                .put("readyToLaunch", false)
                .put("corruptedFiles", corrupted)
        }
        valid++

        // 2. Client JAR (size + SHA-1 + readable ZIP)
        val clientObj = meta.optJSONObject("downloads")?.optJSONObject("client")
        if (clientObj != null) {
            checked++
            val cCheck = verifyFile(clientJarFile, clientObj.optString("sha1", ""), clientObj.optLong("size", 0L))
            if (!cCheck.ok) {
                if (!clientJarFile.exists()) missing++
                addIssue("client-jar", "versions/$safeId/$safeId.jar", cCheck.reason ?: "Korup")
            } else {
                val (zipOk, zipErr) = verifyZipReadable(clientJarFile)
                if (!zipOk) {
                    addIssue("client-jar", "versions/$safeId/$safeId.jar", zipErr ?: "JAR rusak")
                } else {
                    valid++
                }
            }
        }

        // 3. Logging configuration
        val loggingFileObj = meta.optJSONObject("logging")?.optJSONObject("client")?.optJSONObject("file")
        if (loggingFileObj != null && loggingFileObj.optString("id").isNotBlank()) {
            val logName = File(loggingFileObj.getString("id")).name
            val logFile = resolveInside(assetsLogConfigsDir, logName)
            checked++
            val lCheck = verifyFile(logFile, loggingFileObj.optString("sha1", ""), loggingFileObj.optLong("size", 0L))
            if (!lCheck.ok) {
                if (!logFile.exists()) missing++
                addIssue("logging-config", "assets/log_configs/$logName", lCheck.reason ?: "Korup")
            } else {
                valid++
            }
        }

        // 4. Deduplicated libraries & native classifier JARs
        val seenPaths = mutableSetOf<String>()
        val libsArr = meta.optJSONArray("libraries") ?: JSONArray()
        for (i in 0 until libsArr.length()) {
            val lib = libsArr.optJSONObject(i) ?: continue
            if (!isLibraryAllowed(lib.optJSONArray("rules"), abi)) continue
            val libName = lib.optString("name", "")
            val downloads = lib.optJSONObject("downloads")
            val art = downloads?.optJSONObject("artifact")
            if (art != null) {
                val rel = art.optString("path", "").ifBlank { mavenNameToPath(libName).orEmpty() }
                if (rel.isNotBlank() && seenPaths.add(rel)) {
                    checked++
                    val f = resolveInside(librariesDir, rel)
                    val chk = verifyFile(f, art.optString("sha1", ""), art.optLong("size", 0L))
                    if (!chk.ok) {
                        if (!f.exists()) missing++
                        addIssue("library", "libraries/$rel", chk.reason ?: "Korup")
                    } else {
                        valid++
                    }
                }
            }
            val nativeKey = lib.optJSONObject("natives")?.optString("linux", "").orEmpty()
            val nativeArt = if (nativeKey.isNotEmpty()) {
                downloads?.optJSONObject("classifiers")?.optJSONObject(nativeKey)
            } else null
            if (nativeArt != null) {
                val rel = nativeArt.optString("path", "")
                    .ifBlank { mavenNameToPath("$libName:$nativeKey").orEmpty() }
                if (rel.isNotBlank() && seenPaths.add(rel)) {
                    checked++
                    val f = resolveInside(librariesDir, rel)
                    val chk = verifyFile(f, nativeArt.optString("sha1", ""), nativeArt.optLong("size", 0L))
                    if (!chk.ok) {
                        if (!f.exists()) missing++
                        addIssue("native", "libraries/$rel", chk.reason ?: "Korup")
                    } else {
                        valid++
                    }
                }
            }
        }

        // 5. Asset index & asset objects
        var allAssetsComplete = false
        val assetIndexObj = meta.optJSONObject("assetIndex")
        if (assetIndexObj != null) {
            val idxId = assetIndexObj.optString("id", "legacy")
            val idxFile = resolveInside(assetsIndexesDir, "$idxId.json")
            checked++
            val idxChk = verifyFile(idxFile, assetIndexObj.optString("sha1", ""), assetIndexObj.optLong("size", 0L))
            if (!idxChk.ok) {
                if (!idxFile.exists()) missing++
                addIssue("asset-index", "assets/indexes/$idxId.json", idxChk.reason ?: "Korup")
            } else {
                val idxJson = runCatching { JSONObject(idxFile.readText(Charsets.UTF_8)) }.getOrNull()
                if (idxJson == null) {
                    addIssue("asset-index", "assets/indexes/$idxId.json", "Format JSON tidak valid")
                } else {
                    valid++
                    val objectsObj = idxJson.optJSONObject("objects") ?: JSONObject()
                    val seenHashes = mutableSetOf<String>()
                    var missingAssets = 0
                    val keys = objectsObj.keys()
                    while (keys.hasNext()) {
                        val key = keys.next()
                        val obj = objectsObj.optJSONObject(key) ?: continue
                        val hash = obj.optString("hash", "").lowercase(Locale.US)
                        if (!SHA1_RE.matches(hash)) continue
                        if (!seenHashes.add(hash)) continue
                        val f = resolveInside(assetsObjectsDir, hash.substring(0, 2), hash)
                        checked++
                        val chk = verifyFile(f, hash, obj.optLong("size", 0L))
                        if (!chk.ok) {
                            missingAssets++
                            if (!f.exists()) missing++
                            if (corrupted.length() < 200) {
                                addIssue("asset", "assets/objects/${hash.substring(0, 2)}/$hash ($key)", chk.reason ?: "Korup")
                            }
                        } else {
                            valid++
                        }
                    }
                    allAssetsComplete = missingAssets == 0
                }
            }
        } else {
            allAssetsComplete = true
        }

        val status = when {
            corrupted.length() > 0 -> "corrupted"
            scope == "core" || !allAssetsComplete -> "partial"
            else -> "installed"
        }
        val readyToLaunch = status == "installed" && corrupted.length() == 0

        if (rec != null) {
            rec.put("integrityStatus", status)
            rec.put("readyToLaunch", readyToLaunch)
            rec.put("corruptedFiles", corrupted)
            rec.put("lastVerifiedAt", System.currentTimeMillis())
            JavaCoreEngine.atomicWrite(installManifestFile, rec.toString(2))
        }

        return JSONObject()
            .put("ok", readyToLaunch)
            .put("versionId", safeId)
            .put("status", status)
            .put("readyToLaunch", readyToLaunch)
            .put("checkedFiles", checked)
            .put("validFiles", valid)
            .put("missingFiles", missing)
            .put("corruptedFiles", corrupted)
    }

    fun extractNativesOnly(versionId: String, abi: String = JavaCoreEngine.targetAbi()): JSONObject {
        val safeId = assertSafeVersionId(versionId)
        val versionDir = resolveInside(versionsDir, safeId)
        val nativesDir = resolveInside(versionDir, "natives", abi)
        val meta = loadAndMergeVersionJson(safeId)
        val extracted = mutableSetOf<String>()
        val errors = JSONArray()

        val libsArr = meta.optJSONArray("libraries") ?: JSONArray()
        for (i in 0 until libsArr.length()) {
            val lib = libsArr.optJSONObject(i) ?: continue
            if (!isLibraryAllowed(lib.optJSONArray("rules"), abi)) continue
            val nativeKey = lib.optJSONObject("natives")?.optString("linux", "").orEmpty()
            val nativeArt = if (nativeKey.isNotEmpty()) {
                lib.optJSONObject("downloads")?.optJSONObject("classifiers")?.optJSONObject(nativeKey)
            } else null
            if (nativeArt != null) {
                val libName = lib.optString("name", "")
                val rel = nativeArt.optString("path", "").ifBlank { mavenNameToPath("$libName:$nativeKey").orEmpty() }
                if (rel.isNotBlank()) {
                    val jarFile = resolveInside(librariesDir, rel)
                    if (jarFile.exists()) {
                        runCatching { extracted.addAll(extractNativesFromJar(jarFile, nativesDir)) }
                            .onFailure { errors.put("${jarFile.name}: ${it.message}") }
                    }
                }
            }
        }
        return JSONObject()
            .put("ok", errors.length() == 0)
            .put("versionId", safeId)
            .put("nativesDir", nativesDir.absolutePath)
            .put("extracted", JSONArray(extracted.toList()))
            .put("errors", errors)
    }
}
