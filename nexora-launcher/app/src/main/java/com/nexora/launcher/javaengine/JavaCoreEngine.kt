package com.nexora.launcher.javaengine

import android.os.Build
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.io.FileOutputStream
import java.net.HttpURLConnection
import java.net.URL
import java.net.URLEncoder
import java.security.KeyStore
import java.security.MessageDigest
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.UUID
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.atomic.AtomicBoolean
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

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
        "maven.fabricmc.net",
        "meta.quiltmc.org",
        "maven.quiltmc.org",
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
    @Volatile private var internalDataDir: File? = null
    @Volatile private var cacheDir: File? = null
    @Volatile private var internalRuntimeRootDir: File? = null
    @Volatile private var sessionLogFileName: String? = null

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

    fun requireInternalDir(): File = internalDataDir ?: requireBaseDir()

    fun requireCacheDir(): File = cacheDir
        ?: throw IllegalStateException("JavaCoreEngine cacheDir not initialized yet.")

    fun minecraftDir(): File = File(requireBaseDir(), ".minecraft")

    fun controlLayoutsDir(): File = File(requireBaseDir(), "control_layouts")

    fun logsDir(): File = File(requireBaseDir(), "logs")

    fun nativeLogsDir(): File = File(logsDir(), "native")

    fun gameConfigFile(): File = File(minecraftDir(), "nexora-game.cfg")

    fun runtimeRootDir(): File = internalRuntimeRootDir ?: JavaRuntimeManager.resolveRuntimeRoot(requireInternalDir())

    fun init(
        base: File,
        cache: File,
        runtimeRoot: File = JavaRuntimeManager.resolveRuntimeRoot(base),
        internalDir: File = base
    ): String {
        baseDir = base
        internalDataDir = internalDir
        cacheDir = cache
        internalRuntimeRootDir = runtimeRoot
        val stamp = SimpleDateFormat("yyyy-MM-dd'T'HH-mm-ss", Locale.US).format(Date())
        sessionLogFileName = "log_$stamp.log"

        // Reference visible layout under Android/data/<pkg>/files/
        listOf(
            ".minecraft/assets",
            ".minecraft/libraries",
            ".minecraft/mods",
            ".minecraft/resourcepacks",
            ".minecraft/resources",
            ".minecraft/screenshots",
            ".minecraft/versions",
            "control_layouts",
            "logs/native"
        ).forEach { File(base, it).mkdirs() }
        val gameCfg = File(base, ".minecraft/nexora-game.cfg")
        if (!gameCfg.exists()) {
            runCatching { gameCfg.writeText("renderDistance=8\nfullscreen=true\n", Charsets.UTF_8) }
        }

        // Private internal launcher directories
        listOf(
            "runtime",
            "instances",
            "config",
            "accounts",
            "renderers",
            "files/libraries",
            "files/assets",
            "files/versions",
            "files/natives",
            "files/config"
        ).forEach { File(internalDir, it).mkdirs() }

        // Canonical per-version, per-ABI isolated runtime directories inside internal app storage
        // so Bionic dlopen() is never blocked by Android 10+ external-storage noexec/linker namespaces.
        runtimeRoot.mkdirs()
        for (major in listOf(8, 17, 21, 25)) {
            for (abi in listOf("arm64-v8a", "armeabi-v7a")) {
                File(runtimeRoot, "java$major/$abi").mkdirs()
            }
        }
        File(cache, "downloads").mkdirs()
        initialized.set(true)
        appendLog("[JAVA-ENGINE] Initialized XORA $ENGINE_VERSION (abi=${targetAbi()}, sdk=${Build.VERSION.SDK_INT}, runtimeRoot=${runtimeRoot.absolutePath})")
        return JSONObject()
            .put("ok", true)
            .put("engine", "java-native")
            .put("version", ENGINE_VERSION)
            .put("abi", targetAbi())
            .put("baseDir", base.absolutePath)
            .put("internalDir", internalDir.absolutePath)
            .put("cacheDir", cache.absolutePath)
            .put("runtimeRoot", runtimeRoot.absolutePath)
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
        val name = sessionLogFileName ?: run {
            val stamp = SimpleDateFormat("yyyy-MM-dd'T'HH-mm-ss", Locale.US).format(Date())
            "log_$stamp.log".also { sessionLogFileName = it }
        }
        runCatching {
            val logFile = File(dir, "logs/$name")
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

    fun clearLogs() {
        logRing.clear()
        appendLog("[JAVA-ENGINE] Log buffer cleared by user")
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
        val file = File(requireInternalDir(), "config/launcher.json")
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
        atomicWrite(File(requireInternalDir(), "config/launcher.json"), current.toString(2))
        return current.toString(2)
    }

    fun fetchVersionManifest(forceRefresh: Boolean, typeFilter: String): String {
        val cacheFile = File(requireCacheDir(), "downloads/version_manifest_v2.json")
        val bundledFallback = File(requireInternalDir(), "version_manifest_cache.json")
        val raw = if (!forceRefresh && cacheFile.exists() && System.currentTimeMillis() - cacheFile.lastModified() < 300_000L) {
            cacheFile.readText(Charsets.UTF_8)
        } else {
            runCatching {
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
            }.getOrElse { err ->
                when {
                    cacheFile.exists() && cacheFile.length() > 0L -> cacheFile.readText(Charsets.UTF_8)
                    bundledFallback.exists() && bundledFallback.length() > 0L -> bundledFallback.readText(Charsets.UTF_8)
                    else -> throw err
                }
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
        val rawUrl = req.getString("url").trim()
        assertOfficialHttps(rawUrl)
        val destination = req.optString("destination", "").trim()
        val existingActive = downloadQueue.firstOrNull { item ->
            val st = item.optString("status")
            (st == "queued" || st == "downloading") &&
                item.optString("url") == rawUrl &&
                item.optString("destination") == destination
        }
        if (existingActive != null) {
            appendLog("[DOWNLOAD] Skipped duplicate active task ${existingActive.optString("id")} -> $rawUrl")
            return existingActive.toString()
        }
        val id = "dl_${UUID.randomUUID().toString().take(12)}"
        val task = JSONObject()
            .put("id", id)
            .put("url", rawUrl)
            .put("destination", destination)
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

    fun cancelDownload(taskId: String): Boolean {
        if (taskId.isBlank()) return false
        val item = downloadQueue.firstOrNull { it.optString("id") == taskId } ?: return false
        val currentStatus = item.optString("status", "queued")
        if (currentStatus == "completed") {
            return false
        }
        if (currentStatus != "cancelled") {
            item.put("status", "cancelled")
            item.put("cancelledAt", System.currentTimeMillis())
        }
        cleanupPartialDownload(item.optString("destination", ""))
        appendLog("[DOWNLOAD] Cancelled $taskId")
        return true
    }

    fun removeDownload(taskId: String): Boolean {
        if (taskId.isBlank()) return false
        val item = downloadQueue.firstOrNull { it.optString("id") == taskId } ?: return false
        val currentStatus = item.optString("status", "queued")
        if (currentStatus == "queued" || currentStatus == "downloading") {
            cancelDownload(taskId)
        }
        val removed = downloadQueue.remove(item)
        if (removed) {
            appendLog("[DOWNLOAD] Removed $taskId from queue")
        }
        return removed
    }

    private fun cleanupPartialDownload(destination: String) {
        val raw = destination.trim()
        if (raw.isEmpty()) return
        runCatching {
            val target = File(raw).canonicalFile
            val allowedRoots = listOfNotNull(baseDir, internalDataDir, cacheDir)
                .mapNotNull { root -> runCatching { root.canonicalPath }.getOrNull() }
            val targetPath = target.path
            val isInsideStorage = allowedRoots.any { root ->
                targetPath == root || targetPath.startsWith(root + File.separator)
            }
            if (!isInsideStorage) return
            val parent = target.parentFile ?: return
            listOf(
                File(parent, "${target.name}.part"),
                File(parent, "${target.name}.tmp")
            ).forEach { partial ->
                if (partial.exists() && partial.isFile) {
                    partial.delete()
                }
            }
        }
    }

    fun getDownloadQueue(): String {
        val arr = JSONArray()
        downloadQueue.forEach { arr.put(it) }
        return JSONObject().put("ok", true).put("queue", arr).toString()
    }

    fun clearFinishedDownloads(): Int {
        val removable = downloadQueue.filter {
            val s = it.optString("status")
            s == "completed" || s == "cancelled" || s == "failed"
        }
        downloadQueue.removeAll(removable)
        return removable.size
    }

    fun scanContent(category: String): String {
        if (category.equals("runtimes", ignoreCase = true)) {
            val rtManager = JavaRuntimeManager.forRuntimeRoot(runtimeRootDir())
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
            "mods" -> File(minecraftDir(), "mods")
            "resourcepacks" -> File(minecraftDir(), "resourcepacks")
            "shaderpacks" -> File(minecraftDir(), "shaderpacks")
            "modpacks" -> File(minecraftDir(), "modpacks")
            "resources" -> File(minecraftDir(), "resources")
            "screenshots" -> File(minecraftDir(), "screenshots")
            "control_layouts" -> controlLayoutsDir()
            "logs" -> logsDir()
            else -> minecraftDir()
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

    private const val MSA_VAULT_KEY_ALIAS = "nexora_msa_vault_key"
    private const val ANDROID_KEYSTORE = "AndroidKeyStore"
    private const val GCM_TAG_BITS = 128
    private const val GCM_IV_BYTES = 12

    private fun offlineStoreFile(): File = File(requireInternalDir(), "accounts/offline_accounts.json")
    private fun microsoftStoreFile(): File = File(requireInternalDir(), "accounts/microsoft_accounts.json")
    private fun microsoftVaultFile(): File = File(requireInternalDir(), "accounts/microsoft_token_vault.enc")
    private fun activeAccountFile(): File = File(requireInternalDir(), "accounts/active_account.json")

    private fun readJsonArrayFile(file: File): JSONArray =
        if (!file.exists()) JSONArray() else runCatching { JSONArray(file.readText(Charsets.UTF_8)) }.getOrElse { JSONArray() }

    private fun readActiveUuid(): String {
        val f = activeAccountFile()
        if (!f.exists()) return ""
        return runCatching { JSONObject(f.readText(Charsets.UTF_8)).optString("uuid", "") }.getOrDefault("")
    }

    private fun clearActiveAccountIfMatches(uuid: String) {
        if (readActiveUuid() == uuid) {
            runCatching { activeAccountFile().delete() }
        }
    }

    fun redactSensitiveToken(text: String): String {
        if (text.isBlank()) return text
        return text
            .replace(Regex("eyJ[A-Za-z0-9_-]+\\.[A-Za-z0-9_-]+\\.[A-Za-z0-9_-]+"), "[REDACTED_JWT]")
            .replace(Regex("(\"access_token\"|\"refresh_token\"|\"Token\"|\"accessToken\"|\"refreshToken\")\\s*:\\s*\"[^\"]+\""), "$1:\"[REDACTED]\"")
            .replace(Regex("(access_token|refresh_token)=[^&\\s]+"), "$1=[REDACTED]")
    }

    private fun getOrCreateVaultKey(): SecretKey {
        val ks = KeyStore.getInstance(ANDROID_KEYSTORE)
        ks.load(null)
        val existing = ks.getKey(MSA_VAULT_KEY_ALIAS, null)
        if (existing is SecretKey) return existing
        val gen = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, ANDROID_KEYSTORE)
        gen.init(
            KeyGenParameterSpec.Builder(
                MSA_VAULT_KEY_ALIAS,
                KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT
            )
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setKeySize(256)
                .build()
        )
        return gen.generateKey()
    }

    private fun readVaultMap(): JSONObject {
        val file = microsoftVaultFile()
        if (!file.exists()) return JSONObject()
        return runCatching {
            val payload = JSONObject(file.readText(Charsets.UTF_8))
            val iv = Base64.decode(payload.getString("iv"), Base64.NO_WRAP)
            val ct = Base64.decode(payload.getString("data"), Base64.NO_WRAP)
            val cipher = Cipher.getInstance("AES/GCM/NoPadding")
            cipher.init(Cipher.DECRYPT_MODE, getOrCreateVaultKey(), GCMParameterSpec(GCM_TAG_BITS, iv))
            JSONObject(String(cipher.doFinal(ct), Charsets.UTF_8))
        }.getOrElse {
            appendLog("[AUTH-VAULT] Failed to decrypt Microsoft token vault; treating stored tokens as invalid.")
            JSONObject()
        }
    }

    private fun writeVaultMap(map: JSONObject) {
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.ENCRYPT_MODE, getOrCreateVaultKey())
        val iv = cipher.iv
        require(iv.size == GCM_IV_BYTES) { "Unexpected AES-GCM IV length." }
        val ct = cipher.doFinal(map.toString().toByteArray(Charsets.UTF_8))
        val envelope = JSONObject()
            .put("v", 1)
            .put("iv", Base64.encodeToString(iv, Base64.NO_WRAP))
            .put("data", Base64.encodeToString(ct, Base64.NO_WRAP))
        atomicWrite(microsoftVaultFile(), envelope.toString())
    }

    private fun storeVaultCredentials(
        uuid: String,
        mcAccessToken: String,
        msaRefreshToken: String?,
        expiresAtMillis: Long
    ): String {
        val ref = "keystore-aesgcm:$uuid"
        val map = readVaultMap()
        val entry = JSONObject()
            .put("mcAccessToken", mcAccessToken)
            .put("expiresAt", expiresAtMillis)
            .put("updatedAt", System.currentTimeMillis())
        if (!msaRefreshToken.isNullOrBlank()) {
            entry.put("msaRefreshToken", msaRefreshToken)
        }
        map.put(uuid, entry)
        writeVaultMap(map)
        return ref
    }

    private fun removeVaultCredentials(uuid: String) {
        runCatching {
            val file = microsoftVaultFile()
            if (!file.exists()) return
            val map = readVaultMap()
            if (map.has(uuid)) {
                map.remove(uuid)
                writeVaultMap(map)
            }
        }
    }

    private fun getVaultEntry(uuid: String): JSONObject? {
        if (!microsoftVaultFile().exists()) return null
        val map = readVaultMap()
        return map.optJSONObject(uuid)
    }

    /**
     * Internal launch-only accessor for decrypted Microsoft access tokens.
     * Never expose this value in UI JSON, logs, or error messages.
     */
    internal fun getDecryptedMicrosoftToken(uuid: String): String? {
        val entry = getVaultEntry(uuid) ?: return null
        val expiresAt = entry.optLong("expiresAt", 0L)
        if (expiresAt > 0L && expiresAt <= System.currentTimeMillis()) return null
        return entry.optString("mcAccessToken", "").takeIf { it.isNotBlank() }
    }

    private fun isMicrosoftRecordExpired(obj: JSONObject): Boolean {
        val expiresAt = obj.optLong("expiresAt", 0L)
        return expiresAt > 0L && expiresAt <= System.currentTimeMillis()
    }

    private fun toPublicAccountView(obj: JSONObject): JSONObject {
        val view = JSONObject(obj.toString())
        val isMs = view.optString("accountType").equals("MICROSOFT", ignoreCase = true)
        if (isMs) {
            // Never expose raw credentials or internal vault blobs to UI callers
            view.remove("accessToken")
            view.remove("refreshToken")
            view.remove("msaRefreshToken")
            view.remove("mcAccessToken")
            val rawStatus = view.optString("authStatus", "SignedOut")
            val expired = rawStatus.equals("Authenticated", ignoreCase = true) && isMicrosoftRecordExpired(view)
            if (expired) {
                view.put("authStatus", "Expired")
                view.put("sessionExpired", true)
                view.put("hasEntitlement", false)
            } else {
                view.put("sessionExpired", rawStatus.equals("Expired", ignoreCase = true))
            }
        } else {
            view.put("sessionExpired", false)
        }
        return view
    }

    fun listOfflineAccounts(): String {
        val arr = readJsonArrayFile(offlineStoreFile())
        val out = JSONArray()
        for (i in 0 until arr.length()) out.put(toPublicAccountView(arr.getJSONObject(i)))
        return out.toString()
    }

    fun listMicrosoftAccounts(): String {
        val arr = readJsonArrayFile(microsoftStoreFile())
        val out = JSONArray()
        for (i in 0 until arr.length()) out.put(toPublicAccountView(arr.getJSONObject(i)))
        return out.toString()
    }

    fun listAllAccounts(): String {
        val combined = JSONArray()
        val offline = readJsonArrayFile(offlineStoreFile())
        val ms = readJsonArrayFile(microsoftStoreFile())
        for (i in 0 until offline.length()) combined.put(toPublicAccountView(offline.getJSONObject(i)))
        for (i in 0 until ms.length()) combined.put(toPublicAccountView(ms.getJSONObject(i)))
        val activeObj = runCatching { JSONObject(getActiveAccount()) }.getOrNull()
        return JSONObject()
            .put("ok", true)
            .put("accounts", combined)
            .put("active", activeObj ?: JSONObject.NULL)
            .toString()
    }

    fun getAccountByUuid(uuid: String): String {
        val match = findAccountByUuid(uuid.trim()) ?: return JSONObject.NULL.toString()
        return toPublicAccountView(match).toString()
    }

    fun getActiveAccount(): String {
        val uuid = readActiveUuid()
        if (uuid.isBlank()) return JSONObject.NULL.toString()
        val match = findAccountByUuid(uuid) ?: return JSONObject.NULL.toString()
        return toPublicAccountView(match).toString()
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
            val existing = arr.getJSONObject(i)
            if (existing.optString("uuid") == uuid) {
                return JSONObject().put("ok", true).put("account", toPublicAccountView(existing)).toString()
            }
            if (existing.optString("username").equals(username, ignoreCase = true)) {
                throw IllegalArgumentException("Offline username '$username' already exists (case-insensitive match with '${existing.optString("username")}').")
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
        if (readActiveUuid().isBlank()) {
            atomicWrite(activeAccountFile(), JSONObject().put("uuid", uuid).toString(2))
        }
        return JSONObject().put("ok", true).put("account", toPublicAccountView(acct)).toString()
    }

    fun editOfflineAccount(currentUuid: String, newUsernameRaw: String): String {
        val newUsername = newUsernameRaw.trim()
        require(MINECRAFT_USERNAME_REGEX.matches(newUsername)) {
            "Username must be 3-16 characters (A-Z, a-z, 0-9, _)."
        }
        val arr = readJsonArrayFile(offlineStoreFile())
        val newUuid = computeOfflineUuid(newUsername)
        for (i in 0 until arr.length()) {
            val obj = arr.getJSONObject(i)
            if (obj.optString("uuid") != currentUuid &&
                (obj.optString("uuid") == newUuid || obj.optString("username").equals(newUsername, ignoreCase = true))
            ) {
                throw IllegalArgumentException("Offline username '$newUsername' is already used by another profile.")
            }
        }
        val updated = JSONArray()
        var result: JSONObject? = null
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
        if (result == null) {
            return JSONObject().put("ok", false).put("error", "Offline account not found: $currentUuid").toString()
        }
        atomicWrite(offlineStoreFile(), updated.toString(2))
        if (readActiveUuid() == currentUuid) {
            atomicWrite(activeAccountFile(), JSONObject().put("uuid", newUuid).toString(2))
        }
        return JSONObject().put("ok", true).put("account", toPublicAccountView(result)).toString()
    }

    fun switchAccount(uuid: String): String {
        val acct = findAccountByUuid(uuid)
            ?: return JSONObject().put("ok", false).put("error", "Account not found: $uuid").toString()
        atomicWrite(activeAccountFile(), JSONObject().put("uuid", uuid).toString(2))
        return JSONObject().put("ok", true).put("active", toPublicAccountView(acct)).toString()
    }

    fun removeAccount(uuid: String): Boolean {
        var removed = false
        var removedMs = false
        val offlineArr = readJsonArrayFile(offlineStoreFile())
        val nextOffline = JSONArray()
        for (i in 0 until offlineArr.length()) {
            val obj = offlineArr.getJSONObject(i)
            if (obj.optString("uuid") == uuid) removed = true else nextOffline.put(obj)
        }
        atomicWrite(offlineStoreFile(), nextOffline.toString(2))

        val msArr = readJsonArrayFile(microsoftStoreFile())
        val nextMs = JSONArray()
        for (i in 0 until msArr.length()) {
            val obj = msArr.getJSONObject(i)
            if (obj.optString("uuid") == uuid) {
                removed = true
                removedMs = true
            } else {
                nextMs.put(obj)
            }
        }
        atomicWrite(microsoftStoreFile(), nextMs.toString(2))

        if (removedMs) {
            removeVaultCredentials(uuid)
        }
        if (removed) {
            clearActiveAccountIfMatches(uuid)
        }
        return removed
    }

    fun checkLaunchPermission(uuid: String, requiresOfficialEntitlement: Boolean): String {
        val acct = findAccountByUuid(uuid)
            ?: return JSONObject().put("allowed", false).put("reason", "Account not found").toString()
        val acctType = acct.optString("accountType")
        val isMs = acctType.equals("MICROSOFT", ignoreCase = true)
        if (!isMs) {
            val allowed = !requiresOfficialEntitlement
            return JSONObject()
                .put("allowed", allowed)
                .put("accountType", acctType)
                .put("reason", if (allowed) "OK" else "Official Minecraft Java Edition entitlement required.")
                .toString()
        }
        val status = acct.optString("authStatus", "SignedOut")
        if (status.equals("SignedOut", ignoreCase = true)) {
            return JSONObject()
                .put("allowed", false)
                .put("accountType", acctType)
                .put("reason", "Microsoft account is signed out. Sign in again before launching.")
                .toString()
        }
        if (status.equals("Expired", ignoreCase = true) || isMicrosoftRecordExpired(acct)) {
            return JSONObject()
                .put("allowed", false)
                .put("accountType", acctType)
                .put("reason", "Microsoft session expired. Refresh or sign in again before launching.")
                .toString()
        }
        val hasEntitlement = acct.optBoolean("hasEntitlement", false)
        val hasVaultToken = getDecryptedMicrosoftToken(uuid) != null
        val allowed = if (requiresOfficialEntitlement) {
            status.equals("Authenticated", ignoreCase = true) && hasEntitlement && hasVaultToken
        } else {
            status.equals("Authenticated", ignoreCase = true) && hasVaultToken
        }
        val reason = when {
            allowed -> "OK"
            !hasVaultToken -> "Microsoft access token is missing or unreadable in Keystore vault. Sign in again."
            !hasEntitlement -> "Official Minecraft Java Edition entitlement not verified on this Microsoft account."
            else -> "Microsoft account status '$status' is not permitted for launch."
        }
        return JSONObject()
            .put("allowed", allowed)
            .put("accountType", acctType)
            .put("reason", reason)
            .toString()
    }

    fun checkServerAccess(uuid: String, serverOnlineMode: Boolean): String =
        checkLaunchPermission(uuid, serverOnlineMode)

    private fun postFormHttps(urlStr: String, body: String): Pair<Int, String> {
        val url = assertOfficialHttps(urlStr)
        val conn = (url.openConnection() as HttpURLConnection).apply {
            requestMethod = "POST"
            doOutput = true
            connectTimeout = 15_000
            readTimeout = 20_000
            setRequestProperty("Content-Type", "application/x-www-form-urlencoded")
            setRequestProperty("Accept", "application/json")
        }
        return try {
            conn.outputStream.use { it.write(body.toByteArray(Charsets.UTF_8)) }
            val code = conn.responseCode
            val stream = if (code in 200..299) conn.inputStream else conn.errorStream
            val text = stream?.bufferedReader()?.use { it.readText() }.orEmpty()
            code to text
        } finally {
            conn.disconnect()
        }
    }

    private fun postJsonHttps(urlStr: String, payload: JSONObject, headers: Map<String, String> = emptyMap()): Pair<Int, String> {
        val url = assertOfficialHttps(urlStr)
        val conn = (url.openConnection() as HttpURLConnection).apply {
            requestMethod = "POST"
            doOutput = true
            connectTimeout = 15_000
            readTimeout = 20_000
            setRequestProperty("Content-Type", "application/json")
            setRequestProperty("Accept", "application/json")
            headers.forEach { (k, v) -> setRequestProperty(k, v) }
        }
        return try {
            conn.outputStream.use { it.write(payload.toString().toByteArray(Charsets.UTF_8)) }
            val code = conn.responseCode
            val stream = if (code in 200..299) conn.inputStream else conn.errorStream
            val text = stream?.bufferedReader()?.use { it.readText() }.orEmpty()
            code to text
        } finally {
            conn.disconnect()
        }
    }

    private fun getJsonHttps(urlStr: String, bearerToken: String): Pair<Int, String> {
        val url = assertOfficialHttps(urlStr)
        val conn = (url.openConnection() as HttpURLConnection).apply {
            requestMethod = "GET"
            connectTimeout = 15_000
            readTimeout = 20_000
            setRequestProperty("Accept", "application/json")
            setRequestProperty("Authorization", "Bearer $bearerToken")
        }
        return try {
            val code = conn.responseCode
            val stream = if (code in 200..299) conn.inputStream else conn.errorStream
            val text = stream?.bufferedReader()?.use { it.readText() }.orEmpty()
            code to text
        } finally {
            conn.disconnect()
        }
    }

    private fun mapXstsError(xErr: Long): String = when (xErr) {
        2148916233L -> "Akun Microsoft ini belum memiliki profil Xbox. Silakan buat Xbox Gamertag terlebih dahulu."
        2148916235L -> "Xbox Live tidak tersedia di wilayah akun ini."
        2148916236L, 2148916237L -> "Akun memerlukan verifikasi usia dewasa di pengaturan Xbox."
        2148916238L -> "Akun anak harus ditambahkan ke Microsoft Family terlebih dahulu."
        else -> "Autentikasi XSTS gagal (kode $xErr)."
    }

    private fun upsertMicrosoftRecord(record: JSONObject) {
        val uuid = record.getString("uuid")
        val arr = readJsonArrayFile(microsoftStoreFile())
        val next = JSONArray()
        var replaced = false
        for (i in 0 until arr.length()) {
            val item = arr.getJSONObject(i)
            if (item.optString("uuid") == uuid) {
                next.put(record)
                replaced = true
            } else {
                next.put(item)
            }
        }
        if (!replaced) next.put(record)
        atomicWrite(microsoftStoreFile(), next.toString(2))
    }

    private fun markMicrosoftStatus(uuid: String, status: String, clearEntitlement: Boolean = true) {
        val arr = readJsonArrayFile(microsoftStoreFile())
        var changed = false
        for (i in 0 until arr.length()) {
            val item = arr.getJSONObject(i)
            if (item.optString("uuid") == uuid) {
                item.put("authStatus", status)
                if (clearEntitlement) item.put("hasEntitlement", false)
                item.put("lastValidatedAt", System.currentTimeMillis())
                changed = true
            }
        }
        if (changed) atomicWrite(microsoftStoreFile(), arr.toString(2))
    }

    /**
     * Completes official Microsoft -> Xbox Live -> XSTS -> Minecraft -> Entitlements -> Profile chain.
     * Stores tokens exclusively in Android KeyStore AES-256-GCM vault (never in JSON or logs).
     */
    fun completeMicrosoftFullAuth(
        msaAccessToken: String,
        msaRefreshToken: String?,
        expiresInSec: Long
    ): String {
        if (msaAccessToken.isBlank()) {
            return JSONObject().put("ok", false).put("error", "Missing Microsoft access token.").toString()
        }
        return runCatching {
            // 1. Xbox Live authenticate
            val xblBody = JSONObject()
                .put(
                    "Properties",
                    JSONObject()
                        .put("AuthMethod", "RPS")
                        .put("SiteName", "user.auth.xboxlive.com")
                        .put("RpsTicket", "d=$msaAccessToken")
                )
                .put("RelyingParty", "http://auth.xboxlive.com")
                .put("TokenType", "JWT")
            val (xblCode, xblRaw) = postJsonHttps("https://user.auth.xboxlive.com/user/authenticate", xblBody)
            if (xblCode !in 200..299) {
                throw IllegalStateException("Xbox Live authentication failed (HTTP $xblCode).")
            }
            val xblJson = JSONObject(xblRaw)
            val xblToken = xblJson.getString("Token")
            val uhs = xblJson.getJSONObject("DisplayClaims").getJSONArray("xui").getJSONObject(0).getString("uhs")

            // 2. XSTS authorize
            val xstsBody = JSONObject()
                .put(
                    "Properties",
                    JSONObject()
                        .put("SandboxId", "RETAIL")
                        .put("UserTokens", JSONArray().put(xblToken))
                )
                .put("RelyingParty", "rp://api.minecraftservices.com/")
                .put("TokenType", "JWT")
            val (xstsCode, xstsRaw) = postJsonHttps("https://xsts.auth.xboxlive.com/xsts/authorize", xstsBody)
            val xstsJson = runCatching { JSONObject(xstsRaw) }.getOrElse { JSONObject() }
            if (xstsCode !in 200..299) {
                val xErr = xstsJson.optLong("XErr", 0L)
                throw IllegalStateException(if (xErr != 0L) mapXstsError(xErr) else "XSTS authorization failed (HTTP $xstsCode).")
            }
            val xstsToken = xstsJson.getString("Token")

            // 3. Minecraft login_with_xbox
            val mcLoginBody = JSONObject().put("identityToken", "XBL3.0 x=$uhs;$xstsToken")
            val (mcCode, mcRaw) = postJsonHttps("https://api.minecraftservices.com/authentication/login_with_xbox", mcLoginBody)
            if (mcCode !in 200..299) {
                throw IllegalStateException("Minecraft authentication failed (HTTP $mcCode).")
            }
            val mcJson = JSONObject(mcRaw)
            val mcAccessToken = mcJson.getString("access_token")
            val mcExpiresSec = mcJson.optLong("expires_in", expiresInSec).coerceAtLeast(60L)
            val expiresAtMs = System.currentTimeMillis() + (mcExpiresSec * 1000L)

            // 4. Verify Minecraft Java Edition entitlement
            val (entCode, entRaw) = getJsonHttps("https://api.minecraftservices.com/entitlements/mcstore", mcAccessToken)
            if (entCode !in 200..299) {
                throw IllegalStateException("Minecraft entitlement verification failed (HTTP $entCode).")
            }
            val entItems = JSONObject(entRaw).optJSONArray("items") ?: JSONArray()
            var hasGameOwnership = false
            for (i in 0 until entItems.length()) {
                val name = entItems.optJSONObject(i)?.optString("name", "").orEmpty()
                if (name == "game_minecraft" || name == "product_minecraft") {
                    hasGameOwnership = true
                    break
                }
            }
            if (!hasGameOwnership) {
                throw IllegalStateException("Akun Microsoft ini belum memiliki lisensi resmi Minecraft Java Edition (EntitlementMissing).")
            }

            // 5. Fetch official Minecraft profile
            val (profCode, profRaw) = getJsonHttps("https://api.minecraftservices.com/minecraft/profile", mcAccessToken)
            if (profCode !in 200..299) {
                throw IllegalStateException("Gagal mengambil profil Minecraft resmi (HTTP $profCode).")
            }
            val profJson = JSONObject(profRaw)
            val rawId = profJson.getString("id").replace("-", "")
            val formattedUuid = if (rawId.length == 32) {
                "${rawId.substring(0, 8)}-${rawId.substring(8, 12)}-${rawId.substring(12, 16)}-${rawId.substring(16, 20)}-${rawId.substring(20, 32)}"
            } else rawId
            val username = profJson.getString("name")

            // 6. Encrypt tokens in Android KeyStore AES-256-GCM vault
            val vaultRef = storeVaultCredentials(formattedUuid, mcAccessToken, msaRefreshToken, expiresAtMs)

            val record = JSONObject()
                .put("uuid", formattedUuid)
                .put("username", username)
                .put("accountType", "MICROSOFT")
                .put("authStatus", "Authenticated")
                .put("hasEntitlement", true)
                .put("tokenVaultRef", vaultRef)
                .put("expiresAt", expiresAtMs)
                .put("hasRefreshToken", !msaRefreshToken.isNullOrBlank())
                .put("lastValidatedAt", System.currentTimeMillis())
                .put("createdAt", System.currentTimeMillis())
            upsertMicrosoftRecord(record)
            atomicWrite(activeAccountFile(), JSONObject().put("uuid", formattedUuid).toString(2))
            appendLog("[AUTH] Microsoft account verified and stored in Keystore vault (user=$username)")

            JSONObject()
                .put("ok", true)
                .put("account", toPublicAccountView(record))
                .toString()
        }.getOrElse { err ->
            val safeMsg = redactSensitiveToken(err.message ?: "Microsoft authentication failed.")
            appendLog("[AUTH] Microsoft auth failed: $safeMsg")
            JSONObject().put("ok", false).put("error", safeMsg).toString()
        }
    }

    fun validateOrRefreshMicrosoftSession(uuid: String, clientId: String): String {
        val acct = findAccountByUuid(uuid)
            ?: return JSONObject().put("ok", false).put("error", "Account not found.").toString()
        if (!acct.optString("accountType").equals("MICROSOFT", ignoreCase = true)) {
            return JSONObject().put("ok", false).put("error", "Not a Microsoft account.").toString()
        }
        val entry = getVaultEntry(uuid)
        val refreshToken = entry?.optString("msaRefreshToken", "")?.takeIf { it.isNotBlank() }
        val mcToken = entry?.optString("mcAccessToken", "")?.takeIf { it.isNotBlank() }
        val expiresAt = entry?.optLong("expiresAt", acct.optLong("expiresAt", 0L)) ?: 0L
        val needsRefresh = mcToken == null || (expiresAt > 0L && expiresAt <= System.currentTimeMillis())

        if (!needsRefresh && mcToken != null) {
            val check = runCatching {
                getJsonHttps("https://api.minecraftservices.com/entitlements/mcstore", mcToken)
            }.getOrNull()
            if (check != null && check.first in 200..299) {
                markMicrosoftStatus(uuid, "Authenticated", clearEntitlement = false)
                return JSONObject()
                    .put("ok", true)
                    .put("status", "Authenticated")
                    .put("refreshed", false)
                    .put("account", toPublicAccountView(findAccountByUuid(uuid) ?: acct))
                    .toString()
            }
        }

        if (refreshToken.isNullOrBlank() || clientId.isBlank()) {
            removeVaultCredentials(uuid)
            markMicrosoftStatus(uuid, "Expired", clearEntitlement = true)
            return JSONObject()
                .put("ok", false)
                .put("status", "Expired")
                .put("error", "Microsoft session expired and no refresh token is available. Sign in again.")
                .toString()
        }

        val body = "grant_type=refresh_token" +
            "&client_id=${URLEncoder.encode(clientId, "UTF-8")}" +
            "&refresh_token=${URLEncoder.encode(refreshToken, "UTF-8")}" +
            "&scope=${URLEncoder.encode("XboxLive.signin offline_access", "UTF-8")}"
        val (code, raw) = runCatching {
            postFormHttps("https://login.microsoftonline.com/consumers/oauth2/v2.0/token", body)
        }.getOrElse {
            return JSONObject().put("ok", false).put("error", redactSensitiveToken(it.message ?: "Refresh request failed.")).toString()
        }
        if (code !in 200..299) {
            removeVaultCredentials(uuid)
            markMicrosoftStatus(uuid, "Expired", clearEntitlement = true)
            return JSONObject()
                .put("ok", false)
                .put("status", "Expired")
                .put("error", "Microsoft refresh token rejected (HTTP $code). Sign in again.")
                .toString()
        }
        val tokenJson = runCatching { JSONObject(raw) }.getOrElse { JSONObject() }
        val newMsaToken = tokenJson.optString("access_token", "")
        val newRefresh = tokenJson.optString("refresh_token", refreshToken)
        val expiresIn = tokenJson.optLong("expires_in", 3600L)
        return completeMicrosoftFullAuth(newMsaToken, newRefresh, expiresIn)
    }

    fun logoutMicrosoftAccount(uuid: String): String {
        val acct = findAccountByUuid(uuid)
            ?: return JSONObject().put("ok", false).put("error", "Account not found.").toString()
        if (!acct.optString("accountType").equals("MICROSOFT", ignoreCase = true)) {
            return JSONObject().put("ok", false).put("error", "Not a Microsoft account.").toString()
        }
        removeVaultCredentials(uuid)
        val arr = readJsonArrayFile(microsoftStoreFile())
        for (i in 0 until arr.length()) {
            val item = arr.getJSONObject(i)
            if (item.optString("uuid") == uuid) {
                item.put("authStatus", "SignedOut")
                item.put("hasEntitlement", false)
                item.put("tokenVaultRef", JSONObject.NULL)
                item.put("expiresAt", JSONObject.NULL)
                item.put("hasRefreshToken", false)
                item.put("lastValidatedAt", System.currentTimeMillis())
            }
        }
        atomicWrite(microsoftStoreFile(), arr.toString(2))
        clearActiveAccountIfMatches(uuid)
        appendLog("[AUTH] Microsoft account signed out and vault credentials wiped.")
        return JSONObject()
            .put("ok", true)
            .put("status", "SignedOut")
            .put("account", toPublicAccountView(findAccountByUuid(uuid) ?: acct))
            .toString()
    }

    fun startMicrosoftDeviceCode(clientId: String): String {
        if (clientId.isBlank()) {
            return JSONObject()
                .put("ok", false)
                .put("error", "Microsoft OAuth Client ID is required (configure Azure AD app registration).")
                .toString()
        }
        val body = "client_id=${URLEncoder.encode(clientId, "UTF-8")}&scope=XboxLive.signin%20offline_access"
        val (code, raw) = runCatching {
            postFormHttps("https://login.microsoftonline.com/consumers/oauth2/v2.0/devicecode", body)
        }.getOrElse {
            return JSONObject().put("ok", false).put("error", redactSensitiveToken(it.message ?: "Device code request failed.")).toString()
        }
        return if (code in 200..299) {
            raw
        } else {
            JSONObject().put("ok", false).put("error", redactSensitiveToken("Microsoft device code HTTP $code")).toString()
        }
    }

    fun completeMicrosoftAuth(clientId: String, deviceCode: String): String {
        if (clientId.isBlank() || deviceCode.isBlank()) {
            return JSONObject().put("ok", false).put("error", "Missing clientId or deviceCode").toString()
        }
        val body = "grant_type=urn:ietf:params:oauth:grant-type:device_code" +
            "&client_id=${URLEncoder.encode(clientId, "UTF-8")}" +
            "&device_code=${URLEncoder.encode(deviceCode, "UTF-8")}"
        val (code, raw) = runCatching {
            postFormHttps("https://login.microsoftonline.com/consumers/oauth2/v2.0/token", body)
        }.getOrElse {
            return JSONObject().put("ok", false).put("error", redactSensitiveToken(it.message ?: "Token polling failed.")).toString()
        }
        val parsed = runCatching { JSONObject(raw) }.getOrElse { JSONObject() }
        if (code in 200..299 && parsed.optString("access_token").isNotBlank()) {
            return completeMicrosoftFullAuth(
                msaAccessToken = parsed.getString("access_token"),
                msaRefreshToken = parsed.optString("refresh_token").takeIf { it.isNotBlank() },
                expiresInSec = parsed.optLong("expires_in", 3600L)
            )
        }
        val errCode = parsed.optString("error", "oauth_error")
        return JSONObject()
            .put("ok", false)
            .put("pending", errCode == "authorization_pending" || errCode == "slow_down")
            .put("error", errCode)
            .put("error_description", redactSensitiveToken(parsed.optString("error_description", "Waiting for Microsoft authorization.")))
            .toString()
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
            val dir = File(requireInternalDir(), "renderers/$id")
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
        val file = File(controlLayoutsDir(), "default.json")
        if (!file.exists()) {
            val legacyFile = File(requireBaseDir(), "controls/input_profile.json")
            if (legacyFile.exists()) {
                val migrated = legacyFile.readText(Charsets.UTF_8)
                atomicWrite(file, migrated)
                return migrated
            }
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
        atomicWrite(File(controlLayoutsDir(), "default.json"), obj.toString(2))
        return JSONObject().put("ok", true).put("profile", obj).toString()
    }
}
