package com.nexora.launcher.bridge

import android.view.Surface

/**
 * Single JNI gateway connecting Kotlin application code to:
 * - libnexora_core.so (Rust launcher engine)
 * - libnexora_renderer.so (C/C++ EGL/OpenGL ES native graphics layer)
 */
object NativeBridge {
    private var coreLoaded = false
    private var rendererLoaded = false
    var loadError: String? = null
        private set

    init {
        try {
            System.loadLibrary("nexora_core")
            coreLoaded = true
            System.loadLibrary("nexora_renderer")
            rendererLoaded = true
        } catch (err: UnsatisfiedLinkError) {
            loadError = err.message ?: "Failed to load native libraries"
        }
    }

    fun isReady(): Boolean = coreLoaded && rendererLoaded

    // Rust core engine JNI exports (libnexora_core.so)
    @JvmStatic external fun nativeInitEngine(baseDir: String, cacheDir: String): String
    @JvmStatic external fun nativeGetEngineVersion(): String
    @JvmStatic external fun nativeGetTargetAbi(): String
    @JvmStatic external fun nativeFetchVersionManifest(forceRefresh: Boolean, versionTypeFilter: String): String
    @JvmStatic external fun nativeEnqueueDownload(requestJson: String): String
    @JvmStatic external fun nativePauseDownload(taskId: String): Boolean
    @JvmStatic external fun nativeResumeDownload(taskId: String): Boolean
    @JvmStatic external fun nativeCancelDownload(taskId: String): Boolean
    @JvmStatic external fun nativeGetDownloadQueue(): String
    @JvmStatic external fun nativeScanContent(category: String): String
    @JvmStatic external fun nativeListAccounts(): String
    @JvmStatic external fun nativeAddOfflineAccount(username: String): String
    @JvmStatic external fun nativeRemoveAccount(uuid: String): Boolean
    @JvmStatic external fun nativeGetRenderers(): String
    @JvmStatic external fun nativeGetConfig(): String
    @JvmStatic external fun nativeUpdateConfig(configJson: String): String
    @JvmStatic external fun nativeGetRecentLogs(limit: Int): String
    @JvmStatic external fun nativeShutdownEngine()

    // C/C++ native graphics bridge JNI exports (libnexora_renderer.so)
    @JvmStatic external fun nativeProbeGraphicsCaps(): String
    @JvmStatic external fun nativeAttachSurface(surface: Surface, width: Int, height: Int): Boolean
    @JvmStatic external fun nativeResizeSurface(width: Int, height: Int)
    @JvmStatic external fun nativeDetachSurface()

    // Stage 2: Native Java Runtime Manager (libnexora_core.so)
    @JvmStatic external fun nativeListRuntimeCatalog(): String
    @JvmStatic external fun nativeVerifyRuntime(runtimeId: String): String
    @JvmStatic external fun nativeInstallRuntimeArchive(runtimeId: String, archivePath: String, sourceUrl: String): String
    @JvmStatic external fun nativeDeleteRuntime(runtimeId: String): String
    @JvmStatic external fun nativeSetDefaultRuntime(runtimeId: String): String
    @JvmStatic external fun nativeResolveRuntimeForMcVersion(
        mcVersion: String,
        metadataJavaMajor: Int,
        allowExperimental25: Boolean
    ): String
    @JvmStatic external fun nativeBuildJvmLaunchSpec(
        runtimeId: String,
        heapMinMb: Int,
        heapMaxMb: Int,
        extraJvmArgs: String,
        customEnvJson: String
    ): String
    @JvmStatic external fun nativeProbeJavaVersionCli(runtimeId: String): String
    @JvmStatic external fun nativeDownloadRuntimeArchive(
        runtimeId: String,
        httpsUrl: String,
        expectedSha256: String
    ): String

    // Stage 2: Real in-process JVM invocation via dlopen(libjvm.so) + JNI_CreateJavaVM (libnexora_renderer.so)
    @JvmStatic external fun nativeTestJvmBoot(
        libjvmPath: String,
        javaHome: String,
        ldLibraryPath: String,
        jvmArgs: Array<String>
    ): String

    // Stage 3: Official Mojang Minecraft Download Engine & Version Manager (libnexora_core.so)
    @JvmStatic external fun nativeGetVersionManagerSnapshot(forceRefresh: Boolean): String
    @JvmStatic external fun nativeInstallMinecraftVersion(versionId: String): String
    @JvmStatic external fun nativeVerifyOrRepairVersion(versionId: String, repair: Boolean): String
    @JvmStatic external fun nativeExtractVersionNatives(versionId: String): String
    @JvmStatic external fun nativeListInstances(): String
    @JvmStatic external fun nativeCreateInstance(
        name: String,
        versionId: String,
        javaRuntimeId: String,
        maxMemoryMb: Int
    ): String
    @JvmStatic external fun nativeDeleteInstance(instanceId: String): String
    @JvmStatic external fun nativeBuildVersionLaunchPlan(versionId: String): String
}
