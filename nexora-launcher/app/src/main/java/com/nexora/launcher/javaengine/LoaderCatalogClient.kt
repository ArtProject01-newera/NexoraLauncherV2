package com.nexora.launcher.javaengine

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.net.HttpURLConnection
import java.net.URL
import java.net.URLEncoder
import java.security.MessageDigest
import java.util.Locale
import java.util.concurrent.ConcurrentHashMap
import java.util.zip.ZipFile

data class LoaderVersionEntry(
    val version: String,
    val stable: Boolean,
    val installerUrl: String?,
    val metadataUrl: String,
    val sourceHost: String,
    val releaseDate: String? = null
)

data class LoaderVersionsPayload(
    val loader: String,
    val mcVersion: String,
    val source: String,
    val versions: List<LoaderVersionEntry>,
    val note: String? = null
)

data class LoaderAvailabilityItem(
    val loader: String,
    val status: String, // "official", "available", "unavailable", "error"
    val count: Int,
    val latestVersion: String?,
    val sourceUrl: String,
    val note: String? = null
)

data class FabricApiInfo(
    val available: Boolean,
    val versionId: String? = null,
    val versionNumber: String? = null,
    val fileName: String? = null,
    val downloadUrl: String? = null,
    val sha1: String? = null,
    val sizeBytes: Long = 0L,
    val projectUrl: String = "https://modrinth.com/mod/fabric-api"
)

data class JavaReqInfo(
    val major: Int,
    val reason: String
)

/**
 * Pure Kotlin/Java Official Modloader Catalog Client.
 * Queries official HTTPS endpoints directly (mirrors server-mods.ts):
 * - Vanilla: piston-meta.mojang.com
 * - OptiFine: optifine.net/downloads
 * - Fabric: meta.fabricmc.net + Fabric API via api.modrinth.com
 * - Forge: files.minecraftforge.net/net/minecraftforge/forge/promotions_slim.json
 * - NeoForge: maven.neoforged.net
 * - Quilt: meta.quiltmc.org
 */
object LoaderCatalogClient {

    private const val USER_AGENT = "NexoraLauncher/2.0 (Android; +https://github.com)"
    private const val TIMEOUT_MS = 10_000
    private const val CACHE_TTL_MS = 5 * 60_000L

    private val ALLOWED_HOSTS = setOf(
        "piston-meta.mojang.com",
        "piston-data.mojang.com",
        "launchermeta.mojang.com",
        "launcher.mojang.com",
        "libraries.minecraft.net",
        "optifine.net",
        "meta.fabricmc.net",
        "maven.fabricmc.net",
        "meta.quiltmc.org",
        "maven.quiltmc.org",
        "files.minecraftforge.net",
        "maven.minecraftforge.net",
        "maven.neoforged.net",
        "api.modrinth.com",
        "cdn.modrinth.com"
    )

    private data class CacheEntry<T>(val value: T, val expiresAt: Long)

    private val versionsCache = ConcurrentHashMap<String, CacheEntry<LoaderVersionsPayload>>()
    private val fabricApiCache = ConcurrentHashMap<String, CacheEntry<FabricApiInfo>>()

    val ALL_LOADERS = listOf("vanilla", "optifine", "fabric", "forge", "neoforge", "quilt")

    fun sourceUrlFor(loader: String): String = when (loader.lowercase()) {
        "vanilla" -> "https://piston-meta.mojang.com"
        "optifine" -> "https://optifine.net/downloads"
        "fabric" -> "https://meta.fabricmc.net"
        "forge" -> "https://files.minecraftforge.net"
        "neoforge" -> "https://maven.neoforged.net"
        "quilt" -> "https://meta.quiltmc.org"
        else -> "https://piston-meta.mojang.com"
    }

    fun displayNameFor(loader: String): String = when (loader.lowercase()) {
        "optifine" -> "OptiFine"
        "fabric" -> "Fabric"
        "forge" -> "Forge"
        "neoforge" -> "NeoForge"
        "quilt" -> "Quilt"
        else -> "Vanilla"
    }

    fun inferJavaReqForMc(version: String, minecraftRoot: File? = null): JavaReqInfo {
        if (minecraftRoot != null && version.matches(Regex("^[a-zA-Z0-9._+-]+$"))) {
            val candidates = listOf(
                File(minecraftRoot, "versions/$version/$version.json"),
                File(minecraftRoot, "files/versions/$version/$version.json")
            )
            for (file in candidates) {
                if (!file.exists()) continue
                val maj = runCatching {
                    JSONObject(file.readText()).optJSONObject("javaVersion")?.optInt("majorVersion", 0) ?: 0
                }.getOrDefault(0)
                if (maj >= 8) {
                    return JavaReqInfo(maj, "Metadata resmi Mojang $version mensyaratkan Java $maj.")
                }
            }
        }
        val clean = version.trim()
        val match = Regex("^1\\.(\\d+)(?:\\.(\\d+))?").find(clean)
        if (match != null) {
            val minor = match.groupValues[1].toIntOrNull() ?: 21
            val patch = match.groupValues[2].toIntOrNull() ?: 0
            return when {
                minor <= 16 -> JavaReqInfo(8, "Minecraft $clean membutuhkan Java 8 (legacy).")
                minor == 17 -> JavaReqInfo(17, "Minecraft 1.17 berjalan optimal dengan Java 17.")
                minor < 20 || (minor == 20 && patch <= 4) -> JavaReqInfo(17, "Minecraft $clean membutuhkan Java 17 LTS.")
                else -> JavaReqInfo(21, "Minecraft $clean membutuhkan Java 21 LTS.")
            }
        }
        return JavaReqInfo(21, "Menggunakan Java 21 LTS sebagai default untuk versi modern.")
    }

