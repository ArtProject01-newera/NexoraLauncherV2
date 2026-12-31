package com.nexora.launcher.javaengine

import android.os.Build
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.io.FileOutputStream
import java.net.HttpURLConnection
import java.net.URL
import java.security.MessageDigest
import java.util.UUID
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.atomic.AtomicBoolean

/**
 * Pure Java/Kotlin core engine for Xora Launcher.
 * Replaces the removed Rust core library completely using Android & JDK APIs.
 */
object JavaCoreEngine {
    const val ENGINE_VERSION = "2.0.0-java"
    const val MOJANG_MANIFEST_URL = "https://piston-meta.mojang.com/mc/game/version_manifest_v2.json"

    private val OFFICIAL_HOSTS = setOf(
        "piston-meta.mojang.com",
        "piston-data.mojang.com",
        "launchermeta.mojang.com",
        "launcher.mojang.com",
        "libraries.minecraft.net",
        "resources.download.minecraft.net",
        "meta.fabricmc.net",
        "meta.quiltmc.org",
        "files.minecraftforge.net",
        "maven.minecraftforge.net",
        "maven.neoforged.net",
        "api.modrinth.com",
        "cdn.modrinth.com",
        "api.curseforge.com",
        "edge.forgecdn.net",
        "api.github.com",
        "github.com",
        "objects.githubusercontent.com",
        "release-assets.githubusercontent.com",
        "raw.githubusercontent.com",
        "authlib-injector.yushi.moe",
        "login.microsoftonline.com",
        "user.auth.xboxlive.com",
        "xsts.auth.xboxlive.com",
        "api.minecraftservices.com"
    )

    private val MINECRAFT_USERNAME_REGEX = Regex("^[A-Za-z0-9_]{3,16}$")
    private val initialized = AtomicBoolean(false)
    private val logRing = CopyOnWriteArrayList<String>()
    private val downloadQueue = CopyOnWriteArrayList<JSONObject>()
    private val loadedRenderers = java.util.concurrent.ConcurrentHashMap<String, Boolean>()

    @Volatile private var baseDir: File? = null
    @Volatile private var cacheDir: File? = null

    fun targetAbi(): String {
        val supported = Build.SUPPORTED_ABIS.toList()
        return when {
            supported.contains("arm64-v8a") -> "arm64-v8a"
            supported.contains("armeabi-v7a") -> "armeabi-v7a"
            else -> supported.firstOrNull() ?: "arm64-v8a"
        }
    }

    fun supportedAbis(): List<String> =
        Build.SUPPORTED_ABIS?.toList().orEmpty().filter { it == "arm64-v8a" || it == "armeabi-v7a" }

    fun isAndroid8OrNewer(): Boolean = Build.VERSION.SDK_INT >= Build.VERSION_CODES.O

    fun isInitialized(): Boolean = initialized.get()

    fun requireBaseDir(): File = baseDir
        ?: throw IllegalStateException("JavaCoreEngine not initialized yet.")

    fun requireCacheDir(): File = cacheDir
        ?: throw IllegalStateException("JavaCoreEngine cacheDir not initialized yet.")

    fun runtimeRootDir(): File = JavaRuntimeManager.resolveRuntimeRoot(requireBaseDir())

    fun init(base: File, cache: File): String {
        baseDir = base
        cacheDir = cache
        listOf(
            "runtime",
            "instances",
            "minecraft/versions",
            "minecraft/libraries",
            "minecraft/assets",
            "minecraft/assets/indexes",
            "minecraft/assets/objects",
            "minecraft/assets/log_configs",
            "minecraft/mods",
            "minecraft/resourcepacks",
            "minecraft/shaderpacks",
            "minecraft/modpacks",
            "logs",
            "config",
            "accounts",
            "controls",
            "renderers",
            "files/runtime",
            "files/libraries",
            "files/assets",
            "files/versions",
            "files/natives",
            "files/config"
        ).forEach { File(base, it).mkdirs() }
        // Canonical per-version, per-ABI isolated runtime directories (shared with RealSetupManager & JavaRuntimeManager)
        for (major in listOf(8, 17, 21, 25)) {
            for (abi in listOf("arm64-v8a", "armeabi-v7a")) {
                File(base, "files/runtime/java$major/$abi").mkdirs()
            }
        }
        File(cache, "downloads").mkdirs()
        initialized.set(true)
        appendLog("[JAVA-ENGINE] Initialized XORA $ENGINE_VERSION (abi=${targetAbi()}, sdk=${Build.VERSION.SDK_INT})")
        return JSONObject()
            .put("ok", true)
            .put("engine", "java-native")
            .put("version", ENGINE_VERSION)
            .put("abi", targetAbi())
            .put("baseDir", base.absolutePath)
            .put("cacheDir", cache.absolutePath)
            .toString()
    }

