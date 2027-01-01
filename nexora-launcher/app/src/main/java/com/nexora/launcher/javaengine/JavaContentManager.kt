package com.nexora.launcher.javaengine

import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.io.FileOutputStream
import java.util.zip.ZipEntry
import java.util.zip.ZipFile
import java.util.zip.ZipOutputStream

/**
 * Pure Java/Kotlin per-instance content manager for:
 * - Mods (.jar: fabric.mod.json, quilt.mod.json, mods.toml, neoforge.mods.toml)
 * - Resource Packs (.zip: pack.mcmeta, options.txt ordering, backup/restore)
 * - Shader Packs (.zip: shaders/, iris.properties, optionsshaders.txt)
 * - Modpacks (.mrpack / CurseForge manifest.json with Zip-Slip canonical path validation)
 */
object JavaContentManager {

    private fun safeChild(dir: File, rawName: String): File {
        require(rawName.isNotBlank() && !rawName.contains('/') && !rawName.contains('\\') && !rawName.contains("..")) {
            "Unsafe file name rejected: $rawName"
        }
        val dirCanon = dir.canonicalFile
        val target = File(dirCanon, rawName).canonicalFile
        require(target.path.startsWith(dirCanon.path + File.separator)) {
            "Path traversal blocked for: $rawName"
        }
        return target
    }

    // ---- Mods ----

    fun scanMods(instanceGameDir: String): String {
        val modsDir = File(instanceGameDir, "mods").apply { mkdirs() }
        val arr = JSONArray()
        modsDir.listFiles()?.sortedBy { it.name.lowercase() }?.forEach { f ->
            val lower = f.name.lowercase()
            if (!lower.endsWith(".jar") && !lower.endsWith(".jar.disabled")) return@forEach
            val enabled = !lower.endsWith(".disabled")
            var loaderMeta = "unknown"
            runCatching {
                ZipFile(f).use { zf ->
                    loaderMeta = when {
                        zf.getEntry("fabric.mod.json") != null -> "fabric"
                        zf.getEntry("quilt.mod.json") != null -> "quilt"
                        zf.getEntry("META-INF/neoforge.mods.toml") != null -> "neoforge"
                        zf.getEntry("META-INF/mods.toml") != null -> "forge"
                        else -> "unknown"
                    }
                }
            }
            arr.put(
                JSONObject()
                    .put("fileName", f.name)
                    .put("enabled", enabled)
                    .put("loader", loaderMeta)
                    .put("sizeBytes", f.length())
            )
        }
        return JSONObject().put("ok", true).put("mods", arr).toString()
    }

    fun importModJar(instanceGameDir: String, sourceJarPath: String): String {
        val src = File(sourceJarPath)
        require(src.exists() && src.isFile && src.name.lowercase().endsWith(".jar")) {
            "Source mod file must be an existing .jar"
        }
        val modsDir = File(instanceGameDir, "mods").apply { mkdirs() }
        val dest = safeChild(modsDir, src.name)
        src.copyTo(dest, overwrite = true)
        return JSONObject().put("ok", true).put("fileName", dest.name).put("path", dest.absolutePath).toString()
    }

    fun setModEnabled(instanceGameDir: String, fileName: String, enabled: Boolean): String {
        val modsDir = File(instanceGameDir, "mods").apply { mkdirs() }
        val current = safeChild(modsDir, fileName)
        if (!current.exists()) {
            return JSONObject().put("ok", false).put("error", "Mod not found: $fileName").toString()
        }
        val baseName = fileName.removeSuffix(".disabled")
        val targetName = if (enabled) baseName else "$baseName.disabled"
        val target = safeChild(modsDir, targetName)
        val ok = if (current == target) true else current.renameTo(target)
        return JSONObject().put("ok", ok).put("fileName", target.name).put("enabled", enabled).toString()
    }

    fun removeMod(instanceGameDir: String, fileName: String): Boolean =
        runCatching { safeChild(File(instanceGameDir, "mods"), fileName).delete() }.getOrDefault(false)