    suspend fun fetchAllLoadersAvailability(mcVersion: String): List<LoaderAvailabilityItem> =
        coroutineScope {
            ALL_LOADERS.map { loader ->
                async(Dispatchers.IO) {
                    if (loader == "vanilla") {
                        LoaderAvailabilityItem(
                            loader = "vanilla",
                            status = "official",
                            count = 1,
                            latestVersion = mcVersion,
                            sourceUrl = sourceUrlFor("vanilla"),
                            note = "Metadata resmi Mojang"
                        )
                    } else {
                        runCatching {
                            val payload = fetchOfficialLoaderVersions(loader, mcVersion)
                            LoaderAvailabilityItem(
                                loader = loader,
                                status = if (payload.versions.isNotEmpty()) "available" else "unavailable",
                                count = payload.versions.size,
                                latestVersion = payload.versions.firstOrNull()?.version,
                                sourceUrl = sourceUrlFor(loader),
                                note = payload.note
                            )
                        }.getOrElse { err ->
                            LoaderAvailabilityItem(
                                loader = loader,
                                status = "error",
                                count = 0,
                                latestVersion = null,
                                sourceUrl = sourceUrlFor(loader),
                                note = err.message ?: "Tidak dapat dijangkau"
                            )
                        }
                    }
                }
            }.awaitAll()
        }

    suspend fun fetchOfficialLoaderVersions(loader: String, mcVersion: String): LoaderVersionsPayload =
        withContext(Dispatchers.IO) {
            val cleanLoader = loader.lowercase().trim()
            val cleanMc = mcVersion.trim()
            if (cleanLoader == "vanilla") {
                return@withContext LoaderVersionsPayload(
                    loader = "vanilla",
                    mcVersion = cleanMc,
                    source = "https://piston-meta.mojang.com/mc/game/version_manifest_v2.json",
                    versions = listOf(
                        LoaderVersionEntry(
                            version = cleanMc,
                            stable = true,
                            installerUrl = null,
                            metadataUrl = "https://piston-meta.mojang.com/mc/game/version_manifest_v2.json",
                            sourceHost = "piston-meta.mojang.com"
                        )
                    )
                )
            }

            val cacheKey = "$cleanLoader:$cleanMc"
            val now = System.currentTimeMillis()
            versionsCache[cacheKey]?.let { entry ->
                if (entry.expiresAt > now) return@withContext entry.value
            }

            val payload = when (cleanLoader) {
                "optifine" -> fetchOptiFineVersions(cleanMc)
                "fabric" -> fetchFabricVersions(cleanMc)
                "quilt" -> fetchQuiltVersions(cleanMc)
                "neoforge" -> fetchNeoForgeVersions(cleanMc)
                "forge" -> fetchForgeVersions(cleanMc)
                else -> throw IllegalArgumentException("Modloader tidak dikenal: $loader")
            }
            versionsCache[cacheKey] = CacheEntry(payload, now + CACHE_TTL_MS)
            payload
        }

    private fun fetchFabricVersions(mcVersion: String): LoaderVersionsPayload {
        val encMc = URLEncoder.encode(mcVersion, "UTF-8")
        val url = "https://meta.fabricmc.net/v2/versions/loader/$encMc"
        val body = httpGet(url)
        val arr = JSONArray(body)
        val list = mutableListOf<LoaderVersionEntry>()
        for (i in 0 until arr.length()) {
            val loaderObj = arr.optJSONObject(i)?.optJSONObject("loader") ?: continue
            val ver = loaderObj.optString("version").trim()
            if (ver.isBlank()) continue
            val stable = loaderObj.optBoolean("stable", false)
            val encVer = URLEncoder.encode(ver, "UTF-8")
            val profileUrl = "https://meta.fabricmc.net/v2/versions/loader/$encMc/$encVer/profile/json"
            list.add(
                LoaderVersionEntry(
                    version = ver,
                    stable = stable,
                    installerUrl = profileUrl,
                    metadataUrl = profileUrl,
                    sourceHost = "meta.fabricmc.net"
                )
            )
        }
        return LoaderVersionsPayload(
            loader = "fabric",
            mcVersion = mcVersion,
            source = "https://meta.fabricmc.net",
            versions = list,
            note = if (list.isEmpty()) "Fabric belum tersedia untuk versi Minecraft ini." else null
        )
    }