    fun shutdown() {
        appendLog("[JAVA-ENGINE] Shutdown complete")
        initialized.set(false)
    }

    fun appendLog(line: String) {
        val stamped = "[${System.currentTimeMillis()}] $line"
        logRing.add(stamped)
        while (logRing.size > 500) {
            logRing.removeAt(0)
        }
        val dir = baseDir ?: return
        runCatching {
            val logFile = File(dir, "logs/nexora-engine.log")
            logFile.parentFile?.mkdirs()
            FileOutputStream(logFile, true).use { fos ->
                fos.write((stamped + "\n").toByteArray(Charsets.UTF_8))
            }
        }
    }

    fun getRecentLogs(limit: Int): String {
        val cap = limit.coerceIn(1, 500)
        val slice = if (logRing.size > cap) logRing.subList(logRing.size - cap, logRing.size) else logRing
        val arr = JSONArray()
        slice.forEach { arr.put(it) }
        return JSONObject().put("ok", true).put("logs", arr).toString()
    }

    fun assertOfficialHttps(rawUrl: String): URL {
        val url = URL(rawUrl.trim())
        require(url.protocol.equals("https", ignoreCase = true)) {
            "Only HTTPS official URLs are permitted: $rawUrl"
        }
        require(OFFICIAL_HOSTS.contains(url.host.lowercase())) {
            "Blocked untrusted host '${url.host}'. Only official hosts are allowed."
        }
        return url
    }

    fun atomicWrite(file: File, content: String) {
        file.parentFile?.mkdirs()
        val tmp = File(file.parentFile, "${file.name}.tmp")
        FileOutputStream(tmp).use { fos ->
            fos.write(content.toByteArray(Charsets.UTF_8))
            fos.fd.sync()
        }
        if (file.exists()) file.delete()
        if (!tmp.renameTo(file)) {
            tmp.copyTo(file, overwrite = true)
            tmp.delete()
        }
    }

    fun getConfig(): String {
        val file = File(requireBaseDir(), "config/launcher.json")
        if (!file.exists()) {
            val abi = targetAbi()
            val maxRam = if (abi == "armeabi-v7a") 1024 else 2048
            val defaults = JSONObject()
                .put("engine", "java-native")
                .put("defaultRuntimeId", if (abi == "armeabi-v7a") "internal-17" else "internal-21")
                .put("defaultRendererId", "gl4es")
                .put("maxMemoryMb", maxRam)
                .put("deviceAbi", abi)
            atomicWrite(file, defaults.toString(2))
            return defaults.toString(2)
        }
        return file.readText(Charsets.UTF_8)
    }

    fun updateConfig(configJson: String): String {
        val current = runCatching { JSONObject(getConfig()) }.getOrElse { JSONObject() }
        val patch = JSONObject(configJson)
        val keys = patch.keys()
        while (keys.hasNext()) {
            val k = keys.next()
            if (k == "defaultRuntimeId") {
                val rawRt = patch.optString(k, "")
                val normalized = JavaRuntimeManager.normalizeRuntimeId(rawRt)
                    ?: throw IllegalArgumentException("defaultRuntimeId tidak valid: '$rawRt'. Gunakan internal-8, internal-17, internal-21, atau internal-25.")
                current.put(k, normalized)
            } else {
                current.put(k, patch.get(k))
            }
        }
        val abiCap = if (targetAbi() == "armeabi-v7a") 1536 else 8192
        val maxRam = current.optInt("maxMemoryMb", 2048).coerceIn(512, abiCap)
        current.put("maxMemoryMb", maxRam)
        atomicWrite(File(requireBaseDir(), "config/launcher.json"), current.toString(2))
        return current.toString(2)
    }

