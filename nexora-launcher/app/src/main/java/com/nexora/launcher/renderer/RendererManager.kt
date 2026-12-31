package com.nexora.launcher.renderer

import com.nexora.launcher.bridge.NativeBridge
import com.nexora.launcher.javaengine.JavaCoreEngine
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.io.RandomAccessFile

/**
 * Gateway for Nexora's 7 modular graphics renderer backends:
 * Krypton Wrapper, GL4ES, Kopper Zink, MobileGlues, VirGLRenderer,
 * Freedreno (Adreno / Turnip), and Panfrost (Mali).
 *
 * Guarantees:
 * - Validates ELF32/ELF64 shared-object header & ABI before loading any .so.
 * - Rejects path traversal when installing renderer archives.
 * - Never reports a renderer as active unless EGL context + surface + swapped frame succeed.
 * - Never promises universal GPU compatibility without on-device testing.
 */
class RendererManager {

    private fun currentAbi(): String = JavaCoreEngine.targetAbi()

    private fun validateElfForAbi(file: File, targetAbi: String): Pair<Boolean, String> {
        if (!file.exists() || !file.isFile) {
            return false to "File not found: ${file.absolutePath}"
        }
        if (file.length() < 64L) {
            return false to "File truncated (<64 bytes): ${file.name}"
        }
        val hdr = ByteArray(20)
        return try {
            RandomAccessFile(file, "r").use { raf ->
                val read = raf.read(hdr)
                if (read < 20) return false to "Failed to read ELF header: ${file.name}"
            }
            if (hdr[0] != 0x7f.toByte() || hdr[1] != 'E'.code.toByte() ||
                hdr[2] != 'L'.code.toByte() || hdr[3] != 'F'.code.toByte()
            ) {
                return false to "Not a valid ELF shared library: ${file.name}"
            }
            val elfClass = hdr[4].toInt() and 0xFF
            val elfData = hdr[5].toInt() and 0xFF
            if (elfData != 1) {
                return false to "Unsupported ELF endianness (expected little-endian): ${file.name}"
            }
            val eType = (hdr[16].toInt() and 0xFF) or ((hdr[17].toInt() and 0xFF) shl 8)
            val eMachine = (hdr[18].toInt() and 0xFF) or ((hdr[19].toInt() and 0xFF) shl 8)
            if (eType != 3) {
                return false to "ELF is not a shared object (ET_DYN): ${file.name}"
            }
            when (targetAbi) {
                "arm64-v8a" -> if (elfClass == 2 && eMachine == 183) {
                    true to "OK (ELF64 EM_AARCH64)"
                } else {
                    false to "ABI mismatch for arm64-v8a: class=$elfClass machine=$eMachine"
                }
                "armeabi-v7a" -> if (elfClass == 1 && eMachine == 40) {
                    true to "OK (ELF32 EM_ARM)"
                } else {
                    false to "ABI mismatch for armeabi-v7a: class=$elfClass machine=$eMachine"
                }
                else -> false to "Unsupported target ABI: $targetAbi"
            }
        } catch (t: Throwable) {
            false to "ELF validation error: ${t.message ?: t.javaClass.simpleName}"
        }
    }

    fun listCatalog(): String = JavaCoreEngine.listRendererCatalog()

    fun probeHardwareCaps(): String = NativeBridge.safeProbeGraphicsCaps()

    fun getActiveStatus(): String = NativeBridge.safeGetRendererStatus()

    fun isSurfaceReady(): Boolean {
        val status = runCatching { JSONObject(NativeBridge.safeGetRendererStatus()) }.getOrNull()
            ?: return false
        return status.optBoolean("surfaceAttached", false) &&
            status.optBoolean("contextActive", false)
    }

    fun isRendererActive(): Boolean {
        val status = runCatching { JSONObject(NativeBridge.safeGetRendererStatus()) }.getOrNull()
            ?: return false
        return status.optBoolean("rendererActive", false)
    }