    private fun fetchQuiltVersions(mcVersion: String): LoaderVersionsPayload {
        val encMc = URLEncoder.encode(mcVersion, "UTF-8")
        val url = "https://meta.quiltmc.org/v3/versions/loader/$encMc"
        val body = httpGet(url)
        val arr = JSONArray(body)
        val list = mutableListOf<LoaderVersionEntry>()
        for (i in 0 until arr.length()) {
            val loaderObj = arr.optJSONObject(i)?.optJSONObject("loader") ?: continue
            val ver = loaderObj.optString("version").trim()
            if (ver.isBlank()) continue
            val encVer = URLEncoder.encode(ver, "UTF-8")
            val profileUrl = "https://meta.quiltmc.org/v3/versions/loader/$encMc/$encVer/profile/json"
            list.add(
                LoaderVersionEntry(
                    version = ver,
                    stable = !ver.contains("beta", ignoreCase = true),
                    installerUrl = profileUrl,
                    metadataUrl = profileUrl,
                    sourceHost = "meta.quiltmc.org"
                )
            )
        }
        return LoaderVersionsPayload(
            loader = "quilt",
            mcVersion = mcVersion,
            source = "https://meta.quiltmc.org",
            versions = list,
            note = if (list.isEmpty()) "Quilt belum tersedia untuk versi Minecraft ini." else null
        )
    }

    private fun fetchNeoForgeVersions(mcVersion: String): LoaderVersionsPayload {
        val isLegacy1201 = mcVersion == "1.20.1"
        val url = if (isLegacy1201) {
            "https://maven.neoforged.net/api/maven/versions/releases/net/neoforged/forge"
        } else {
            "https://maven.neoforged.net/api/maven/versions/releases/net/neoforged/neoforge"
        }
        val body = httpGet(url)
        val arr = JSONObject(body).optJSONArray("versions") ?: JSONArray()
        val all = mutableListOf<String>()
        for (i in 0 until arr.length()) {
            val v = arr.optString(i).trim()
            if (v.isNotBlank()) all.add(v)
        }
        val filtered = if (isLegacy1201) {
            all.filter { it.startsWith("1.20.1-") }.reversed()
        } else {
            val parts = mcVersion.split(".")
            val prefix = if (parts.size >= 2 && parts[0] == "1") {
                "${parts[1]}.${parts.getOrNull(2) ?: "0"}."
            } else {
                ""
            }
            if (prefix.isNotBlank()) all.filter { it.startsWith(prefix) }.reversed() else emptyList()
        }
        val artifact = if (isLegacy1201) "forge" else "neoforge"
        val list = filtered.map { ver ->
            val encVer = URLEncoder.encode(ver, "UTF-8")
            LoaderVersionEntry(
                version = ver,
                stable = !ver.contains("beta", ignoreCase = true) && !ver.contains("alpha", ignoreCase = true),
                installerUrl = "https://maven.neoforged.net/releases/net/neoforged/$artifact/$encVer/$artifact-$encVer-installer.jar",
                metadataUrl = url,
                sourceHost = "maven.neoforged.net"
            )
        }
        val note = when {
            list.isEmpty() -> "NeoForge belum tersedia untuk Minecraft $mcVersion (mendukung 1.20.1 dan 1.20.2+)."
            isLegacy1201 -> "NeoForge 1.20.1 menggunakan artefak resmi net.neoforged:forge."
            else -> null
        }
        return LoaderVersionsPayload(
            loader = "neoforge",
            mcVersion = mcVersion,
            source = "https://maven.neoforged.net",
            versions = list,
            note = note
        )
    }

    private fun fetchForgeVersions(mcVersion: String): LoaderVersionsPayload {
        val promoUrl = "https://files.minecraftforge.net/net/minecraftforge/forge/promotions_slim.json"
        val metadataUrl = "https://maven.minecraftforge.net/net/minecraftforge/forge/maven-metadata.xml"
        val list = mutableListOf<LoaderVersionEntry>()
        val seen = mutableSetOf<String>()

        var recommendedVer: String? = null
        var latestVer: String? = null
        runCatching {
            val promos = JSONObject(httpGet(promoUrl)).optJSONObject("promos") ?: JSONObject()
            recommendedVer = promos.optString("$mcVersion-recommended").trim().takeIf { it.isNotBlank() }?.let { "$mcVersion-$it" }
            latestVer = promos.optString("$mcVersion-latest").trim().takeIf { it.isNotBlank() }?.let { "$mcVersion-$it" }
        }

        // Prioritize promoted entries (recommended first, then latest)
        listOfNotNull(
            recommendedVer?.let { it to true },
            latestVer?.let { it to false }
        ).forEach { (fullVer, isStable) ->
            if (seen.add(fullVer)) {
                val encVer = URLEncoder.encode(fullVer, "UTF-8")
                list.add(
                    LoaderVersionEntry(
                        version = fullVer,
                        stable = isStable,
                        installerUrl = "https://maven.minecraftforge.net/net/minecraftforge/forge/$encVer/forge-$encVer-installer.jar",
                        metadataUrl = promoUrl,
                        sourceHost = "maven.minecraftforge.net"
                    )
                )
            }
        }

        // Append full catalog from maven-metadata.xml (newest first)
        runCatching {
            val xml = httpGet(metadataUrl, accept = "application/xml,text/xml")
            val matchRe = Regex("<version>\\s*([^<\\s]+)\\s*</version>")
            val prefix = "$mcVersion-"
            val extra = mutableListOf<String>()
            for (m in matchRe.findAll(xml)) {
                val v = m.groupValues[1].trim()
                if (v.startsWith(prefix)) extra.add(v)
            }
            for (fullVer in extra.reversed()) {
                if (!seen.add(fullVer)) continue
                val encVer = URLEncoder.encode(fullVer, "UTF-8")
                list.add(
                    LoaderVersionEntry(
                        version = fullVer,
                        stable = fullVer == recommendedVer,
                        installerUrl = "https://maven.minecraftforge.net/net/minecraftforge/forge/$encVer/forge-$encVer-installer.jar",
                        metadataUrl = metadataUrl,
                        sourceHost = "maven.minecraftforge.net"
                    )
                )
            }
        }

        return LoaderVersionsPayload(
            loader = "forge",
            mcVersion = mcVersion,
            source = "https://files.minecraftforge.net",
            versions = list,
            note = if (list.isEmpty()) "Forge belum tersedia untuk versi Minecraft ini." else null
        )
    }