    fun fetchVersionManifest(forceRefresh: Boolean, typeFilter: String): String {
        val cacheFile = File(requireCacheDir(), "downloads/version_manifest_v2.json")
        val raw = if (!forceRefresh && cacheFile.exists() && System.currentTimeMillis() - cacheFile.lastModified() < 300_000L) {
            cacheFile.readText(Charsets.UTF_8)
        } else {
            val url = assertOfficialHttps(MOJANG_MANIFEST_URL)
            val conn = (url.openConnection() as HttpURLConnection).apply {
                requestMethod = "GET"
                connectTimeout = 15_000
                readTimeout = 20_000
                setRequestProperty("User-Agent", "XoraLauncher/$ENGINE_VERSION (Android)")
            }
            try {
                if (conn.responseCode !in 200..299) {
                    throw IllegalStateException("Mojang manifest HTTP ${conn.responseCode}")
                }
                val text = conn.inputStream.bufferedReader().use { it.readText() }
                atomicWrite(cacheFile, text)
                text
            } finally {
                conn.disconnect()
            }
        }
        val parsed = JSONObject(raw)
        val filter = typeFilter.trim().lowercase()
        if (filter.isBlank() || filter == "all") return parsed.toString()
        val filtered = JSONArray()
        val versions = parsed.optJSONArray("versions") ?: JSONArray()
        for (i in 0 until versions.length()) {
            val item = versions.getJSONObject(i)
            if (item.optString("type").equals(filter, ignoreCase = true)) {
                filtered.put(item)
            }
        }
        return JSONObject()
            .put("latest", parsed.optJSONObject("latest") ?: JSONObject())
            .put("versions", filtered)
            .toString()
    }

    fun enqueueDownload(requestJson: String): String {
        val req = JSONObject(requestJson)
        val rawUrl = req.getString("url")
        assertOfficialHttps(rawUrl)
        val id = "dl_${UUID.randomUUID().toString().take(12)}"
        val task = JSONObject()
            .put("id", id)
            .put("url", rawUrl)
            .put("destination", req.optString("destination", ""))
            .put("status", "queued")
            .put("bytesDownloaded", 0L)
            .put("totalBytes", 0L)
            .put("createdAt", System.currentTimeMillis())
        downloadQueue.add(task)
        appendLog("[DOWNLOAD] Queued $id -> $rawUrl")
        return task.toString()
    }

    fun setDownloadStatus(taskId: String, status: String): Boolean {
        val item = downloadQueue.firstOrNull { it.optString("id") == taskId } ?: return false
        item.put("status", status)
        return true
    }

    fun getDownloadQueue(): String {
        val arr = JSONArray()
        downloadQueue.forEach { arr.put(it) }
        return JSONObject().put("ok", true).put("queue", arr).toString()
    }

    fun scanContent(category: String): String {
        if (category.equals("runtimes", ignoreCase = true)) {
            val rtManager = JavaRuntimeManager.forBaseDir(requireBaseDir())
            val dir = rtManager.canonicalRuntimeRoot()
            val items = JSONArray()
            rtManager.detectAvailableRuntimes(includeUnverified = true).forEach { spec ->
                items.put(
                    JSONObject()
                        .put("name", "${spec.id} (${spec.targetAbi})")
                        .put("id", spec.id)
                        .put("abi", spec.targetAbi)
                        .put("path", spec.runtimeRootDir.absolutePath)
                        .put("libjvmPath", spec.libjvmFile.absolutePath)
                        .put("isDirectory", true)
                        .put("installed", spec.installed)
                        .put("active", spec.isRunnable)
                        .put("jvmVerified", spec.jvmVerified)
                        .put("status", spec.status.name)
                        .put("error", spec.errorReason ?: JSONObject.NULL)
                        .put("sizeBytes", spec.libjvmFile.length())
                        .put("lastModified", spec.libjvmFile.lastModified())
                )
            }
            return JSONObject()
                .put("ok", true)
                .put("category", category)
                .put("directory", dir.absolutePath)
                .put("items", items)
                .toString()
        }
        val dir = when (category.lowercase()) {
            "mods" -> File(requireBaseDir(), "minecraft/mods")
            "resourcepacks" -> File(requireBaseDir(), "minecraft/resourcepacks")
            "shaderpacks" -> File(requireBaseDir(), "minecraft/shaderpacks")
            "modpacks" -> File(requireBaseDir(), "minecraft/modpacks")
            else -> File(requireBaseDir(), "minecraft")
        }
        val items = JSONArray()
        dir.listFiles()?.sortedBy { it.name.lowercase() }?.forEach { f ->
            items.put(
                JSONObject()
                    .put("name", f.name)
                    .put("path", f.absolutePath)
                    .put("isDirectory", f.isDirectory)
                    .put("sizeBytes", if (f.isFile) f.length() else 0L)
                    .put("lastModified", f.lastModified())
            )
        }
        return JSONObject()
            .put("ok", true)
            .put("category", category)
            .put("directory", dir.absolutePath)
            .put("items", items)
            .toString()
    }

