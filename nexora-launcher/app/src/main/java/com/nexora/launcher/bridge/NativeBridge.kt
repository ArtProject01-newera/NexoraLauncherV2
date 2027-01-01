package com.nexora.launcher.bridge

import android.os.Build
import android.view.Surface
import org.json.JSONObject

/**
 * Pure Java Engine JNI bridge to `libnexora_renderer.so` (EGL/OpenGL ES + JNI JVM host).
 *
 * Guarantees:
 * - Pre-loads `libc++_shared.so` safely before `libnexora_renderer.so`.
 * - Catches missing-library, ABI mismatch, and security errors without crashing startup.
 * - Provides `safe*` wrappers for every JNI entry point so callers never crash with
 *   `UnsatisfiedLinkError` when native libraries are absent or incompatible.
 */
object NativeBridge {
    private const val RENDERER_LIB_NAME = "nexora_renderer"

    @Volatile
    private var rendererLoaded = false

    @Volatile
    var loadError: String? = null
        private set

    @Volatile
    var loadedAbi: String = "unknown"
        private set

    @Volatile
    var cppSharedLoaded: Boolean = false
        private set

    init {
        loadedAbi = runCatching {
            Build.SUPPORTED_ABIS.firstOrNull().orEmpty().ifBlank { "unknown" }
        }.getOrDefault("unknown")

        try {
            System.loadLibrary("c++_shared")
            cppSharedLoaded = true
        } catch (_: UnsatisfiedLinkError) {
            cppSharedLoaded = false
        } catch (_: Throwable) {
            cppSharedLoaded = false
        }

        try {
            System.loadLibrary(RENDERER_LIB_NAME)
            rendererLoaded = true
            loadError = null
        } catch (err: UnsatisfiedLinkError) {
            rendererLoaded = false
            loadError = "ABI=$loadedAbi · gagal memuat lib${RENDERER_LIB_NAME}.so: ${err.message ?: "UnsatisfiedLinkError"}"
        } catch (err: SecurityException) {
            rendererLoaded = false
            loadError = "ABI=$loadedAbi · izin ditolak memuat lib${RENDERER_LIB_NAME}.so: ${err.message ?: "SecurityException"}"
        } catch (err: Throwable) {
            rendererLoaded = false
            loadError = "ABI=$loadedAbi · error memuat lib${RENDERER_LIB_NAME}.so: ${err.message ?: err.javaClass.simpleName}"
        }
    }

    fun isJavaEngineReady(): Boolean = rendererLoaded

    fun isReady(): Boolean = rendererLoaded

    fun unavailableErrorJson(action: String = "native_call"): String =
        JSONObject()
            .put("ok", false)
            .put("started", false)
            .put("errorCode", "NATIVE_LIBRARY_UNAVAILABLE")
            .put("abi", loadedAbi)
            .put("action", action)
            .put("error", loadError ?: "lib${RENDERER_LIB_NAME}.so belum termuat.")
            .toString()

    // EGL / OpenGL ES graphics bridge (libnexora_renderer.so)
    @JvmStatic external fun nativeProbeGraphicsCaps(): String
    @JvmStatic external fun nativeGetRendererStatus(): String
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

    // Safe guarded wrappers (never throw UnsatisfiedLinkError when native lib is missing/incompatible)
    fun safeProbeGraphicsCaps(): String {
        if (!rendererLoaded) return unavailableErrorJson("probeGraphicsCaps")
        return try {
            nativeProbeGraphicsCaps()
        } catch (t: Throwable) {
            errorJson("probeGraphicsCaps", t)
        }
    }

    fun safeGetRendererStatus(): String {
        if (!rendererLoaded) {
            return JSONObject()
                .put("ok", false)
                .put("abi", loadedAbi)
                .put("backendLoaded", false)
                .put("surfaceAttached", false)
                .put("contextActive", false)
                .put("rendererActive", false)
                .put("surfaceWidth", 0)
                .put("surfaceHeight", 0)
                .put("framesPresented", 0)
                .put("lastError", loadError ?: "lib${RENDERER_LIB_NAME}.so belum termuat.")
                .toString()
        }
        return try {
            nativeGetRendererStatus()
        } catch (t: Throwable) {
            JSONObject()
                .put("ok", false)
                .put("abi", loadedAbi)
                .put("backendLoaded", false)
                .put("surfaceAttached", false)
                .put("contextActive", false)
                .put("rendererActive", false)
                .put("surfaceWidth", 0)
                .put("surfaceHeight", 0)
                .put("framesPresented", 0)
                .put("lastError", "${t.javaClass.simpleName}: ${t.message ?: "JNI error"}")
                .toString()
        }
    }

    fun safeLoadRendererBackend(backendId: String, soPath: String): String {
        if (!rendererLoaded) return unavailableErrorJson("loadRendererBackend")
        return try {
            nativeLoadRendererBackend(backendId, soPath)
        } catch (t: Throwable) {
            errorJson("loadRendererBackend", t)
        }
    }

    fun safeUnloadRendererBackend() {
        if (!rendererLoaded) return
        runCatching { nativeUnloadRendererBackend() }
    }