    private fun fetchOptiFineVersions(mcVersion: String): LoaderVersionsPayload {
        val url = "https://optifine.net/downloads"
        val html = httpGet(url, accept = "text/html")
        val headingRe = Regex("<h2[^>]*>\\s*Minecraft\\s+([0-9]+\\.[0-9]+(?:\\.[0-9]+)?)\\s*</h2>", RegexOption.IGNORE_CASE)
        val matches = headingRe.findAll(html).toList()
        val list = mutableListOf<LoaderVersionEntry>()
        val seen = mutableSetOf<String>()
        for (i in matches.indices) {
            val m = matches[i]
            val foundMc = m.groupValues[1].trim()
            if (foundMc != mcVersion) continue
            val start = m.range.last + 1
            val end = if (i + 1 < matches.size) matches[i + 1].range.first else html.length
            val section = html.substring(start, end)
            val linkRe = Regex("(?:adloadx|downloadx)\\?f=(OptiFine_[^\"'&\\s<>]+\\.jar)", RegexOption.IGNORE_CASE)
            for (lm in linkRe.findAll(section)) {
                val jarName = lm.groupValues[1]
                if (!jarName.contains("_${mcVersion}_")) continue
                if (!seen.add(jarName)) continue
                val cleanLabel = jarName
                    .removePrefix("OptiFine_")
                    .replace(Regex("\\.jar$", RegexOption.IGNORE_CASE), "")
                    .replace("${mcVersion}_", "")
                    .replace("_", " ")
                val isPreview = cleanLabel.contains("pre", ignoreCase = true)
                list.add(
                    LoaderVersionEntry(
                        version = cleanLabel,
                        stable = !isPreview,
                        installerUrl = "https://optifine.net/adloadx?f=${URLEncoder.encode(jarName, "UTF-8")}",
                        metadataUrl = url,
                        sourceHost = "optifine.net"
                    )
                )
            }
            break
        }
        return LoaderVersionsPayload(
            loader = "optifine",
            mcVersion = mcVersion,
            source = url,
            versions = list,
            note = if (list.isEmpty()) {
                "OptiFine belum tersedia untuk versi Minecraft ini."
            } else {
                "OptiFine tidak menyediakan API unduhan langsung; installer diunduh dari halaman resmi optifine.net."
            }
        )
    }

    suspend fun fetchFabricApiDependency(mcVersion: String): FabricApiInfo =
        withContext(Dispatchers.IO) {
            val now = System.currentTimeMillis()
            fabricApiCache[mcVersion]?.let { entry ->
                if (entry.expiresAt > now) return@withContext entry.value
            }
            val gv = URLEncoder.encode("[\"$mcVersion\"]", "UTF-8")
            val ld = URLEncoder.encode("[\"fabric\"]", "UTF-8")
            val url = "https://api.modrinth.com/v2/project/P7dR8mSH/version?game_versions=$gv&loaders=$ld"
            val info = runCatching {
                val rows = JSONArray(httpGet(url))
                val latest = if (rows.length() > 0) rows.optJSONObject(0) else null
                val files = latest?.optJSONArray("files")
                var chosen: JSONObject? = null
                if (files != null) {
                    for (i in 0 until files.length()) {
                        val f = files.optJSONObject(i) ?: continue
                        if (f.optBoolean("primary", false)) {
                            chosen = f
                            break
                        }
                        if (chosen == null) chosen = f
                    }
                }
                if (latest != null && chosen != null) {
                    FabricApiInfo(
                        available = true,
                        versionId = latest.optString("id").takeIf { it.isNotBlank() },
                        versionNumber = latest.optString("version_number").takeIf { it.isNotBlank() },
                        fileName = chosen.optString("filename").takeIf { it.isNotBlank() },
                        downloadUrl = chosen.optString("url").takeIf { it.isNotBlank() },
                        sha1 = chosen.optJSONObject("hashes")?.optString("sha1")?.takeIf { it.isNotBlank() },
                        sizeBytes = chosen.optLong("size", 0L)
                    )
                } else {
                    FabricApiInfo(available = false)
                }
            }.getOrElse { FabricApiInfo(available = false) }
            fabricApiCache[mcVersion] = CacheEntry(info, now + CACHE_TTL_MS)
            info
        }

