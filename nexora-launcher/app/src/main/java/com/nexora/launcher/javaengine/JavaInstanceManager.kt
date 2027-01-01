package com.nexora.launcher.javaengine

import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.util.UUID

data class JavaInstance(
    val id: String,
    val name: String,
    val versionId: String,
    val modLoader: String,
    val modLoaderVersion: String?,
    val runtimeId: String,
    val rendererId: String,
    val maxMemoryMb: Int,
    val width: Int,
    val height: Int,
    val extraJvmArgs: String,
    val gameDir: File
) {
    val versionsDir: File get() = File(gameDir, "versions")
    val modsDir: File get() = File(gameDir, "mods")
    val resourcepacksDir: File get() = File(gameDir, "resourcepacks")
    val shaderpacksDir: File get() = File(gameDir, "shaderpacks")
    val configDir: File get() = File(gameDir, "config")
    val savesDir: File get() = File(gameDir, "saves")
    val screenshotsDir: File get() = File(gameDir, "screenshots")
    val logsDir: File get() = File(gameDir, "logs")
    val crashReportsDir: File get() = File(gameDir, "crash-reports")

    fun ensureDirectories() {
        listOf(
            gameDir,
            versionsDir,
            modsDir,
            resourcepacksDir,
            shaderpacksDir,
            configDir,
            savesDir,
            screenshotsDir,
            logsDir,
            crashReportsDir
        ).forEach { it.mkdirs() }
    }
}

/**
 * Pure Kotlin/Java Instance Manager isolating every Minecraft profile into:
 * versions/, mods/, resourcepacks/, shaderpacks/, config/, saves/, screenshots/
 * plus logs/ and crash-reports/.
 */
class JavaInstanceManager(private val instancesRoot: File) {

    private val indexFile = File(instancesRoot, "instances.json")

    init {
        instancesRoot.mkdirs()
    }

    fun listInstances(): List<JavaInstance> {
        if (!indexFile.exists()) return emptyList()
        return runCatching {
            val arr = JSONArray(indexFile.readText())
            (0 until arr.length()).mapNotNull { i ->
                val o = arr.optJSONObject(i) ?: return@mapNotNull null
                fromJson(o)
            }
        }.getOrDefault(emptyList())
    }

    fun getInstance(id: String): JavaInstance? =
        listInstances().firstOrNull { it.id == id }

    fun createInstance(
        name: String,
        versionId: String,
        modLoader: String = "vanilla",
        modLoaderVersion: String? = null,
        runtimeId: String = "auto",
        rendererId: String = "auto",
        maxMemoryMb: Int = 2048,
        width: Int = 1280,
        height: Int = 720,
        extraJvmArgs: String = ""
    ): JavaInstance {
        val id = "inst_${UUID.randomUUID().toString().replace("-", "").take(12)}"
        val safeGameDir = resolveSafeInstanceGameDir(id)
        val inst = JavaInstance(
            id = id,
            name = name.trim().take(48),
            versionId = versionId.trim(),
            modLoader = normalizeLoader(modLoader),
            modLoaderVersion = modLoaderVersion?.takeIf { it.isNotBlank() && modLoader != "vanilla" },
            runtimeId = runtimeId,
            rendererId = rendererId,
            maxMemoryMb = maxMemoryMb.coerceIn(512, 8192),
            width = width.coerceIn(640, 3840),
            height = height.coerceIn(360, 2160),
            extraJvmArgs = extraJvmArgs.take(300),
            gameDir = safeGameDir
        )
        inst.ensureDirectories()
        val updated = listOf(inst) + listInstances()
        writeInstances(updated)
        return inst
    }

    fun updateInstance(id: String, updater: (JavaInstance) -> JavaInstance): JavaInstance? {
        val current = listInstances()
        val idx = current.indexOfFirst { it.id == id }
        if (idx < 0) return null
        val updatedItem = updater(current[idx])
        updatedItem.ensureDirectories()
        val mutable = current.toMutableList()
        mutable[idx] = updatedItem
        writeInstances(mutable)
        return updatedItem
    }

