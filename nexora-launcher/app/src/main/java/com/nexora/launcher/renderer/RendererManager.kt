package com.nexora.launcher.renderer

import com.nexora.launcher.bridge.NativeBridge
import com.nexora.launcher.javaengine.JavaCoreEngine
import org.json.JSONObject
import java.io.File

/**
 * Pure Java/Kotlin gateway for Nexora's 7 modular graphics renderer backends:
 * Krypton Wrapper, GL4ES, Kopper Zink, MobileGlues, VirGLRenderer,
 * Freedreno (Adreno / Turnip), and Panfrost (Mali).
 */
class RendererManager {

    fun listCatalog(): String = JavaCoreEngine.listRendererCatalog()

    fun probeHardwareCaps(): String =
        if (NativeBridge.isJavaEngineReady()) NativeBridge.nativeProbeGraphicsCaps()
        else """{"ok":false,"error":"libnexora_renderer.so not loaded"}"""

    fun installFromArchive(
        rendererId: String,
        archivePath: String,
        version: String,
        sourceUrl: String = ""
    ): String {
        val dir = File(JavaCoreEngine.requireBaseDir(), "renderers/$rendererId").apply { mkdirs() }
        val src = File(archivePath)
        if (!src.exists()) return JSONObject().put("ok", false).put("error", "Archive not found").toString()
        val dest = File(dir, src.name)
        src.copyTo(dest, overwrite = true)
        return JSONObject()
            .put("ok", true)
            .put("rendererId", rendererId)
            .put("version", version)
            .put("sourceUrl", sourceUrl)
            .put("path", dest.absolutePath)
            .toString()
    }

    fun verifyRenderer(rendererId: String): String {
        val dir = File(JavaCoreEngine.requireBaseDir(), "renderers/$rendererId")
        val libs = dir.listFiles { f -> f.extension == "so" }.orEmpty()
        return JSONObject()
            .put("ok", libs.isNotEmpty())
            .put("rendererId", rendererId)
            .put("libraryCount", libs.size)
            .toString()
    }

    fun removeRenderer(rendererId: String): String {
        val dir = File(JavaCoreEngine.requireBaseDir(), "renderers/$rendererId")
        val deleted = if (dir.exists()) dir.deleteRecursively() else false
        return JSONObject().put("ok", deleted).put("rendererId", rendererId).toString()
    }

    fun autoDetectBest(gpuCapsJson: String, mcVersion: String = "1.21.4", installedOnly: Boolean = false): String =
        JavaCoreEngine.autoDetectRenderer(gpuCapsJson, mcVersion, installedOnly)

    fun selectRenderer(
        rendererId: String,
        gpuCapsJson: String,
        mcVersion: String = "1.21.4",
        setAsDefault: Boolean = false
    ): String = JavaCoreEngine.selectRenderer(rendererId, gpuCapsJson, mcVersion, setAsDefault)

    fun loadBackendLibrary(rendererId: String, soPath: String): String {
        val loadJson = NativeBridge.nativeLoadRendererBackend(rendererId, soPath)
        val ok = loadJson.contains("\"ok\":true")
        JavaCoreEngine.markRendererLoaded(rendererId, ok)
        return loadJson
    }

    fun unloadBackendLibrary(rendererId: String) {
        NativeBridge.nativeUnloadRendererBackend()
        JavaCoreEngine.markRendererLoaded(rendererId, false)
    }

    fun testRenderFrame(): String = NativeBridge.nativeTestRenderFrame()
}