    suspend fun saveLoaderProfileJson(
        loader: String,
        mcVersion: String,
        loaderVersion: String?,
        installerUrl: String?,
        gameDir: File,
        minecraftRoot: File? = null
    ): Boolean = withContext(Dispatchers.IO) {
        if (minecraftRoot != null) {
            return@withContext installLoader(loader, mcVersion, loaderVersion, installerUrl, gameDir, minecraftRoot)
                .optBoolean("ok", false)
        }
        val cleanLoader = loader.lowercase(Locale.US)
        if (cleanLoader == "vanilla") return@withContext true
        runCatching {
            gameDir.mkdirs()
            val outFile = File(gameDir, "nexora-loader.json")
            if ((cleanLoader == "fabric" || cleanLoader == "quilt") && !installerUrl.isNullOrBlank()) {
                val profileJson = httpGet(installerUrl)
                val obj = JSONObject(profileJson)
                obj.put("nexoraLoader", cleanLoader)
                obj.put("nexoraMcVersion", mcVersion)
                obj.put("nexoraLoaderVersion", loaderVersion ?: "")
                obj.put("isStubOnly", false)
                outFile.writeText(obj.toString(2))
            } else {
                val meta = JSONObject()
                    .put("nexoraLoader", cleanLoader)
                    .put("nexoraMcVersion", mcVersion)
                    .put("nexoraLoaderVersion", loaderVersion ?: "")
                    .put("installerUrl", installerUrl ?: JSONObject.NULL)
                    .put("requiresManualInstaller", cleanLoader == "optifine")
                    .put("isStubOnly", true)
                    .put("installedAt", System.currentTimeMillis())
                outFile.writeText(meta.toString(2))
            }
            cleanLoader != "optifine"
        }.getOrDefault(false)
    }

