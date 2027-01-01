package com.nexora.launcher.javaengine

import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.util.LruCache
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.io.FileOutputStream
import java.net.HttpURLConnection
import java.net.URL
import java.net.URLEncoder
import java.util.Locale

object ModrinthBrowseClient {
    private const val API_BASE = "https://api.modrinth.com/v2"
    private const val USER_AGENT = "XoraLauncher/1.0 (android; https://modrinth.com)"
    private const val CONNECT_TIMEOUT_MS = 12_000
    private const val READ_TIMEOUT_MS = 18_000
    private const val MAX_ICON_BYTES = 1_500_000
    private const val MAX_REDIRECTS = 5

    private val iconCache = object : LruCache<String, Bitmap>(64) {}

    data class ModrinthProject(
        val projectId: String,
        val slug: String,
        val title: String,
        val author: String,
        val description: String,
        val downloads: Long,
        val iconUrl: String,
        val categories: List<String>,
        val versions: List<String>,
        val dateModified: String,
        val projectType: String
    )

    data class ModrinthSearchResult(
        val hits: List<ModrinthProject>,
        val totalHits: Int,
        val offset: Int,
        val limit: Int
    )

    data class ModrinthVersion(
        val id: String,
        val name: String,
        val versionNumber: String,
        val versionType: String,
        val gameVersions: List<String>,
        val loaders: List<String>,
        val datePublished: String,
        val fileName: String,
        val downloadUrl: String,
        val sizeBytes: Long,
        val sha1: String = "",
        val sha512: String = "",
        val changelog: String = ""
    )

    data class ModrinthProjectDetail(
        val id: String,
        val slug: String,
        val projectType: String,
        val title: String,
        val description: String,
        val body: String,
        val categories: List<String>,
        val loaders: List<String>,
        val gameVersions: List<String>,
        val downloads: Long,
        val followers: Long,
        val updated: String,
        val published: String,
        val license: String,
        val iconUrl: String,
        val sourceUrl: String,
        val issuesUrl: String,
        val wikiUrl: String,
        val clientSide: String,
        val serverSide: String,
        val projectUrl: String,
        val gallery: JSONArray
    )

    fun searchProjects(
        projectType: String,
        query: String = "",
        gameVersion: String = "",
        loader: String = "",
        category: String = "",
        sortBy: String = "downloads",
        offset: Int = 0,
        limit: Int = 12
    ): ModrinthSearchResult {
        val facets = JSONArray()
        facets.put(JSONArray().put("project_type:$projectType"))
        if (gameVersion.isNotBlank() && !gameVersion.equals("Semua", ignoreCase = true)) {
            facets.put(JSONArray().put("versions:$gameVersion"))
        }
        if (loader.isNotBlank() && !loader.equals("Semua", ignoreCase = true)) {
            val normalizedLoader = loader.lowercase(Locale.US)
            val mappedLoader = if (projectType == "shader" && normalizedLoader == "oculus") "iris" else normalizedLoader
            facets.put(JSONArray().put("categories:$mappedLoader"))
        }
        if (category.isNotBlank() && !category.equals("Semua", ignoreCase = true)) {
            facets.put(JSONArray().put("categories:${category.lowercase(Locale.US)}"))
        }

        val index = when (sortBy) {
            "relevance", "downloads", "follows", "newest", "updated" -> sortBy
            else -> "downloads"
        }

        val url = buildString {
            append(API_BASE).append("/search")
            append("?query=").append(enc(query.trim()))
            append("&facets=").append(enc(facets.toString()))
            append("&index=").append(enc(index))
            append("&offset=").append(offset.coerceAtLeast(0))
            append("&limit=").append(limit.coerceIn(1, 30))
        }

        val body = httpGetText(url, requireModrinthHost = true)
        val root = JSONObject(body)
        val arr = root.optJSONArray("hits") ?: JSONArray()
        val list = ArrayList<ModrinthProject>(arr.length())
        for (i in 0 until arr.length()) {
            val o = arr.optJSONObject(i) ?: continue
            val hitType = o.optString("project_type", projectType).lowercase(Locale.US)
            if (hitType.isNotBlank() && hitType != projectType.lowercase(Locale.US)) {
                continue
            }
            val cats = jsonStringList(o.optJSONArray("categories"))
            val vers = jsonStringList(o.optJSONArray("versions"))
            list.add(
                ModrinthProject(
                    projectId = o.optString("project_id").ifBlank { o.optString("slug") },
                    slug = o.optString("slug"),
                    title = o.optString("title").ifBlank { o.optString("slug", "Tanpa judul") },
                    author = o.optString("author", "Komunitas"),
                    description = o.optString("description", "").trim(),
                    downloads = o.optLong("downloads", 0L),
                    iconUrl = o.optString("icon_url", "").trim(),
                    categories = cats,
                    versions = vers,
                    dateModified = o.optString("date_modified", ""),
                    projectType = hitType.ifBlank { projectType }
                )
            )
        }
        return ModrinthSearchResult(
            hits = list,
            totalHits = root.optInt("total_hits", list.size),
            offset = root.optInt("offset", offset),
            limit = root.optInt("limit", limit)
        )
    }