    // ---- Separated Offline & Microsoft Account Stores ----

    private fun offlineStoreFile(): File = File(requireBaseDir(), "accounts/offline_accounts.json")
    private fun microsoftStoreFile(): File = File(requireBaseDir(), "accounts/microsoft_accounts.json")
    private fun activeAccountFile(): File = File(requireBaseDir(), "accounts/active_account.json")

    private fun readJsonArrayFile(file: File): JSONArray =
        if (!file.exists()) JSONArray() else runCatching { JSONArray(file.readText(Charsets.UTF_8)) }.getOrElse { JSONArray() }

    fun listOfflineAccounts(): String = readJsonArrayFile(offlineStoreFile()).toString()
    fun listMicrosoftAccounts(): String = readJsonArrayFile(microsoftStoreFile()).toString()

    fun listAllAccounts(): String {
        val combined = JSONArray()
        val offline = readJsonArrayFile(offlineStoreFile())
        val ms = readJsonArrayFile(microsoftStoreFile())
        for (i in 0 until offline.length()) combined.put(offline.getJSONObject(i))
        for (i in 0 until ms.length()) combined.put(ms.getJSONObject(i))
        return JSONObject()
            .put("ok", true)
            .put("accounts", combined)
            .put("active", runCatching { JSONObject(getActiveAccount()) }.getOrNull() ?: JSONObject.NULL)
            .toString()
    }

    fun getActiveAccount(): String {
        val f = activeAccountFile()
        if (!f.exists()) return JSONObject.NULL.toString()
        val uuid = runCatching { JSONObject(f.readText(Charsets.UTF_8)).optString("uuid") }.getOrDefault("")
        if (uuid.isBlank()) return JSONObject.NULL.toString()
        val match = findAccountByUuid(uuid) ?: return JSONObject.NULL.toString()
        return match.toString()
    }

    private fun findAccountByUuid(uuid: String): JSONObject? {
        for (arr in listOf(readJsonArrayFile(microsoftStoreFile()), readJsonArrayFile(offlineStoreFile()))) {
            for (i in 0 until arr.length()) {
                val obj = arr.getJSONObject(i)
                if (obj.optString("uuid") == uuid) return obj
            }
        }
        return null
    }

    fun computeOfflineUuid(username: String): String {
        val md5 = MessageDigest.getInstance("MD5")
        val digest = md5.digest("OfflinePlayer:$username".toByteArray(Charsets.UTF_8))
        digest[6] = ((digest[6].toInt() and 0x0f) or 0x30).toByte()
        digest[8] = ((digest[8].toInt() and 0x3f) or 0x80).toByte()
        var msb = 0L
        var lsb = 0L
        for (i in 0 until 8) msb = (msb shl 8) or (digest[i].toLong() and 0xff)
        for (i in 8 until 16) lsb = (lsb shl 8) or (digest[i].toLong() and 0xff)
        return UUID(msb, lsb).toString()
    }

    fun addOfflineAccount(rawUsername: String): String {
        val username = rawUsername.trim()
        require(MINECRAFT_USERNAME_REGEX.matches(username)) {
            "Username must be 3-16 characters (A-Z, a-z, 0-9, _)."
        }
        val uuid = computeOfflineUuid(username)
        val arr = readJsonArrayFile(offlineStoreFile())
        for (i in 0 until arr.length()) {
            if (arr.getJSONObject(i).optString("uuid") == uuid) {
                return JSONObject().put("ok", true).put("account", arr.getJSONObject(i)).toString()
            }
        }
        val acct = JSONObject()
            .put("uuid", uuid)
            .put("username", username)
            .put("accountType", "OFFLINE")
            .put("authStatus", "Offline")
            .put("accessToken", "local-offline-$uuid")
            .put("hasEntitlement", false)
            .put("createdAt", System.currentTimeMillis())
        arr.put(acct)
        atomicWrite(offlineStoreFile(), arr.toString(2))
        if (!activeAccountFile().exists()) {
            atomicWrite(activeAccountFile(), JSONObject().put("uuid", uuid).toString(2))
        }
        return JSONObject().put("ok", true).put("account", acct).toString()
    }