    /**
     * Installs an official modloader profile + downloads & verifies all declared Maven libraries
     * into `.minecraft/libraries/`. Never marks Forge/NeoForge ready when installer processors
     * still require JVM execution.
     */
    suspend fun installLoader(
        loader: String,
        mcVersion: String,
        loaderVersion: String?,
        installerUrl: String?,
        gameDir: File,
        minecraftRoot: File
    ): JSONObject = withContext(Dispatchers.IO) {
        val cleanLoader = loader.lowercase(Locale.US).trim()
        if (cleanLoader == "vanilla") {
            return@withContext JSONObject()
                .put("ok", true)
                .put("status", "installed")
                .put("loader", "vanilla")
                .put("mcVersion", mcVersion)
                .put("readyToLaunch", true)
        }
        if (cleanLoader == "optifine") {
            gameDir.mkdirs()
            val meta = JSONObject()
                .put("nexoraLoader", "optifine")
                .put("nexoraMcVersion", mcVersion)
                .put("nexoraLoaderVersion", loaderVersion ?: "")
                .put("installerUrl", installerUrl ?: "https://optifine.net/downloads")
                .put("requiresManualInstaller", true)
                .put("isStubOnly", true)
                .put("installedAt", System.currentTimeMillis())
            File(gameDir, "nexora-loader.json").writeText(meta.toString(2))
            return@withContext JSONObject()
                .put("ok", false)
                .put("status", "manual_required")
                .put("loader", "optifine")
                .put("mcVersion", mcVersion)
                .put("readyToLaunch", false)
                .put("error", "OptiFine tidak menyediakan API unduhan langsung; unduh installer manual dari optifine.net.")
        }
        if (loaderVersion.isNullOrBlank() || installerUrl.isNullOrBlank()) {
            return@withContext JSONObject()
                .put("ok", false)
                .put("status", "error")
                .put("loader", cleanLoader)
                .put("readyToLaunch", false)
                .put("error", "Versi loader atau URL installer resmi tidak tersedia.")
        }

        val librariesDir = File(minecraftRoot, "libraries").apply { mkdirs() }
        val versionsDir = File(minecraftRoot, "versions").apply { mkdirs() }
        val loadersDir = File(minecraftRoot, "loaders").apply { mkdirs() }
        gameDir.mkdirs()

        return@withContext runCatching {
            var profileObj: JSONObject
            var processorsCount = 0
            var processorsPending = false

            if (cleanLoader == "fabric" || cleanLoader == "quilt") {
                val rawProfile = httpGet(installerUrl)
                profileObj = JSONObject(rawProfile)
            } else {
                // Forge / NeoForge: download official installer JAR & extract version.json + install_profile.json
                val safeVer = loaderVersion.replace(Regex("[^a-zA-Z0-9._+-]"), "_")
                val installerFile = File(loadersDir, "$cleanLoader-$safeVer-installer.jar")
                downloadFileVerified(installerUrl, installerFile, expectedSha1 = null, expectedSize = 0L)
                var extractedVersionJson: String? = null
                var extractedInstallProfile: String? = null
                ZipFile(installerFile).use { zip ->
                    zip.getEntry("version.json")?.let { e ->
                        extractedVersionJson = zip.getInputStream(e).bufferedReader(Charsets.UTF_8).use { it.readText() }
                    }
                    zip.getEntry("install_profile.json")?.let { e ->
                        extractedInstallProfile = zip.getInputStream(e).bufferedReader(Charsets.UTF_8).use { it.readText() }
                    }
                }
                val vJsonStr = extractedVersionJson
                    ?: error("Installer $cleanLoader-$loaderVersion tidak berisi version.json yang valid.")
                profileObj = JSONObject(vJsonStr)
                if (!extractedInstallProfile.isNullOrBlank()) {
                    val ipObj = JSONObject(extractedInstallProfile!!)
                    val procs = ipObj.optJSONArray("processors")
                    processorsCount = procs?.length() ?: 0
                    processorsPending = processorsCount > 0
                    // Merge install_profile libraries so they are downloaded too
                    val ipLibs = ipObj.optJSONArray("libraries")
                    val vLibs = profileObj.optJSONArray("libraries") ?: JSONArray()
                    if (ipLibs != null) {
                        for (i in 0 until ipLibs.length()) {
                            vLibs.put(ipLibs.get(i))
                        }
                        profileObj.put("libraries", vLibs)
                    }
                }
            }

            // Save custom version profile JSON under .minecraft/versions/<id>/<id>.json
            val customId = profileObj.optString("id", "$cleanLoader-$loaderVersion-$mcVersion")
                .replace(Regex("[^a-zA-Z0-9._-]"), "_")
            val customVerDir = File(versionsDir, customId).apply { mkdirs() }
            File(customVerDir, "$customId.json").writeText(profileObj.toString(2))

            // Download & verify declared Maven libraries
            val libsArr = profileObj.optJSONArray("libraries") ?: JSONArray()
            val abi = JavaCoreEngine.targetAbi()
            val defaultBaseUrl = when (cleanLoader) {
                "fabric" -> "https://maven.fabricmc.net/"
                "quilt" -> "https://maven.quiltmc.org/repository/release/"
                "forge" -> "https://maven.minecraftforge.net/"
                "neoforge" -> "https://maven.neoforged.net/releases/"
                else -> "https://libraries.minecraft.net/"
            }
            var totalLibs = 0
            var downloadedLibs = 0
            var skippedLibs = 0
            val missingLibs = JSONArray()
            val seenPaths = mutableSetOf<String>()

            for (i in 0 until libsArr.length()) {
                val lib = libsArr.optJSONObject(i) ?: continue
                val rules = lib.optJSONArray("rules")
                if (rules != null && !MinecraftDownloadEngine.isLibraryAllowed(rules, abi)) continue

                val art = lib.optJSONObject("downloads")?.optJSONObject("artifact")
                val relPath = art?.optString("path", "")?.takeIf { it.isNotBlank() }
                    ?: JavaModLoaderManager.mavenCoordToPath(lib.optString("name", ""))
                    ?: continue
                if (relPath.contains("..") || relPath.contains('\u0000') || !seenPaths.add(relPath)) continue

                val dlUrl = art?.optString("url", "")?.takeIf { it.isNotBlank() }
                    ?: run {
                        val base = lib.optString("url", defaultBaseUrl).let { if (it.endsWith("/")) it else "$it/" }
                        "$base$relPath"
                    }
                val expectedSha1 = art?.optString("sha1", "")?.takeIf { it.isNotBlank() }
                val expectedSize = art?.optLong("size", 0L) ?: 0L
                val dest = File(librariesDir, relPath)
                totalLibs++

                if (dest.exists() && dest.length() > 0L && (expectedSize <= 0L || dest.length() == expectedSize)) {
                    skippedLibs++
                    continue
                }
                val res = runCatching {
                    downloadFileVerified(dlUrl, dest, expectedSha1, expectedSize)
                }
                if (res.isSuccess) {
                    downloadedLibs++
                } else {
                    missingLibs.put("libraries/$relPath (${res.exceptionOrNull()?.message ?: "gagal"})")
                }
            }

            profileObj.put("nexoraLoader", cleanLoader)
            profileObj.put("nexoraMcVersion", mcVersion)
            profileObj.put("nexoraLoaderVersion", loaderVersion)
            profileObj.put("nexoraCustomVersionId", customId)
            profileObj.put("isStubOnly", false)
            profileObj.put("processorsCount", processorsCount)
            profileObj.put("processorsPending", processorsPending)
            profileObj.put("librariesTotal", totalLibs)
            profileObj.put("librariesMissing", missingLibs)
            profileObj.put("installedAt", System.currentTimeMillis())
            File(gameDir, "nexora-loader.json").writeText(profileObj.toString(2))

            val status = when {
                missingLibs.length() > 0 -> "incomplete"
                processorsPending -> "processors_pending"
                else -> "installed"
            }
            val ready = status == "installed"
            JSONObject()
                .put("ok", ready)
                .put("status", status)
                .put("loader", cleanLoader)
                .put("mcVersion", mcVersion)
                .put("loaderVersion", loaderVersion)
                .put("customVersionId", customId)
                .put("librariesTotal", totalLibs)
                .put("librariesDownloaded", downloadedLibs)
                .put("librariesSkipped", skippedLibs)
                .put("missingLibraries", missingLibs)
                .put("processorsCount", processorsCount)
                .put("processorsPending", processorsPending)
                .put("readyToLaunch", ready)
                .put(
                    "note",
                    when (status) {
                        "processors_pending" -> "Profil & library $cleanLoader terpasang, tetapi $processorsCount installer processor masih membutuhkan eksekusi JVM sebelum siap Play."
                        "incomplete" -> "${missingLibs.length()} library $cleanLoader gagal diunduh. Jalankan Repair."
                        else -> "Loader $cleanLoader $loaderVersion terpasang dan terverifikasi penuh."
                    }
                )
        }.getOrElse { err ->
            JSONObject()
                .put("ok", false)
                .put("status", "error")
                .put("loader", cleanLoader)
                .put("mcVersion", mcVersion)
                .put("readyToLaunch", false)
                .put("error", err.message ?: "Gagal memasang loader $cleanLoader.")
        }
    }