    fun analyzeMods(instanceGameDir: String, loaderType: String, mcVersion: String): String {
        val scanned = JSONObject(scanMods(instanceGameDir)).optJSONArray("mods") ?: JSONArray()
        val warnings = JSONArray()
        for (i in 0 until scanned.length()) {
            val m = scanned.getJSONObject(i)
            val modLoader = m.optString("loader")
            if (m.optBoolean("enabled") && modLoader != "unknown" &&
                loaderType != "vanilla" && modLoader != loaderType
            ) {
                warnings.put("Mod ${m.optString("fileName")} targets '$modLoader' but instance uses '$loaderType'")
            }
        }
        return JSONObject()
            .put("ok", true)
            .put("loader", loaderType)
            .put("mcVersion", mcVersion)
            .put("modCount", scanned.length())
            .put("warnings", warnings)
            .toString()
    }

    fun createZipBackup(sourceDir: File, backupDir: File, prefix: String): String {
        backupDir.mkdirs()
        val backupFile = File(backupDir, "${prefix}_${System.currentTimeMillis()}.zip")
        ZipOutputStream(FileOutputStream(backupFile)).use { zos ->
            sourceDir.listFiles()?.filter { it.isFile }?.forEach { file ->
                zos.putNextEntry(ZipEntry(file.name))
                file.inputStream().use { it.copyTo(zos) }
                zos.closeEntry()
            }
        }
        return JSONObject().put("ok", true).put("backupFile", backupFile.name).put("sizeBytes", backupFile.length()).toString()
    }

    fun listBackups(backupDir: File): String {
        val arr = JSONArray()
        backupDir.listFiles { f -> f.extension.equals("zip", true) }
            ?.sortedByDescending { it.lastModified() }
            ?.forEach { arr.put(JSONObject().put("fileName", it.name).put("sizeBytes", it.length())) }
        return JSONObject().put("ok", true).put("backups", arr).toString()
    }

    fun restoreZipBackup(backupDir: File, targetDir: File, backupFileName: String): String {
        val backup = safeChild(backupDir, backupFileName)
        if (!backup.exists()) return JSONObject().put("ok", false).put("error", "Backup not found").toString()
        targetDir.mkdirs()
        val targetCanon = targetDir.canonicalFile
        ZipFile(backup).use { zf ->
            val entries = zf.entries()
            while (entries.hasMoreElements()) {
                val entry = entries.nextElement()
                if (entry.isDirectory) continue
                val dest = File(targetCanon, File(entry.name).name).canonicalFile
                if (!dest.path.startsWith(targetCanon.path + File.separator)) continue
                zf.getInputStream(entry).use { input ->
                    FileOutputStream(dest).use { out -> input.copyTo(out) }
                }
            }
        }
        return JSONObject().put("ok", true).put("restored", backupFileName).toString()
    }

    // ---- Resource Packs ----

    fun scanResourcePacks(instanceGameDir: String): String {
        val dir = File(instanceGameDir, "resourcepacks").apply { mkdirs() }
        val arr = JSONArray()
        dir.listFiles { f -> f.extension.equals("zip", true) }
            ?.sortedBy { it.name.lowercase() }
            ?.forEach { f ->
                var hasMeta = false
                var packFormat = -1
                runCatching {
                    ZipFile(f).use { zf ->
                        val entry = zf.getEntry("pack.mcmeta")
                        if (entry != null) {
                            hasMeta = true
                            val text = zf.getInputStream(entry).bufferedReader().use { it.readText() }
                            packFormat = JSONObject(text).optJSONObject("pack")?.optInt("pack_format", -1) ?: -1
                        }
                    }
                }
                arr.put(
                    JSONObject()
                        .put("fileName", f.name)
                        .put("valid", hasMeta)
                        .put("packFormat", packFormat)
                        .put("sizeBytes", f.length())
                )
            }
        return JSONObject().put("ok", true).put("resourcePacks", arr).toString()
    }

