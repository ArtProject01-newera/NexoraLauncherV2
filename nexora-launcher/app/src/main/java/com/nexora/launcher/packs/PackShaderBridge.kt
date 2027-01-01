package com.nexora.launcher.packs

import com.nexora.launcher.javaengine.JavaContentManager
import java.io.File

/**
 * Pure Java/Kotlin per-instance Resource Pack & Shader Manager bridge.
 * Writes standard Minecraft Java config files (options.txt, config/iris.properties,
 * optionsshaders.txt, and per-shader .zip.txt overrides).
 */
class PackShaderBridge {
    fun scanResourcePacks(instanceGameDir: String): String =
        JavaContentManager.scanResourcePacks(instanceGameDir)

    fun importResourcePack(instanceGameDir: String, sourceZipPath: String): String =
        JavaContentManager.importZipToDir(sourceZipPath, File(instanceGameDir, "resourcepacks"))

    fun setResourcePackEnabled(
        instanceGameDir: String,
        fileName: String,
        enabled: Boolean
    ): String = JavaContentManager.setResourcePackEnabled(instanceGameDir, fileName, enabled)

    fun sortResourcePacks(instanceGameDir: String, orderedFilesJson: String): String =
        JavaContentManager.sortResourcePacks(instanceGameDir, orderedFilesJson)

    fun removeResourcePack(instanceGameDir: String, fileName: String): Boolean =
        JavaContentManager.removeFromDir(File(instanceGameDir, "resourcepacks"), fileName)

    fun checkResourcePackCompatibility(instanceGameDir: String, mcVersion: String): String =
        JavaContentManager.scanResourcePacks(instanceGameDir)

    fun backupResourcePacks(instanceGameDir: String): String =
        JavaContentManager.createZipBackup(
            sourceDir = File(instanceGameDir, "resourcepacks"),
            backupDir = File(instanceGameDir, "backups/resourcepacks"),
            prefix = "resourcepacks"
        )

    fun restoreResourcePackBackup(instanceGameDir: String, backupFileName: String): String =
        JavaContentManager.restoreZipBackup(
            backupDir = File(instanceGameDir, "backups/resourcepacks"),
            targetDir = File(instanceGameDir, "resourcepacks"),
            backupFileName = backupFileName
        )

    fun scanShaders(instanceGameDir: String): String =
        JavaContentManager.scanShaders(instanceGameDir)

    fun importShader(instanceGameDir: String, sourceZipPath: String): String =
        JavaContentManager.importShaderZip(sourceZipPath, File(instanceGameDir, "shaderpacks"))

    fun applyActiveShader(
        instanceGameDir: String,
        shaderFileName: String,
        enabled: Boolean,
        irisOverridesJson: String,
        optifineOverridesJson: String
    ): String = JavaContentManager.applyShaderConfig(
        instanceGameDir,
        shaderFileName,
        enabled,
        irisOverridesJson,
        optifineOverridesJson
    )

    fun readShaderConfig(instanceGameDir: String): String =
        JavaContentManager.readShaderConfig(instanceGameDir)

    fun removeShader(instanceGameDir: String, fileName: String): Boolean =
        JavaContentManager.removeFromDir(File(instanceGameDir, "shaderpacks"), fileName)
}