    fun verifyLoaderStatus(gameDir: File, minecraftRoot: File, loader: String, loaderVersion: String?): JSONObject {
        val cleanLoader = loader.lowercase(Locale.US)
        if (cleanLoader == "vanilla") {
            return JSONObject().put("installed", true).put("status", "installed").put("loader", "vanilla")
                .put("librariesTotal", 0).put("missingLibraries", JSONArray()).put("processorsPending", false)
        }
        val manifestFile = File(gameDir, "nexora-loader.json")
        if (!manifestFile.exists()) {
            return JSONObject().put("installed", false).put("status", "not_installed").put("loader", cleanLoader)
                .put("loaderVersion", loaderVersion ?: JSONObject.NULL)
                .put("librariesTotal", 0).put("missingLibraries", JSONArray().put("nexora-loader.json"))
                .put("processorsPending", false)
        }
        val parsed = runCatching { JSONObject(manifestFile.readText(Charsets.UTF_8)) }.getOrNull()
            ?: return JSONObject().put("installed", false).put("status", "corrupted").put("loader", cleanLoader)
                .put("missingLibraries", JSONArray().put("nexora-loader.json (JSON rusak)"))
        if (parsed.optBoolean("requiresManualInstaller", false)) {
            return JSONObject().put("installed", false).put("status", "manual_required").put("loader", cleanLoader)
                .put("missingLibraries", JSONArray()).put("processorsPending", false)
        }
        val libsDir = File(minecraftRoot, "libraries")
        val libsArr = parsed.optJSONArray("libraries") ?: JSONArray()
        val abi = JavaCoreEngine.targetAbi()
        var total = 0
        val missing = JSONArray()
        for (i in 0 until libsArr.length()) {
            val lib = libsArr.optJSONObject(i) ?: continue
            val rules = lib.optJSONArray("rules")
            if (rules != null && !MinecraftDownloadEngine.isLibraryAllowed(rules, abi)) continue
            val rel = lib.optJSONObject("downloads")?.optJSONObject("artifact")?.optString("path", "")?.takeIf { it.isNotBlank() }
                ?: JavaModLoaderManager.mavenCoordToPath(lib.optString("name", "")) ?: continue
            if (rel.contains("..") || rel.contains('\u0000')) continue
            total++
            val jar = File(libsDir, rel)
            val expSize = lib.optJSONObject("downloads")?.optJSONObject("artifact")?.optLong("size", 0L) ?: 0L
            if (!jar.exists() || jar.length() <= 0L || (expSize > 0L && jar.length() != expSize)) {
                missing.put("libraries/$rel")
            }
        }
        val procsPending = parsed.optBoolean("processorsPending", false)
        val isStub = parsed.optBoolean("isStubOnly", false) || (total == 0 && parsed.optString("mainClass", "").isBlank())
        val status = when {
            isStub -> "incomplete"
            missing.length() > 0 -> "incomplete"
            procsPending -> "processors_pending"
            else -> "installed"
        }
        return JSONObject()
            .put("installed", status == "installed")
            .put("status", status)
            .put("loader", cleanLoader)
            .put("loaderVersion", parsed.optString("nexoraLoaderVersion", loaderVersion ?: ""))
            .put("librariesTotal", total)
            .put("missingLibraries", missing)
            .put("processorsCount", parsed.optInt("processorsCount", 0))
            .put("processorsPending", procsPending)
    }