    fun importZipToDir(sourceZipPath: String, targetDir: File): String {
        val src = File(sourceZipPath)
        require(src.exists() && src.isFile && src.extension.equals("zip", true)) {
            "Source file must be an existing .zip archive"
        }
        targetDir.mkdirs()
        val dest = safeChild(targetDir, src.name)
        src.copyTo(dest, overwrite = true)
        return JSONObject().put("ok", true).put("fileName", dest.name).put("path", dest.absolutePath).toString()
    }

    fun sortResourcePacks(instanceGameDir: String, orderedFilesJson: String): String {
        val ordered = JSONArray(orderedFilesJson)
        val formatted = (0 until ordered.length()).joinToString(",") { "\"file/${ordered.getString(it)}\"" }
        val optionsFile = File(instanceGameDir, "options.txt")
        val lines = if (optionsFile.exists()) optionsFile.readLines().toMutableList() else mutableListOf()
        val idx = lines.indexOfFirst { it.startsWith("resourcePacks:") }
        val line = "resourcePacks:[$formatted]"
        if (idx >= 0) lines[idx] = line else lines.add(line)
        JavaCoreEngine.atomicWrite(optionsFile, lines.joinToString("\n") + "\n")
        return JSONObject().put("ok", true).put("resourcePacks", ordered).toString()
    }

    fun setResourcePackEnabled(instanceGameDir: String, fileName: String, enabled: Boolean): String {
        val optionsFile = File(instanceGameDir, "options.txt")
        val lines = if (optionsFile.exists()) optionsFile.readLines().toMutableList() else mutableListOf()
        val currentLine = lines.firstOrNull { it.startsWith("resourcePacks:") } ?: "resourcePacks:[]"
        val rawList = currentLine.substringAfter('[').substringBefore(']')
        val items = rawList.split(',')
            .map { it.trim().removeSurrounding("\"") }
            .filter { it.isNotBlank() }
            .toMutableList()
        val key = "file/$fileName"
        if (enabled && !items.contains(key)) items.add(key)
        if (!enabled) items.remove(key)
        val next = JSONArray()
        items.forEach { next.put(it.removePrefix("file/")) }
        return sortResourcePacks(instanceGameDir, next.toString())
    }

    fun removeFromDir(dir: File, fileName: String): Boolean =
        runCatching { safeChild(dir, fileName).delete() }.getOrDefault(false)

    // ---- Shaders ----

    private val shaderExtensions = listOf(".vsh", ".fsh", ".gsh", ".csh", ".glsl")

    fun validateShaderZip(zipFile: File): JSONObject {
        if (!zipFile.exists() || !zipFile.isFile || zipFile.length() == 0L) {
            return JSONObject().put("valid", false).put("reason", "File shader kosong atau tidak ditemukan.")
        }
        var hasShadersDir = false
        var hasProperties = false
        var hasShaderCode = false
        var vsh = 0
        var fsh = 0
        var gsh = 0
        var csh = 0
        return runCatching {
            ZipFile(zipFile).use { zf ->
                val entries = zf.entries()
                while (entries.hasMoreElements()) {
                    val entry = entries.nextElement()
                    val norm = entry.name.replace('\\', '/')
                    val lower = norm.lowercase()
                    val isInsideShaders = lower.startsWith("shaders/") || lower.contains("/shaders/")
                    if (isInsideShaders) {
                        hasShadersDir = true
                        if (!entry.isDirectory) {
                            if (lower == "shaders/shaders.properties" || lower.endsWith("/shaders.properties")) {
                                hasProperties = true
                                hasShaderCode = true
                            } else if (shaderExtensions.any { lower.endsWith(it) }) {
                                hasShaderCode = true
                            }
                        }
                    }
                    if (!entry.isDirectory) {
                        when {
                            lower.endsWith(".vsh") -> vsh++
                            lower.endsWith(".fsh") -> fsh++
                            lower.endsWith(".gsh") -> gsh++
                            lower.endsWith(".csh") -> csh++
                        }
                    }
                }
            }
            val valid = hasShadersDir && hasShaderCode
            val reason = when {
                !hasShadersDir -> "Arsip .zip bukan shader pack Minecraft Java: folder shaders/ tidak ditemukan."
                !hasShaderCode -> "Folder shaders/ tidak berisi shaders.properties maupun file shader (.vsh/.fsh/.gsh/.csh/.glsl)."
                else -> ""
            }
            JSONObject()
                .put("valid", valid)
                .put("hasProperties", hasProperties)
                .put("reason", reason)
                .put("stageCounts", JSONObject().put("vsh", vsh).put("fsh", fsh).put("gsh", gsh).put("csh", csh))
        }.getOrElse {
            JSONObject().put("valid", false).put("reason", "File bukan arsip .zip yang valid atau arsip rusak.")
        }
    }