    fun searchShaders(
        query: String = "",
        gameVersion: String = "",
        loader: String = "",
        category: String = "",
        sortBy: String = "downloads",
        offset: Int = 0,
        limit: Int = 12
    ): ModrinthSearchResult = searchProjects(
        projectType = "shader",
        query = query,
        gameVersion = gameVersion,
        loader = loader,
        category = category,
        sortBy = sortBy,
        offset = offset,
        limit = limit
    )

    fun getProjectDetail(projectId: String, expectedType: String? = null): ModrinthProjectDetail {
        val safeId = projectId.trim()
        require(safeId.isNotEmpty() && safeId.matches(Regex("^[a-zA-Z0-9._-]+$"))) {
            "ID proyek Modrinth tidak valid"
        }
        val body = httpGetText("$API_BASE/project/$safeId", requireModrinthHost = true)
        val p = JSONObject(body)
        val actualType = p.optString("project_type", "mod").lowercase(Locale.US)
        if (!expectedType.isNullOrBlank() && actualType != expectedType.lowercase(Locale.US)) {
            error("Proyek '$safeId' bukan $expectedType (project_type=$actualType)")
        }
        val slug = p.optString("slug", safeId)
        val licenseObj = p.optJSONObject("license")
        val license = licenseObj?.optString("name")?.ifBlank { licenseObj.optString("id") }.orEmpty()
        val rawGallery = p.optJSONArray("gallery") ?: JSONArray()
        val galleryOut = JSONArray()
        for (i in 0 until rawGallery.length().coerceAtMost(10)) {
            val g = rawGallery.optJSONObject(i) ?: continue
            val imgUrl = g.optString("url").ifBlank { g.optString("raw_url") }.trim()
            if (!imgUrl.startsWith("https://")) continue
            galleryOut.put(
                JSONObject()
                    .put("url", imgUrl)
                    .put("title", g.optString("title", ""))
                    .put("description", g.optString("description", ""))
                    .put("featured", g.optBoolean("featured", false))
            )
        }
        return ModrinthProjectDetail(
            id = p.optString("id", safeId),
            slug = slug,
            projectType = actualType,
            title = p.optString("title", slug),
            description = p.optString("description", ""),
            body = p.optString("body", "").take(24_000),
            categories = jsonStringList(p.optJSONArray("categories")),
            loaders = jsonStringList(p.optJSONArray("loaders")),
            gameVersions = jsonStringList(p.optJSONArray("game_versions")),
            downloads = p.optLong("downloads", 0L),
            followers = p.optLong("followers", 0L),
            updated = p.optString("updated", ""),
            published = p.optString("published", ""),
            license = license,
            iconUrl = p.optString("icon_url", ""),
            sourceUrl = p.optString("source_url", ""),
            issuesUrl = p.optString("issues_url", ""),
            wikiUrl = p.optString("wiki_url", ""),
            clientSide = p.optString("client_side", ""),
            serverSide = p.optString("server_side", ""),
            projectUrl = "https://modrinth.com/$actualType/$slug",
            gallery = galleryOut
        )
    }

