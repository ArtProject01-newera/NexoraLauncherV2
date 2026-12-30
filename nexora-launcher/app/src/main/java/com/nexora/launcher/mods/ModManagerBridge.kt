package com.nexora.launcher.mods

import com.nexora.launcher.javaengine.JavaContentManager
import java.io.File

/**
 * Pure Java/Kotlin per-instance Mod Manager bridge.
 * Guarantees every mod JAR, backup, toggle, and diagnostic stays isolated
 * inside the target instance's game/mods directory.
 */
class ModManagerBridge {
    fun scanInstanceMods(instanceGameDir: String): String =
        JavaContentManager.scanMods(instanceGameDir)

    fun importJar(instanceGameDir: String, sourceJarPath: String): String =
        JavaContentManager.importModJar(instanceGameDir, sourceJarPath)

    fun setModEnabled(instanceGameDir: String, fileName: String, enabled: Boolean): String =
        JavaContentManager.setModEnabled(instanceGameDir, fileName, enabled)

    fun removeMod(instanceGameDir: String, fileName: String): Boolean =
        JavaContentManager.removeMod(instanceGameDir, fileName)

    fun analyzeCompatibility(
        instanceGameDir: String,
        loaderType: String,
        mcVersion: String
    ): String = JavaContentManager.analyzeMods(instanceGameDir, loaderType, mcVersion)

    fun createBackup(instanceGameDir: String): String =
        JavaContentManager.createZipBackup(
            sourceDir = File(instanceGameDir, "mods"),
            backupDir = File(instanceGameDir, "backups/mods"),
            prefix = "mods"
        )

    fun listBackups(instanceGameDir: String): String =
        JavaContentManager.listBackups(File(instanceGameDir, "backups/mods"))

    fun restoreBackup(instanceGameDir: String, backupFileName: String): String =
        JavaContentManager.restoreZipBackup(
            backupDir = File(instanceGameDir, "backups/mods"),
            targetDir = File(instanceGameDir, "mods"),
            backupFileName = backupFileName
        )
}