    fun importShaderZip(sourceZipPath: String, targetDir: File, overrideFileName: String = ""): String {
        val src = File(sourceZipPath)
        val rawName = overrideFileName.ifBlank { src.name }
        require(src.exists() && src.isFile && rawName.lowercase().endsWith(".zip")) {
            "File shader harus berupa arsip .zip yang valid."
        }
        val check = validateShaderZip(src)
        require(check.optBoolean("valid", false)) {
            check.optString("reason", "Struktur arsip shader .zip tidak valid.")
        }
        targetDir.mkdirs()
        val dest = safeChild(targetDir, rawName)
        if (src.canonicalFile != dest.canonicalFile) {
            src.copyTo(dest, overwrite = true)
        }
        return JSONObject().put("ok", true).put("fileName", dest.name).put("path", dest.absolutePath).toString()
    }

    fun detectShaderLoaders(instanceGameDir: String, instanceModLoader: String): JSONObject {
        val modsDir = File(instanceGameDir, "mods")
        var hasIris = false
        var hasOculus = false
        var hasSodium = false
        var hasEmbeddium = false
        var hasOptiFine = instanceModLoader.equals("optifine", ignoreCase = true)
        modsDir.listFiles()?.forEach { f ->
            val lower = f.name.lowercase()
            if (!lower.endsWith(".jar")) return@forEach
            if (lower.contains("iris")) hasIris = true
            if (lower.contains("oculus")) hasOculus = true
            if (lower.contains("sodium")) hasSodium = true
            if (lower.contains("embeddium") || lower.contains("rubidium")) hasEmbeddium = true
            if (lower.contains("optifine") || lower.contains("optifabric")) hasOptiFine = true
        }
        val activeIrisOrOculus = hasIris || hasOculus
        val exactLoader = when {
            activeIrisOrOculus && hasOptiFine -> "conflict"
            hasIris -> "iris"
            hasOculus -> "oculus"
            hasOptiFine -> "optifine"
            else -> "none"
        }
        val label = when (exactLoader) {
            "conflict" -> if (hasOculus) "Konflik (Oculus + OptiFine)" else "Konflik (Iris + OptiFine)"
            "iris" -> if (hasSodium) "Iris Shaders + Sodium" else "Iris Shaders"
            "oculus" -> if (hasEmbeddium) "Oculus + Embeddium" else "Oculus"
            "optifine" -> "OptiFine"
            else -> "Belum ada shader loader"
        }
        val canActivate = exactLoader != "none" && exactLoader != "conflict" && !(hasOptiFine && (hasSodium || hasEmbeddium))
        return JSONObject()
            .put("detectedLoader", if (exactLoader == "oculus") "iris" else exactLoader)
            .put("exactLoader", exactLoader)
            .put("detectedLoaderLabel", label)
            .put("hasIris", hasIris)
            .put("hasOculus", hasOculus)
            .put("hasSodium", hasSodium)
            .put("hasEmbeddium", hasEmbeddium)
            .put("hasOptiFine", hasOptiFine)
            .put("canActivateShaders", canActivate)
    }