    fun getProjectVersions(
        projectId: String,
        gameVersion: String = "",
        loader: String = ""
    ): List<ModrinthVersion> {
        val safeId = projectId.trim()
        require(safeId.isNotEmpty() && safeId.matches(Regex("^[a-zA-Z0-9._-]+$"))) {
            "ID proyek Modrinth tidak valid"
        }
        val params = ArrayList<String>()
        if (gameVersion.isNotBlank() && !gameVersion.equals("Semua", ignoreCase = true)) {
            params.add("game_versions=${enc(JSONArray().put(gameVersion).toString())}")
        }
        if (loader.isNotBlank() && !loader.equals("Semua", ignoreCase = true)) {
            val mappedLoader = if (loader.equals("oculus", ignoreCase = true)) "iris" else loader.lowercase(Locale.US)
            params.add("loaders=${enc(JSONArray().put(mappedLoader).toString())}")
        }
        val qs = if (params.isEmpty()) "" else "?${params.joinToString("&")}"
        val body = httpGetText("$API_BASE/project/$safeId/version$qs", requireModrinthHost = true)
        val arr = JSONArray(body)
        val out = ArrayList<ModrinthVersion>(arr.length())
        for (i in 0 until arr.length()) {
            val o = arr.optJSONObject(i) ?: continue
            val files = o.optJSONArray("files") ?: continue
            var chosen: JSONObject? = null
            for (j in 0 until files.length()) {
                val f = files.optJSONObject(j) ?: continue
                if (f.optBoolean("primary", false)) {
                    chosen = f
                    break
                }
                if (chosen == null) chosen = f
            }
            if (chosen == null) continue
            val dlUrl = chosen.optString("url", "").trim()
            val fname = sanitizeFileName(chosen.optString("filename", ""))
            if (dlUrl.isEmpty() || fname.isEmpty()) continue
            val hashes = chosen.optJSONObject("hashes")
            out.add(
                ModrinthVersion(
                    id = o.optString("id"),
                    name = o.optString("name").ifBlank { o.optString("version_number", fname) },
                    versionNumber = o.optString("version_number", ""),
                    versionType = o.optString("version_type", "release"),
                    gameVersions = jsonStringList(o.optJSONArray("game_versions")),
                    loaders = jsonStringList(o.optJSONArray("loaders")),
                    datePublished = o.optString("date_published", ""),
                    fileName = fname,
                    downloadUrl = dlUrl,
                    sizeBytes = chosen.optLong("size", 0L),
                    sha1 = hashes?.optString("sha1", "").orEmpty(),
                    sha512 = hashes?.optString("sha512", "").orEmpty(),
                    changelog = o.optString("changelog", "").take(8000)
                )
            )
        }
        return out
    }

    fun getShaderVersions(
        projectId: String,
        gameVersion: String = "",
        loader: String = ""
    ): List<ModrinthVersion> {
        getProjectDetail(projectId, expectedType = "shader")
        return getProjectVersions(projectId, gameVersion, loader)
    }