    private fun downloadFileVerified(
        dlUrl: String,
        dest: File,
        expectedSha1: String?,
        expectedSize: Long
    ) {
        assertOfficialHttps(dlUrl)
        dest.parentFile?.mkdirs()
        val tmp = File(dest.parentFile, "${dest.name}.part")
        var currentUrl = dlUrl
        var finalConn: HttpURLConnection? = null
        for (hop in 0..5) {
            assertOfficialHttps(currentUrl)
            val conn = (URL(currentUrl).openConnection() as HttpURLConnection).apply {
                requestMethod = "GET"
                connectTimeout = TIMEOUT_MS
                readTimeout = 30_000
                setRequestProperty("User-Agent", USER_AGENT)
                instanceFollowRedirects = false
            }
            val code = conn.responseCode
            if (code in 300..399) {
                val loc = conn.getHeaderField("Location")
                conn.disconnect()
                if (loc.isNullOrBlank()) error("Redirect kosong")
                currentUrl = URL(URL(currentUrl), loc).toString()
                continue
            }
            finalConn = conn
            break
        }
        val conn = finalConn ?: error("Terlalu banyak redirect")
        try {
            val code = conn.responseCode
            if (code !in 200..299) error("HTTP $code")
            val digest = MessageDigest.getInstance("SHA-1")
            var written = 0L
            conn.inputStream.use { input ->
                tmp.outputStream().use { output ->
                    val buf = ByteArray(16 * 1024)
                    while (true) {
                        val read = input.read(buf)
                        if (read <= 0) break
                        output.write(buf, 0, read)
                        digest.update(buf, 0, read)
                        written += read
                    }
                }
            }
            if (expectedSize > 0L && written != expectedSize) {
                tmp.delete()
                error("Ukuran tidak cocok ($written/$expectedSize)")
            }
            if (!expectedSha1.isNullOrBlank()) {
                val actual = digest.digest().joinToString("") { "%02x".format(it) }
                if (!actual.equals(expectedSha1, ignoreCase = true)) {
                    tmp.delete()
                    error("SHA-1 tidak cocok")
                }
            }
            if (dest.exists()) dest.delete()
            if (!tmp.renameTo(dest)) {
                tmp.copyTo(dest, overwrite = true)
                tmp.delete()
            }
        } finally {
            conn.disconnect()
        }
    }

    suspend fun downloadFabricApiJar(info: FabricApiInfo, modsDir: File): Result<File> =
        withContext(Dispatchers.IO) {
            runCatching {
                val dlUrl = info.downloadUrl ?: error("URL unduhan Fabric API kosong")
                val fileName = info.fileName ?: error("Nama file Fabric API kosong")
                require(!fileName.contains("/") && !fileName.contains("\\") && !fileName.contains("..")) {
                    "Nama file tidak aman"
                }
                assertOfficialHttps(dlUrl)
                modsDir.mkdirs()
                val target = File(modsDir, fileName)
                val tmp = File(modsDir, "$fileName.part")
                val conn = (URL(dlUrl).openConnection() as HttpURLConnection).apply {
                    requestMethod = "GET"
                    connectTimeout = TIMEOUT_MS
                    readTimeout = 20_000
                    setRequestProperty("User-Agent", USER_AGENT)
                    instanceFollowRedirects = true
                }
                try {
                    val code = conn.responseCode
                    if (code !in 200..299) error("Unduhan Fabric API HTTP $code")
                    val digest = MessageDigest.getInstance("SHA-1")
                    conn.inputStream.use { input ->
                        tmp.outputStream().use { output ->
                            val buf = ByteArray(16 * 1024)
                            while (true) {
                                val read = input.read(buf)
                                if (read <= 0) break
                                output.write(buf, 0, read)
                                digest.update(buf, 0, read)
                            }
                        }
                    }
                    if (!info.sha1.isNullOrBlank()) {
                        val actual = digest.digest().joinToString("") { "%02x".format(it) }
                        if (!actual.equals(info.sha1, ignoreCase = true)) {
                            tmp.delete()
                            error("Checksum SHA-1 Fabric API tidak cocok")
                        }
                    }
                    if (target.exists()) target.delete()
                    if (!tmp.renameTo(target)) {
                        tmp.copyTo(target, overwrite = true)
                        tmp.delete()
                    }
                    target
                } finally {
                    conn.disconnect()
                }
            }
        }

    private fun assertOfficialHttps(rawUrl: String) {
        val url = URL(rawUrl)
        require(url.protocol.equals("https", ignoreCase = true)) { "Hanya HTTPS resmi yang diizinkan." }
        require(ALLOWED_HOSTS.contains(url.host.lowercase())) { "Host tidak diizinkan: ${url.host}" }
    }

    private fun httpGet(rawUrl: String, accept: String = "application/json"): String {
        assertOfficialHttps(rawUrl)
        val conn = (URL(rawUrl).openConnection() as HttpURLConnection).apply {
            requestMethod = "GET"
            connectTimeout = TIMEOUT_MS
            readTimeout = TIMEOUT_MS
            setRequestProperty("User-Agent", USER_AGENT)
            setRequestProperty("Accept", accept)
            instanceFollowRedirects = true
        }
        return try {
            val code = conn.responseCode
            if (code !in 200..299) error("HTTP $code dari ${URL(rawUrl).host}")
            conn.inputStream.bufferedReader(Charsets.UTF_8).use { it.readText() }
        } finally {
            conn.disconnect()
        }
    }
}
