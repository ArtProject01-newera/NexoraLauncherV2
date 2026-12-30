package com.nexora.launcher.bridge

import android.view.Surface

/**
 * Pure Java Engine JNI bridge to `libnexora_renderer.so` (EGL/OpenGL ES + JNI JVM host).
 * All Rust dependencies and `libnexora_core.so` have been permanently removed.
 */
object NativeBridge {
    private var rendererLoaded = false
    var loadError: String? = null
        private set

    init {
        try {
            System.loadLibrary("nexora_renderer")
            rendererLoaded = true
        } catch (err: UnsatisfiedLinkError) {
            loadError = err.message ?: "Failed to load libnexora_renderer.so"
        }
    }

    fun isJavaEngineReady(): Boolean = rendererLoaded

    fun isReady(): Boolean = rendererLoaded

    // EGL / OpenGL ES graphics bridge (libnexora_renderer.so)
    @JvmStatic external fun nativeProbeGraphicsCaps(): String
    @JvmStatic external fun nativeLoadRendererBackend(backendId: String, soPath: String): String
    @JvmStatic external fun nativeUnloadRendererBackend()
    @JvmStatic external fun nativeSwapBuffers(): Boolean
    @JvmStatic external fun nativeTestRenderFrame(): String
    @JvmStatic external fun nativeAttachSurface(surface: Surface, width: Int, height: Int): Boolean
    @JvmStatic external fun nativeResizeSurface(width: Int, height: Int)
    @JvmStatic external fun nativeDetachSurface()

    // In-process Android OpenJDK host & input queue (libnexora_renderer.so)
    @JvmStatic external fun nativeTestJvmBoot(
        libjvmPath: String,
        javaHome: String,
        ldLibraryPath: String,
        jvmArgs: Array<String>
    ): String

    @JvmStatic external fun nativeLaunchMinecraft(
        instanceId: String,
        versionId: String,
        libjvmPath: String,
        javaHome: String,
        ldLibraryPath: String,
        gameDir: String,
        mainClass: String,
        classpath: String,
        nativesDir: String,
        lwjglLibname: String,
        openalLibname: String,
        jvmArgs: Array<String>,
        gameArgs: Array<String>,
        envKeys: Array<String>,
        envVals: Array<String>,
        width: Int,
        height: Int
    ): String

    @JvmStatic external fun nativeStopMinecraft(): Boolean
    @JvmStatic external fun nativeForceStopMinecraft(): Boolean
    @JvmStatic external fun nativeGetProcessStatus(): String
    @JvmStatic external fun nativeReadProcessLogs(sinceLine: Long): String
    @JvmStatic external fun nativeSendInputKey(glfwKeycode: Int, action: Int, mods: Int): Boolean
    @JvmStatic external fun nativeSendInputPointer(
        eventType: Int,
        code: Int,
        action: Int,
        x: Double,
        y: Double
    ): Boolean
}