    fun editOfflineAccount(currentUuid: String, newUsernameRaw: String): String {
        val newUsername = newUsernameRaw.trim()
        require(MINECRAFT_USERNAME_REGEX.matches(newUsername)) {
            "Username must be 3-16 characters (A-Z, a-z, 0-9, _)."
        }
        val arr = readJsonArrayFile(offlineStoreFile())
        val updated = JSONArray()
        var result: JSONObject? = null
        val newUuid = computeOfflineUuid(newUsername)
        for (i in 0 until arr.length()) {
            val obj = arr.getJSONObject(i)
            if (obj.optString("uuid") == currentUuid) {
                obj.put("username", newUsername)
                obj.put("uuid", newUuid)
                obj.put("accessToken", "local-offline-$newUuid")
                result = obj
            }
            updated.put(obj)
        }
        atomicWrite(offlineStoreFile(), updated.toString(2))
        if (result != null && getActiveAccount().contains(currentUuid)) {
            atomicWrite(activeAccountFile(), JSONObject().put("uuid", newUuid).toString(2))
        }
        return JSONObject().put("ok", result != null).put("account", result ?: JSONObject.NULL).toString()
    }

    fun switchAccount(uuid: String): String {
        val acct = findAccountByUuid(uuid)
            ?: return JSONObject().put("ok", false).put("error", "Account not found: $uuid").toString()
        atomicWrite(activeAccountFile(), JSONObject().put("uuid", uuid).toString(2))
        return JSONObject().put("ok", true).put("active", acct).toString()
    }

    fun removeAccount(uuid: String): Boolean {
        var removed = false
        for (file in listOf(offlineStoreFile(), microsoftStoreFile())) {
            val arr = readJsonArrayFile(file)
            val next = JSONArray()
            for (i in 0 until arr.length()) {
                val obj = arr.getJSONObject(i)
                if (obj.optString("uuid") == uuid) removed = true else next.put(obj)
            }
            atomicWrite(file, next.toString(2))
        }
        return removed
    }

    fun checkLaunchPermission(uuid: String, requiresOfficialEntitlement: Boolean): String {
        val acct = findAccountByUuid(uuid)
            ?: return JSONObject().put("allowed", false).put("reason", "Account not found").toString()
        val isMs = acct.optString("accountType") == "MICROSOFT"
        val hasEntitlement = acct.optBoolean("hasEntitlement", false)
        val allowed = if (requiresOfficialEntitlement) isMs && hasEntitlement else true
        return JSONObject()
            .put("allowed", allowed)
            .put("accountType", acct.optString("accountType"))
            .put("reason", if (allowed) "OK" else "Official Minecraft Java Edition entitlement required.")
            .toString()
    }

    fun checkServerAccess(uuid: String, serverOnlineMode: Boolean): String =
        checkLaunchPermission(uuid, serverOnlineMode)

    fun startMicrosoftDeviceCode(clientId: String): String {
        if (clientId.isBlank()) {
            return JSONObject()
                .put("ok", false)
                .put("error", "Microsoft OAuth Client ID is required (configure Azure AD app registration).")
                .toString()
        }
        val url = assertOfficialHttps("https://login.microsoftonline.com/consumers/oauth2/v2.0/devicecode")
        val body = "client_id=${java.net.URLEncoder.encode(clientId, "UTF-8")}&scope=XboxLive.signin%20offline_access"
        val conn = (url.openConnection() as HttpURLConnection).apply {
            requestMethod = "POST"
            doOutput = true
            connectTimeout = 15_000
            readTimeout = 20_000
            setRequestProperty("Content-Type", "application/x-www-form-urlencoded")
        }
        return try {
            conn.outputStream.use { it.write(body.toByteArray(Charsets.UTF_8)) }
            val stream = if (conn.responseCode in 200..299) conn.inputStream else conn.errorStream
            stream.bufferedReader().use { it.readText() }
        } finally {
            conn.disconnect()
        }
    }

    fun completeMicrosoftAuth(clientId: String, deviceCode: String): String {
        if (clientId.isBlank() || deviceCode.isBlank()) {
            return JSONObject().put("ok", false).put("error", "Missing clientId or deviceCode").toString()
        }
        val url = assertOfficialHttps("https://login.microsoftonline.com/consumers/oauth2/v2.0/token")
        val body = "grant_type=urn:ietf:params:oauth:grant-type:device_code" +
            "&client_id=${java.net.URLEncoder.encode(clientId, "UTF-8")}" +
            "&device_code=${java.net.URLEncoder.encode(deviceCode, "UTF-8")}"
        val conn = (url.openConnection() as HttpURLConnection).apply {
            requestMethod = "POST"
            doOutput = true
            connectTimeout = 15_000
            readTimeout = 20_000
            setRequestProperty("Content-Type", "application/x-www-form-urlencoded")
        }
        return try {
            conn.outputStream.use { it.write(body.toByteArray(Charsets.UTF_8)) }
            val stream = if (conn.responseCode in 200..299) conn.inputStream else conn.errorStream
            stream.bufferedReader().use { it.readText() }
        } finally {
            conn.disconnect()
        }
    }

