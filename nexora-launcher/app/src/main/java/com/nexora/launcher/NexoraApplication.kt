package com.nexora.launcher

import android.app.Application
import com.nexora.launcher.javaengine.JavaCoreEngine
import com.nexora.launcher.storage.StorageManager

class NexoraApplication : Application() {
    lateinit var storageManager: StorageManager
        private set

    var engineInitResponse: String = ""
        private set

    override fun onCreate() {
        super.onCreate()
        storageManager = StorageManager(this)
        storageManager.ensureLayout()

        engineInitResponse = JavaCoreEngine.init(
            base = storageManager.baseDir,
            cache = storageManager.cacheDir
        )
    }

    override fun onTerminate() {
        JavaCoreEngine.shutdown()
        super.onTerminate()
    }
}