    fun installFromArchive(
        rendererId: String,
        archivePath: String,
        version: String,
        sourceUrl: String = ""
    ): String {
        val safeId = rendererId.replace(Regex("[^a-zA-Z0-9_-]"), "")
        if (safeId.isBlank()) {
            return JSONObject().put("ok", false).put("error", "Invalid renderer id").toString()
        }
        val dir = File(JavaCoreEngine.requireInternalDir(), "renderers/$safeId").apply { mkdirs() }
        val src = File(archivePath)
        if (!src.exists() || !src.isFile) {
            return JSONObject().put("ok", false).put("error", "Renderer file not found").toString()
        }
        val destName = File(src.name).name
        val dest = File(dir, destName).canonicalFile
        val canonicalDir = dir.canonicalFile
        if (!dest.path.startsWith(canonicalDir.path + File.separator)) {
            return JSONObject().put("ok", false).put("error", "Rejected path traversal destination").toString()
        }
        if (dest.extension.equals("so", ignoreCase = true)) {
            val (elfOk, elfMsg) = validateElfForAbi(src, currentAbi())
            if (!elfOk) {
                return JSONObject()
                    .put("ok", false)
                    .put("rendererId", safeId)
                    .put("abi", currentAbi())
                    .put("error", elfMsg)
                    .toString()
            }
        }
        src.copyTo(dest, overwrite = true)
        return JSONObject()
            .put("ok", true)
            .put("rendererId", safeId)
            .put("version", version)
            .put("sourceUrl", sourceUrl)
            .put("abi", currentAbi())
            .put("rendererActive", false)
            .put("path", dest.absolutePath)
            .toString()
    }

    fun verifyRenderer(rendererId: String): String {
        val abi = currentAbi()
        val dir = File(JavaCoreEngine.requireInternalDir(), "renderers/$rendererId")
        val libs = dir.listFiles { f -> f.isFile && f.extension.equals("so", ignoreCase = true) }.orEmpty()
        val valid = JSONArray()
        val invalid = JSONArray()
        for (lib in libs) {
            val (ok, msg) = validateElfForAbi(lib, abi)
            val item = JSONObject().put("name", lib.name).put("path", lib.absolutePath).put("detail", msg)
            if (ok) valid.put(item) else invalid.put(item)
        }
        return JSONObject()
            .put("ok", valid.length() > 0 && invalid.length() == 0)
            .put("rendererId", rendererId)
            .put("abi", abi)
            .put("libraryCount", libs.size)
            .put("validCount", valid.length())
            .put("invalidCount", invalid.length())
            .put("validLibraries", valid)
            .put("invalidLibraries", invalid)
            .put("rendererActive", isRendererActive())
            .toString()
    }

    fun removeRenderer(rendererId: String): String {
        unloadBackendLibrary(rendererId)
        val dir = File(JavaCoreEngine.requireInternalDir(), "renderers/$rendererId")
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
        val abi = currentAbi()
        val libFile = File(soPath)
        val (elfOk, elfMsg) = validateElfForAbi(libFile, abi)
        if (!elfOk) {
            JavaCoreEngine.markRendererLoaded(rendererId, false)
            return JSONObject()
                .put("ok", false)
                .put("rendererId", rendererId)
                .put("abi", abi)
                .put("libraryLoaded", false)
                .put("rendererActive", false)
                .put("error", elfMsg)
                .toString()
        }

        val loadJson = NativeBridge.safeLoadRendererBackend(rendererId, soPath)
        val loadObj = runCatching { JSONObject(loadJson) }.getOrNull()
        val libraryLoaded = loadObj?.optBoolean("ok", false) ?: false
        val statusObj = runCatching { JSONObject(NativeBridge.safeGetRendererStatus()) }.getOrNull()
        val rendererActive = statusObj?.optBoolean("rendererActive", false) ?: false

        // Track library load honestly; do not conflate dlopen() with active EGL frame rendering.
        JavaCoreEngine.markRendererLoaded(rendererId, libraryLoaded)

        return JSONObject()
            .put("ok", libraryLoaded)
            .put("rendererId", rendererId)
            .put("abi", abi)
            .put("libraryLoaded", libraryLoaded)
            .put("rendererActive", rendererActive)
            .put("surfaceAttached", statusObj?.optBoolean("surfaceAttached", false) ?: false)
            .put("contextActive", statusObj?.optBoolean("contextActive", false) ?: false)
            .put("error", loadObj?.optString("error", "").orEmpty())
            .toString()
    }

    fun unloadBackendLibrary(rendererId: String) {
        NativeBridge.safeUnloadRendererBackend()
        JavaCoreEngine.markRendererLoaded(rendererId, false)
    }

    fun testRenderFrame(): String = NativeBridge.safeTestRenderFrame()
}