    // ---- Renderer Catalog (pure Java) ----

    fun listRendererCatalog(): String {
        val abi = targetAbi()
        val defs = listOf(
            Triple("gl4es", "GL4ES", listOf("armeabi-v7a", "arm64-v8a")),
            Triple("mobileglues", "MobileGlues", listOf("arm64-v8a")),
            Triple("kopper_zink", "Kopper Zink", listOf("arm64-v8a")),
            Triple("krypton", "Krypton Wrapper", listOf("arm64-v8a")),
            Triple("virglrenderer", "VirGLRenderer", listOf("arm64-v8a")),
            Triple("freedreno", "Freedreno (Adreno / Turnip)", listOf("arm64-v8a")),
            Triple("panfrost", "Panfrost (Mali)", listOf("arm64-v8a"))
        )
        val arr = JSONArray()
        for ((id, name, abis) in defs) {
            val dir = File(requireBaseDir(), "renderers/$id")
            val soFiles = dir.listFiles { f -> f.extension == "so" }.orEmpty()
            arr.put(
                JSONObject()
                    .put("id", id)
                    .put("name", name)
                    .put("abiSupported", abis.contains(abi))
                    .put("installed", soFiles.isNotEmpty())
                    .put("loaded", loadedRenderers[id] == true)
                    .put("directory", dir.absolutePath)
            )
        }
        return JSONObject().put("ok", true).put("abi", abi).put("renderers", arr).toString()
    }

    fun markRendererLoaded(rendererId: String, loaded: Boolean): Boolean {
        loadedRenderers[rendererId] = loaded
        return true
    }

    fun autoDetectRenderer(gpuCapsJson: String, mcVersion: String, installedOnly: Boolean): String {
        val caps = runCatching { JSONObject(gpuCapsJson) }.getOrElse { JSONObject() }
        val renderer = caps.optString("glRenderer", "").lowercase()
        val recommended = when {
            targetAbi() == "armeabi-v7a" -> "gl4es"
            renderer.contains("adreno") && caps.optBoolean("hasTurnipIcd", false) -> "freedreno"
            renderer.contains("mali") && caps.optBoolean("vulkanSupported", false) -> "kopper_zink"
            mcVersion.startsWith("1.21") && caps.optBoolean("vulkanSupported", false) -> "mobileglues"
            else -> "gl4es"
        }
        return JSONObject()
            .put("ok", true)
            .put("recommendedId", recommended)
            .put("installedOnly", installedOnly)
            .put("mcVersion", mcVersion)
            .toString()
    }

    fun selectRenderer(rendererId: String, gpuCapsJson: String, mcVersion: String, setAsDefault: Boolean): String {
        if (setAsDefault) {
            updateConfig(JSONObject().put("defaultRendererId", rendererId).toString())
        }
        return JSONObject()
            .put("ok", true)
            .put("selectedRendererId", rendererId)
            .put("mcVersion", mcVersion)
            .put("gpuCapsChecked", gpuCapsJson.isNotBlank())
            .toString()
    }

    // ---- Input Profile Store ----

    fun getInputProfile(): String {
        val file = File(requireBaseDir(), "controls/input_profile.json")
        if (!file.exists()) {
            val defaults = JSONObject()
                .put("presetId", "pojav-java-default")
                .put("virtualMouseEnabled", true)
                .put("virtualKeyboardEnabled", true)
                .put("mouseSensitivity", 1.0)
                .put("invertY", false)
            atomicWrite(file, defaults.toString(2))
            return defaults.toString(2)
        }
        return file.readText(Charsets.UTF_8)
    }

    fun saveInputProfile(profileJson: String): String {
        val obj = JSONObject(profileJson)
        atomicWrite(File(requireBaseDir(), "controls/input_profile.json"), obj.toString(2))
        return JSONObject().put("ok", true).put("profile", obj).toString()
    }
}