    fun downloadProjectFile(
        downloadUrl: String,
        targetDir: File,
        rawFileName: String,
        expectedSha1: String = "",
        expectedSha512: String = "",
        expectedSizeBytes: Long = 0L,
        onProgress: (percent: Int) -> Unit = {}
    ): File {
        if (!targetDir.exists()) targetDir.mkdirs()
        val safeName = sanitizeFileName(rawFileName)
        require(safeName.isNotEmpty()) { "Nama file tidak valid" }
        val finalFile = File(targetDir, safeName)
        val tempFile = File(targetDir, "$safeName.part")

        var currentUrl = downloadUrl.trim()
        var redirects = 0
        while (redirects <= MAX_REDIRECTS) {
            val parsed = URL(currentUrl)
            require(parsed.protocol.equals("https", ignoreCase = true)) {
                "URL unduhan harus HTTPS"
            }
            require(isAllowedDownloadHost(parsed.host)) {
                "Host unduhan tidak diizinkan: ${parsed.host}"
            }
            val resumeOffset = if (tempFile.exists() && tempFile.length() > 0L) tempFile.length() else 0L
            val conn = (parsed.openConnection() as HttpURLConnection).apply {
                connectTimeout = CONNECT_TIMEOUT_MS
                readTimeout = 45_000
                instanceFollowRedirects = false
                requestMethod = "GET"
                setRequestProperty("User-Agent", USER_AGENT)
                if (resumeOffset > 0L) {
                    setRequestProperty("Range", "bytes=$resumeOffset-")
                }
            }
            try {
                val code = conn.responseCode
                if (code in 300..399) {
                    val loc = conn.getHeaderField("Location").orEmpty()
                    require(loc.isNotBlank()) { "Redirect kosong dari server" }
                    currentUrl = URL(parsed, loc).toString()
                    redirects++
                    continue
                }
                var append = false
                var total = conn.contentLengthLong
                if (code == HttpURLConnection.HTTP_PARTIAL && resumeOffset > 0L) {
                    val cr = conn.getHeaderField("Content-Range").orEmpty()
                    val m = Regex("^bytes\\s+(\\d+)-(\\d+)/(\\d+|\\*)$", RegexOption.IGNORE_CASE).find(cr.trim())
                    if (m != null && m.groupValues[1].toLongOrNull() == resumeOffset) {
                        append = true
                        total = m.groupValues[3].toLongOrNull() ?: (resumeOffset + conn.contentLengthLong)
                    } else {
                        tempFile.delete()
                        error("Offset HTTP 206 tidak cocok; unduhan diulang dari awal.")
                    }
                } else if (code == HttpURLConnection.HTTP_OK) {
                    append = false
                } else {
                    error("HTTP $code saat mengunduh file")
                }

                var downloaded = if (append) resumeOffset else 0L
                var lastPct = -1
                conn.inputStream.use { input ->
                    FileOutputStream(tempFile, append).use { output ->
                        val buf = ByteArray(16 * 1024)
                        while (true) {
                            val read = input.read(buf)
                            if (read <= 0) break
                            output.write(buf, 0, read)
                            downloaded += read
                            if (total > 0) {
                                val pct = ((downloaded * 100L) / total).toInt().coerceIn(0, 99)
                                if (pct != lastPct) {
                                    lastPct = pct
                                    onProgress(pct)
                                }
                            }
                        }
                        output.flush()
                    }
                }
                if (expectedSizeBytes > 0L && tempFile.length() != expectedSizeBytes) {
                    tempFile.delete()
                    error("Ukuran file tidak sesuai (${tempFile.length()} vs $expectedSizeBytes byte)")
                }
                if (expectedSha512.isNotBlank()) {
                    val actual512 = fileDigestHex(tempFile, "SHA-512")
                    if (!actual512.equals(expectedSha512.trim(), ignoreCase = true)) {
                        tempFile.delete()
                        error("Verifikasi SHA-512 gagal; file ditolak.")
                    }
                } else if (expectedSha1.isNotBlank()) {
                    val actual1 = fileDigestHex(tempFile, "SHA-1")
                    if (!actual1.equals(expectedSha1.trim(), ignoreCase = true)) {
                        tempFile.delete()
                        error("Verifikasi SHA-1 gagal; file ditolak.")
                    }
                }
                if (finalFile.exists()) finalFile.delete()
                check(tempFile.renameTo(finalFile)) { "Gagal menyimpan file ke ${finalFile.name}" }
                onProgress(100)
                return finalFile
            } catch (t: Throwable) {
                if (tempFile.exists() && t.message?.contains("Verifikasi") == true) tempFile.delete()
                throw t
            } finally {
                conn.disconnect()
            }
        }
        error("Terlalu banyak redirect saat mengunduh")
    }

    private fun fileDigestHex(file: File, algorithm: String): String {
        val md = java.security.MessageDigest.getInstance(algorithm)
        file.inputStream().use { input ->
            val buf = ByteArray(16 * 1024)
            while (true) {
                val r = input.read(buf)
                if (r <= 0) break
                md.update(buf, 0, r)
            }
        }
        return md.digest().joinToString("") { "%02x".format(it) }
    }