    fun scanShaders(instanceGameDir: String): String {
        val dir = File(instanceGameDir, "shaderpacks").apply { mkdirs() }
        val cfg = JSONObject(readShaderConfig(instanceGameDir))
        val activeName = cfg.optString("activeShader", "")
        val shadersEnabled = cfg.optBoolean("shadersEnabled", false)
        val arr = JSONArray()
        dir.listFiles { f ->
            val lower = f.name.lowercase()
            f.isFile && (lower.endsWith(".zip") || lower.endsWith(".zip.disabled"))
        }?.sortedBy { it.name.lowercase() }?.forEach { f ->
            val isDisabled = f.name.lowercase().endsWith(".zip.disabled")
            val canonical = f.name.removeSuffix(".disabled")
            val v = validateShaderZip(f)
            val cfgFile = File(dir, "$canonical.txt")
            arr.put(
                JSONObject()
                    .put("fileName", f.name)
                    .put("canonicalName", canonical)
                    .put("enabled", !isDisabled)
                    .put("active", shadersEnabled && !isDisabled && activeName == canonical)
                    .put("valid", v.optBoolean("valid", false))
                    .put("validStructure", v.optBoolean("valid", false))
                    .put("hasProperties", v.optBoolean("hasProperties", false))
                    .put("stageCounts", v.optJSONObject("stageCounts") ?: JSONObject().put("vsh", 0).put("fsh", 0).put("gsh", 0).put("csh", 0))
                    .put("sizeBytes", f.length())
                    .put("hasConfigFile", cfgFile.exists())
                    .put("configFilePath", cfgFile.absolutePath)
                    .put("profiles", JSONArray())
                    .put("optionKeys", JSONArray())
                    .put("currentOverrides", JSONObject())
            )
        }
        return JSONObject().put("ok", true).put("shaders", arr).put("config", cfg).toString()
    }

    fun applyShaderConfig(
        instanceGameDir: String,
        shaderFileName: String,
        enabled: Boolean,
        irisOverridesJson: String,
        optifineOverridesJson: String
    ): String {
        val cleanName = shaderFileName.trim().removeSuffix(".disabled")
        val configDir = File(instanceGameDir, "config").apply { mkdirs() }
        val irisContent = if (enabled && cleanName.isNotBlank()) {
            "shaderPack=$cleanName\nenableShaders=true\n"
        } else {
            "shaderPack=$cleanName\nenableShaders=false\n"
        }
        JavaCoreEngine.atomicWrite(File(configDir, "iris.properties"), irisContent)
        val optiContent = "shaderPack=${if (enabled && cleanName.isNotBlank()) cleanName else "OFF"}\n"
        JavaCoreEngine.atomicWrite(File(instanceGameDir, "optionsshaders.txt"), optiContent)
        if (cleanName.isNotBlank() && irisOverridesJson.isNotBlank() && irisOverridesJson != "{}") {
            JavaCoreEngine.atomicWrite(File(instanceGameDir, "shaderpacks/$cleanName.iris.json"), irisOverridesJson)
        }
        if (cleanName.isNotBlank() && optifineOverridesJson.isNotBlank() && optifineOverridesJson != "{}") {
            JavaCoreEngine.atomicWrite(File(instanceGameDir, "shaderpacks/$cleanName.txt"), optifineOverridesJson)
        }
        return JSONObject().put("ok", true).put("shaderPack", cleanName).put("enabled", enabled).toString()
    }