    fun safeSwapBuffers(): Boolean {
        if (!rendererLoaded) return false
        return runCatching { nativeSwapBuffers() }.getOrDefault(false)
    }

    fun safeTestRenderFrame(): String {
        if (!rendererLoaded) return unavailableErrorJson("testRenderFrame")
        return try {
            nativeTestRenderFrame()
        } catch (t: Throwable) {
            errorJson("testRenderFrame", t)
        }
    }

    fun safeAttachSurface(surface: Surface, width: Int, height: Int): Boolean {
        if (!rendererLoaded) return false
        return runCatching { nativeAttachSurface(surface, width, height) }.getOrDefault(false)
    }

    fun safeResizeSurface(width: Int, height: Int) {
        if (!rendererLoaded) return
        runCatching { nativeResizeSurface(width, height) }
    }

    fun safeDetachSurface() {
        if (!rendererLoaded) return
        runCatching { nativeDetachSurface() }
    }

    fun safeTestJvmBoot(
        libjvmPath: String,
        javaHome: String,
        ldLibraryPath: String,
        jvmArgs: Array<String>
    ): String {
        if (!rendererLoaded) return unavailableErrorJson("testJvmBoot")
        return try {
            nativeTestJvmBoot(libjvmPath, javaHome, ldLibraryPath, jvmArgs)
        } catch (t: Throwable) {
            errorJson("testJvmBoot", t)
        }
    }

    fun safeLaunchMinecraft(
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
    ): String {
        if (!rendererLoaded) return unavailableErrorJson("launchMinecraft")
        return try {
            nativeLaunchMinecraft(
                instanceId = instanceId,
                versionId = versionId,
                libjvmPath = libjvmPath,
                javaHome = javaHome,
                ldLibraryPath = ldLibraryPath,
                gameDir = gameDir,
                mainClass = mainClass,
                classpath = classpath,
                nativesDir = nativesDir,
                lwjglLibname = lwjglLibname,
                openalLibname = openalLibname,
                jvmArgs = jvmArgs,
                gameArgs = gameArgs,
                envKeys = envKeys,
                envVals = envVals,
                width = width,
                height = height
            )
        } catch (t: Throwable) {
            errorJson("launchMinecraft", t)
        }
    }

    fun safeStopMinecraft(): Boolean {
        if (!rendererLoaded) return false
        return runCatching { nativeStopMinecraft() }.getOrDefault(false)
    }

    fun safeForceStopMinecraft(): Boolean {
        if (!rendererLoaded) return false
        return runCatching { nativeForceStopMinecraft() }.getOrDefault(false)
    }

    fun safeGetProcessStatus(): String {
        if (!rendererLoaded) {
            return JSONObject()
                .put("state", "idle")
                .put("pid", android.os.Process.myPid())
                .put("exitCode", -1)
                .put("crashDetected", false)
                .put("jvmAlive", false)
                .put("jvmEverCreated", false)
                .put("lastError", loadError ?: "lib${RENDERER_LIB_NAME}.so belum termuat.")
                .toString()
        }
        return try {
            nativeGetProcessStatus()
        } catch (t: Throwable) {
            JSONObject()
                .put("state", "crashed")
                .put("exitCode", -1)
                .put("crashDetected", true)
                .put("jvmAlive", false)
                .put("lastError", "${t.javaClass.simpleName}: ${t.message ?: "JNI error"}")
                .toString()
        }
    }

    fun safeReadProcessLogs(sinceLine: Long): String {
        if (!rendererLoaded) {
            return JSONObject()
                .put("nextLine", sinceLine)
                .put("logs", "")
                .put("error", loadError ?: "lib${RENDERER_LIB_NAME}.so belum termuat.")
                .toString()
        }
        return try {
            nativeReadProcessLogs(sinceLine)
        } catch (t: Throwable) {
            JSONObject()
                .put("nextLine", sinceLine)
                .put("logs", "")
                .put("error", "${t.javaClass.simpleName}: ${t.message ?: "JNI error"}")
                .toString()
        }
    }

    fun safeSendInputKey(glfwKeycode: Int, action: Int, mods: Int): Boolean {
        if (!rendererLoaded) return false
        return runCatching { nativeSendInputKey(glfwKeycode, action, mods) }.getOrDefault(false)
    }

    fun safeSendInputPointer(
        eventType: Int,
        code: Int,
        action: Int,
        x: Double,
        y: Double
    ): Boolean {
        if (!rendererLoaded) return false
        return runCatching { nativeSendInputPointer(eventType, code, action, x, y) }.getOrDefault(false)
    }

    private fun errorJson(action: String, err: Throwable): String =
        JSONObject()
            .put("ok", false)
            .put("started", false)
            .put("errorCode", if (err is UnsatisfiedLinkError) "JNI_LINK_ERROR" else "JNI_EXCEPTION")
            .put("abi", loadedAbi)
            .put("action", action)
            .put("error", "${err.javaClass.simpleName}: ${err.message ?: "unknown JNI error"}")
            .toString()
}