    fun duplicateInstance(id: String, newName: String? = null): JavaInstance? {
        val src = getInstance(id) ?: return null
        val copy = createInstance(
            name = newName?.ifBlank { null } ?: "${src.name} (Copy)",
            versionId = src.versionId,
            modLoader = src.modLoader,
            modLoaderVersion = src.modLoaderVersion,
            runtimeId = src.runtimeId,
            rendererId = src.rendererId,
            maxMemoryMb = src.maxMemoryMb,
            width = src.width,
            height = src.height,
            extraJvmArgs = src.extraJvmArgs
        )
        listOf("mods", "resourcepacks", "shaderpacks", "config").forEach { folder ->
            val fromDir = File(src.gameDir, folder)
            val toDir = File(copy.gameDir, folder)
            if (fromDir.exists()) {
                fromDir.copyRecursively(toDir, overwrite = true)
            }
        }
        return copy
    }

    fun deleteInstance(id: String): Boolean {
        val current = listInstances()
        val remaining = current.filterNot { it.id == id }
        if (remaining.size == current.size) return false
        writeInstances(remaining)
        val dir = File(instancesRoot, id).canonicalFile
        val root = instancesRoot.canonicalFile
        if (dir.path.startsWith(root.path + File.separator) && dir.exists()) {
            dir.deleteRecursively()
        }
        return true
    }

    private fun resolveSafeInstanceGameDir(id: String): File {
        require(id.matches(Regex("^[a-zA-Z0-9_-]{6,64}$"))) { "Invalid instance ID" }
        val base = File(instancesRoot, "$id/game").canonicalFile
        val root = instancesRoot.canonicalFile
        require(base.path.startsWith(root.path + File.separator)) { "Path traversal blocked" }
        return base
    }

    private fun normalizeLoader(raw: String): String = when (raw.lowercase()) {
        "fabric", "forge", "neoforge", "quilt", "optifine" -> raw.lowercase()
        else -> "vanilla"
    }

    private fun writeInstances(list: List<JavaInstance>) {
        val arr = JSONArray()
        list.forEach { arr.put(toJson(it)) }
        val tmp = File(instancesRoot, "instances.json.tmp")
        tmp.writeText(arr.toString(2))
        tmp.renameTo(indexFile)
    }

    private fun toJson(inst: JavaInstance): JSONObject = JSONObject()
        .put("id", inst.id)
        .put("name", inst.name)
        .put("versionId", inst.versionId)
        .put("modLoader", inst.modLoader)
        .put("modLoaderVersion", inst.modLoaderVersion ?: JSONObject.NULL)
        .put("runtimeId", inst.runtimeId)
        .put("rendererId", inst.rendererId)
        .put("maxMemoryMb", inst.maxMemoryMb)
        .put("width", inst.width)
        .put("height", inst.height)
        .put("extraJvmArgs", inst.extraJvmArgs)
        .put("gameDir", inst.gameDir.absolutePath)

    private fun fromJson(o: JSONObject): JavaInstance {
        val id = o.getString("id")
        val gameDir = File(o.optString("gameDir", File(instancesRoot, "$id/game").absolutePath))
        return JavaInstance(
            id = id,
            name = o.optString("name", id),
            versionId = o.optString("versionId", ""),
            modLoader = normalizeLoader(o.optString("modLoader", "vanilla")),
            modLoaderVersion = if (o.isNull("modLoaderVersion")) null else o.optString("modLoaderVersion"),
            runtimeId = o.optString("runtimeId", "auto"),
            rendererId = o.optString("rendererId", "auto"),
            maxMemoryMb = o.optInt("maxMemoryMb", 2048).coerceIn(512, 8192),
            width = o.optInt("width", 1280).coerceIn(640, 3840),
            height = o.optInt("height", 720).coerceIn(360, 2160),
            extraJvmArgs = o.optString("extraJvmArgs", ""),
            gameDir = gameDir
        )
    }
}