    fun readShaderConfig(instanceGameDir: String): String {
        val irisFile = File(instanceGameDir, "config/iris.properties")
        val optiFile = File(instanceGameDir, "optionsshaders.txt")
        val irisSettings = JSONObject()
        val optiSettings = JSONObject()
        if (irisFile.exists()) {
            irisFile.readLines(Charsets.UTF_8).forEach { line ->
                val idx = line.indexOf('=')
                if (idx > 0 && !line.trimStart().startsWith("#")) {
                    irisSettings.put(line.substring(0, idx).trim(), line.substring(idx + 1).trim())
                }
            }
        }
        if (optiFile.exists()) {
            optiFile.readLines(Charsets.UTF_8).forEach { line ->
                val idx = line.indexOf('=')
                if (idx > 0 && !line.trimStart().startsWith("#")) {
                    optiSettings.put(line.substring(0, idx).trim(), line.substring(idx + 1).trim())
                }
            }
        }
        val candidate = irisSettings.optString("shaderPack").ifBlank { optiSettings.optString("shaderPack") }
        val activeShader = if (candidate.isBlank() || candidate == "OFF" || candidate == "(internal)") "" else candidate
        val shadersEnabled = if (irisSettings.has("enableShaders")) {
            irisSettings.optString("enableShaders") == "true"
        } else {
            activeShader.isNotBlank()
        }
        return JSONObject()
            .put("ok", true)
            .put("activeShader", if (activeShader.isBlank()) JSONObject.NULL else activeShader)
            .put("shadersEnabled", shadersEnabled)
            .put("irisPropertiesPath", irisFile.absolutePath)
            .put("optifinePropertiesPath", optiFile.absolutePath)
            .put("irisSettings", irisSettings)
            .put("optifineSettings", optiSettings)
            .put("irisProperties", if (irisFile.exists()) irisFile.readText(Charsets.UTF_8) else "")
            .toString()
    }

    // ---- Modpacks ----

    fun inspectModpackArchive(archivePath: String): String {
        val file = File(archivePath)
        if (!file.exists()) return JSONObject().put("ok", false).put("error", "Archive not found").toString()
        ZipFile(file).use { zf ->
            val mr = zf.getEntry("modrinth.index.json")
            if (mr != null) {
                val json = zf.getInputStream(mr).bufferedReader().use { it.readText() }
                return JSONObject().put("ok", true).put("format", "modrinth").put("manifest", JSONObject(json)).toString()
            }
            val cf = zf.getEntry("manifest.json")
            if (cf != null) {
                val json = zf.getInputStream(cf).bufferedReader().use { it.readText() }
                return JSONObject().put("ok", true).put("format", "curseforge").put("manifest", JSONObject(json)).toString()
            }
        }
        return JSONObject().put("ok", false).put("error", "Unsupported modpack archive (missing modrinth.index.json or manifest.json)").toString()
    }

    fun extractModpackOverrides(archivePath: String, targetGameDir: String): String {
        val archive = File(archivePath)
        val targetCanon = File(targetGameDir).apply { mkdirs() }.canonicalFile
        var extracted = 0
        ZipFile(archive).use { zf ->
            val entries = zf.entries()
            while (entries.hasMoreElements()) {
                val entry = entries.nextElement()
                if (entry.isDirectory) continue
                val rel = when {
                    entry.name.startsWith("overrides/") -> entry.name.removePrefix("overrides/")
                    entry.name.startsWith("client-overrides/") -> entry.name.removePrefix("client-overrides/")
                    else -> continue
                }
                if (rel.isBlank() || rel.contains("..")) continue
                val dest = File(targetCanon, rel).canonicalFile
                if (!dest.path.startsWith(targetCanon.path + File.separator)) continue
                dest.parentFile?.mkdirs()
                zf.getInputStream(entry).use { input ->
                    FileOutputStream(dest).use { out -> input.copyTo(out) }
                }
                extracted++
            }
        }
        return JSONObject().put("ok", true).put("extractedCount", extracted).toString()
    }

    fun canExportLicense(licenseId: String, allowRedistribution: Boolean): Boolean {
        if (!allowRedistribution) return false
        val id = licenseId.trim().lowercase()
        return id != "arr" && !id.contains("all rights reserved")
    }
}
