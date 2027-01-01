package com.nexora.launcher

import android.app.Application
import com.nexora.launcher.javaengine.JavaCoreEngine
import com.nexora.launcher.storage.StorageManager
import java.io.File
import java.io.FileOutputStream

class NexoraApplication : Application() {
    lateinit var storageManager: StorageManager
        private set

    lateinit var queueManager: com.nexora.launcher.javaengine.DownloadFirstQueueManager
        private set

    var engineInitResponse: String = ""
        private set

    override fun onCreate() {
        super.onCreate()
        storageManager = StorageManager(this)
        val procName = currentProcessName().orEmpty()
        val isMainProcess = procName.isBlank() || procName == packageName

        if (isMainProcess) {
            storageManager.ensureLayout()
            extractBundledAssets()
        }

        engineInitResponse = JavaCoreEngine.init(
            base = storageManager.baseDir,
            cache = storageManager.cacheDir,
            runtimeRoot = storageManager.runtimeRootDir,
            internalDir = storageManager.internalDataDir
        )
        if (isMainProcess) {
            queueManager = com.nexora.launcher.javaengine.DownloadFirstQueueManager.getInstance(this)
        }
    }

    private fun currentProcessName(): String? {
        return if (android.os.Build.VERSION.SDK_INT >= android.os.Build.VERSION_CODES.P) {
            getProcessName()
        } else {
            runCatching {
                val pid = android.os.Process.myPid()
                val am = getSystemService(ACTIVITY_SERVICE) as? android.app.ActivityManager
                am?.runningAppProcesses?.firstOrNull { it.pid == pid }?.processName
            }.getOrNull()
        }
    }

    /**
     * Copies genuine ABI-independent launcher-core support libraries (authlib-injector,
     * caciocavallo, pro-grade, sandbox policy, log4j patches) and default config JSON
     * from APK assets into app-private internal storage if missing, keeping the visible
     * `Android/data/<pkg>/files/` layout clean (`.minecraft`, `control_layouts`, `logs`).
     * Does NOT overwrite existing files that were later updated via First Download.
     */
    private fun extractBundledAssets() {
        val filesRoot = File(storageManager.internalDataDir, "files")
        copyAssetTreeIfMissing("launcher-core", filesRoot)
        copyAssetFileIfMissing(
            "config/launcher_defaults.json",
            File(storageManager.internalDataDir, "config/launcher_defaults.json")
        )
        // Seed bundled offline Mojang version manifest metadata (never installs any Minecraft JAR/instance).
        copyAssetFileIfMissing(
            "offline-pack/files/version_manifest_cache.json",
            File(storageManager.internalDataDir, "version_manifest_cache.json")
        )
        copyAssetTreeIfMissing("offline-pack/files/versions", File(filesRoot, "versions"))
    }

    private fun copyAssetTreeIfMissing(assetPath: String, destDir: File) {
        val children = runCatching { assets.list(assetPath) }.getOrNull() ?: return
        if (children.isEmpty()) {
            val target = File(destDir.parentFile ?: destDir, File(assetPath).name)
            copyAssetFileIfMissing(assetPath, target)
            return
        }
        destDir.mkdirs()
        for (name in children) {
            val childAsset = "$assetPath/$name"
            val subChildren = runCatching { assets.list(childAsset) }.getOrNull()
            if (subChildren != null && subChildren.isNotEmpty()) {
                copyAssetTreeIfMissing(childAsset, File(destDir, name))
            } else {
                copyAssetFileIfMissing(childAsset, File(destDir, name))
            }
        }
    }

    private fun copyAssetFileIfMissing(assetPath: String, target: File) {
        if (target.exists() && target.length() > 0L) return
        target.parentFile?.mkdirs()
        val tmp = File(target.parentFile, "${target.name}.tmp")
        runCatching {
            assets.open(assetPath).use { input ->
                FileOutputStream(tmp).use { output ->
                    input.copyTo(output, bufferSize = 32 * 1024)
                    output.fd.sync()
                }
            }
            if (tmp.length() > 0L) {
                if (target.exists()) target.delete()
                tmp.renameTo(target)
            } else {
                tmp.delete()
            }
        }.onFailure {
            tmp.delete()
        }
    }

    override fun onTerminate() {
        JavaCoreEngine.shutdown()
        super.onTerminate()
    }
}