    fun loadIconBitmap(iconUrl: String): Bitmap? {
        val clean = iconUrl.trim()
        if (clean.isEmpty()) return null
        iconCache.get(clean)?.let { return it }
        return runCatching {
            val parsed = URL(clean)
            if (!parsed.protocol.equals("https", ignoreCase = true)) return null
            val conn = (parsed.openConnection() as HttpURLConnection).apply {
                connectTimeout = 7_000
                readTimeout = 8_000
                instanceFollowRedirects = true
                setRequestProperty("User-Agent", USER_AGENT)
            }
            try {
                if (conn.responseCode !in 200..299) return null
                val bytes = conn.inputStream.use { input ->
                    val out = java.io.ByteArrayOutputStream()
                    val buf = ByteArray(8192)
                    var total = 0
                    while (true) {
                        val r = input.read(buf)
                        if (r <= 0) break
                        total += r
                        if (total > MAX_ICON_BYTES) return null
                        out.write(buf, 0, r)
                    }
                    out.toByteArray()
                }
                val bmp = BitmapFactory.decodeByteArray(bytes, 0, bytes.size) ?: return null
                iconCache.put(clean, bmp)
                bmp
            } finally {
                conn.disconnect()
            }
        }.getOrNull()
    }

    fun formatDownloadsCompact(value: Long): String {
        return when {
            value >= 1_000_000_000L -> String.format(Locale.US, "%.1fB", value / 1_000_000_000.0)
            value >= 1_000_000L -> String.format(Locale.US, "%.1fM", value / 1_000_000.0)
            value >= 1_000L -> String.format(Locale.US, "%.1fK", value / 1_000.0)
            else -> value.toString()
        }
    }

    fun formatDateShortId(iso: String): String {
        if (iso.length < 10) return ""
        val year = iso.substring(0, 4)
        val month = iso.substring(5, 7)
        val day = iso.substring(8, 10).trimStart('0').ifEmpty { "0" }
        val monthLabel = when (month) {
            "01" -> "Jan"
            "02" -> "Feb"
            "03" -> "Mar"
            "04" -> "Apr"
            "05" -> "Mei"
            "06" -> "Jun"
            "07" -> "Jul"
            "08" -> "Agu"
            "09" -> "Sep"
            "10" -> "Okt"
            "11" -> "Nov"
            "12" -> "Des"
            else -> month
        }
        return "$day $monthLabel $year"
    }

    fun formatProjectCountId(count: Int): String {
        return String.format(Locale("id", "ID"), "%,d", count).replace(',', '.')
    }

    fun sanitizeFileName(raw: String): String {
        val base = raw.substringAfterLast('/').substringAfterLast('\\').trim()
        return base.replace(Regex("[^a-zA-Z0-9._()+\\- ]"), "_")
            .replace("..", "_")
            .trim()
    }

    private fun isAllowedDownloadHost(host: String?): Boolean {
        val h = host?.lowercase(Locale.US).orEmpty()
        return h == "cdn.modrinth.com" || h == "api.modrinth.com" || h.endsWith(".modrinth.com")
    }

    private fun httpGetText(rawUrl: String, requireModrinthHost: Boolean): String {
        val parsed = URL(rawUrl)
        require(parsed.protocol.equals("https", ignoreCase = true)) { "Endpoint harus HTTPS" }
        if (requireModrinthHost) {
            val h = parsed.host.lowercase(Locale.US)
            require(h == "api.modrinth.com") { "Host API tidak diizinkan: $h" }
        }
        val conn = (parsed.openConnection() as HttpURLConnection).apply {
            connectTimeout = CONNECT_TIMEOUT_MS
            readTimeout = READ_TIMEOUT_MS
            requestMethod = "GET"
            setRequestProperty("User-Agent", USER_AGENT)
            setRequestProperty("Accept", "application/json")
        }
        try {
            val code = conn.responseCode
            val stream = if (code in 200..299) conn.inputStream else conn.errorStream
            val body = stream?.bufferedReader(Charsets.UTF_8)?.use { it.readText() }.orEmpty()
            require(code in 200..299) {
                "Modrinth API error ($code)${if (body.isNotBlank()) ": ${body.take(120)}" else ""}"
            }
            return body
        } finally {
            conn.disconnect()
        }
    }

    private fun jsonStringList(arr: JSONArray?): List<String> {
        if (arr == null) return emptyList()
        val out = ArrayList<String>(arr.length())
        for (i in 0 until arr.length()) {
            val s = arr.optString(i).trim()
            if (s.isNotEmpty()) out.add(s)
        }
        return out
    }

    private fun enc(value: String): String = URLEncoder.encode(value, "UTF-8")
}
