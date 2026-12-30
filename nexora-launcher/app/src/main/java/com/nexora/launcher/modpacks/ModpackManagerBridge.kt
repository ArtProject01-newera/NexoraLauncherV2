package com.nexora.launcher.modpacks

import com.nexora.launcher.javaengine.JavaContentManager

/**
 * Pure Java/Kotlin Modpack Manager bridge.
 * Supports Modrinth .mrpack and CurseForge manifest.json .zip inspection,
 * safe override extraction with Zip-Slip protection, and license checks.
 */
class ModpackManagerBridge {
    fun inspectModpackArchive(archivePath: String): String =
        JavaContentManager.inspectModpackArchive(archivePath)

    fun extractModpackOverrides(archivePath: String, targetGameDir: String): String =
        JavaContentManager.extractModpackOverrides(archivePath, targetGameDir)

    fun canExportLicense(licenseId: String, allowRedistribution: Boolean): Boolean =
        JavaContentManager.canExportLicense(licenseId, allowRedistribution)
}
