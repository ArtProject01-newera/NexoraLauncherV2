package com.nexora.launcher.storage

import android.content.Context
import android.net.Uri
import android.provider.OpenableColumns
import java.io.File
import java.io.FileOutputStream
import java.security.MessageDigest

enum class ContentTarget(val dirName: String, val allowedExtensions: Set<String>) {
    MOD(".minecraft/mods", setOf(".jar")),
    RESOURCE_PACK(".minecraft/resourcepacks", setOf(".zip")),
    SHADER_PACK(".minecraft/shaderpacks", setOf(".zip")),
    MODPACK(".minecraft/modpacks", setOf(".mrpack", ".zip")),
    JAVA_RUNTIME("runtime", setOf(".tar", ".gz", ".xz", ".zip"))
}

data class ImportResult(
    val targetFile: File,
    val sizeBytes: Long,
    val sha256: String
)

/**
 * Manages scoped launcher storage following the clean external layout:
 *
 * Android/data/<pkg>/files/
 * ├── .minecraft/
 * │   ├── assets/
 * │   ├── libraries/
 * │   ├── mods/
 * │   ├── resourcepacks/
 * │   ├── resources/
 * │   ├── screenshots/
 * │   ├── versions/
 * │   └── nexora-game.cfg
 * ├── control_layouts/
 * │   └── <layout-id>.json
 * └── logs/
 *     ├── native/
 *     └── log_YYYY-MM-DDTHH-mm-ss.log
 *
 * Executable runtimes, tmp, accounts, instances, renderers, and internal config
 * stay in app-private [internalDataDir] (`/data/user/0/<pkg>/files/`).
 */
class StorageManager(private val context: Context) {

    /**
     * External app-specific root (`/storage/emulated/0/Android/data/<pkg>/files`).
     */
    val baseDir: File
        get() = context.getExternalFilesDir(null) ?: context.filesDir

    /**
     * Internal app-private root (`/data/user/0/<pkg>/files`).
     */
    val internalDataDir: File
        get() = context.filesDir

    val minecraftDir: File
        get() = File(baseDir, ".minecraft")

    val controlLayoutsDir: File
        get() = File(baseDir, "control_layouts")

    val logsDir: File
        get() = File(baseDir, "logs")

    val nativeLogsDir: File
        get() = File(logsDir, "native")

    val gameConfigFile: File
        get() = File(minecraftDir, "nexora-game.cfg")

    /**
     * Internal app-private directory for executable OpenJDK runtimes (`/data/user/0/<pkg>/files/runtime`).
     * External storage (`/storage/emulated/0/Android/data/...`) is mounted `noexec` and blocked from
     * `dlopen()` by Bionic's linker namespace on Android 10+ (API 29+).
     */
    val runtimeRootDir: File
        get() = File(internalDataDir, "runtime")

    /**
     * Internal app-private executable tmp directory (`/data/user/0/<pkg>/files/tmp`).
     * Used for `java.io.tmpdir`, LWJGL/Netty native extraction, and voice chat mod native libraries
     * (Opus, RNNoise, Speex) which fail to `dlopen()` from external `noexec` storage on Android 10+.
     */
    val nativeTmpDir: File
        get() = File(internalDataDir, "tmp")

    val cacheDir: File
        get() = context.externalCacheDir ?: context.cacheDir

    fun ensureLayout() {
        // Exact visible layout under Android/data/<pkg>/files/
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
        ).forEach { relative ->
            File(baseDir, relative).mkdirs()
        }
        if (!gameConfigFile.exists()) {
            runCatching {
                gameConfigFile.writeText("renderDistance=8\nfullscreen=true\n", Charsets.UTF_8)
            }
        }

        // Private internal launcher directories under /data/user/0/<pkg>/files/
        listOf(
            "instances",
            "config",
            "accounts",
            "renderers",
            "files/libraries",
            "files/assets",
            "files/versions",
            "files/natives",
            "files/config"
        ).forEach { relative ->
            File(internalDataDir, relative).mkdirs()
        }
        runtimeRootDir.mkdirs()
        nativeTmpDir.mkdirs()
        for (major in listOf(8, 17, 21, 25)) {
            for (abi in listOf("arm64-v8a", "armeabi-v7a")) {
                File(runtimeRootDir, "java$major/$abi").mkdirs()
            }
        }
        File(cacheDir, "downloads").mkdirs()
    }

    fun resolveTargetDir(target: ContentTarget): File {
        val root = if (target == ContentTarget.JAVA_RUNTIME) internalDataDir else baseDir
        val dir = File(root, target.dirName)
        if (!dir.exists()) dir.mkdirs()
        return dir
    }

    fun importDocument(uri: Uri, target: ContentTarget): ImportResult {
        val resolver = context.contentResolver
        val displayName = resolveDisplayName(uri)
            ?: throw IllegalArgumentException("Could not determine file name from selected document")

        val sanitized = displayName.replace(Regex("[^a-zA-Z0-9._-]"), "_")
        val validExt = target.allowedExtensions.any { sanitized.lowercase().endsWith(it) }
        if (!validExt) {
            throw IllegalArgumentException(
                "Unsupported file type for ${target.name}. Allowed: ${target.allowedExtensions.joinToString()}"
            )
        }

        val destDir = resolveTargetDir(target)
        val tmpFile = File(destDir, "$sanitized.importing")
        val finalFile = File(destDir, sanitized)

        val digest = MessageDigest.getInstance("SHA-256")
        var totalBytes = 0L

        resolver.openInputStream(uri)?.use { input ->
            FileOutputStream(tmpFile).use { output ->
                val buffer = ByteArray(64 * 1024)
                while (true) {
                    val read = input.read(buffer)
                    if (read <= 0) break
                    output.write(buffer, 0, read)
                    digest.update(buffer, 0, read)
                    totalBytes += read
                }
                output.fd.sync()
            }
        } ?: throw IllegalStateException("Unable to open selected file stream")

        if (finalFile.exists()) {
            finalFile.delete()
        }
        if (!tmpFile.renameTo(finalFile)) {
            tmpFile.delete()
            throw IllegalStateException("Failed to move imported file into launcher storage")
        }

        val sha256 = digest.digest().joinToString("") { "%02x".format(it) }
        return ImportResult(targetFile = finalFile, sizeBytes = totalBytes, sha256 = sha256)
    }

    private fun resolveDisplayName(uri: Uri): String? {
        context.contentResolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use { cursor ->
            if (cursor.moveToFirst()) {
                val idx = cursor.getColumnIndex(OpenableColumns.DISPLAY_NAME)
                if (idx >= 0) return cursor.getString(idx)
            }
        }
        return uri.lastPathSegment?.substringAfterLast('/')
    }
}
