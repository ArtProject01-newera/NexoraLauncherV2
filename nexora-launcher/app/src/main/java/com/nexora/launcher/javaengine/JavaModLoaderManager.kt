package com.nexora.launcher.javaengine

import org.json.JSONObject
import java.io.File

data class ResolvedLoaderProfile(
    val loader: String,
    val loaderVersion: String?,
    val mainClass: String,
    val extraLibraries: List<File>,
    val extraJvmArgs: List<String>,
    val extraGameArgs: List<String>,
    val installed: Boolean = true,
    val librariesTotal: Int = 0,
    val missingLibraries: List<String> = emptyList(),
    val processorsCount: Int = 0,
    val processorsPending: Boolean = false
)

/**
 * Pure Kotlin/Java Official Mod Loader Resolver for:
 * - Vanilla
 * - Fabric (https://meta.fabricmc.net)
 * - Quilt (https://meta.quiltmc.org)
 * - Forge (https://files.minecraftforge.net)
 * - NeoForge (https://maven.neoforged.net)
 */
object JavaModLoaderManager {

    const val FABRIC_META_HOST = "meta.fabricmc.net"
    const val QUILT_META_HOST = "meta.quiltmc.org"
    const val FORGE_META_HOST = "files.minecraftforge.net"
    const val NEOFORGE_META_HOST = "maven.neoforged.net"

    fun officialMetadataUrl(loader: String, mcVersion: String): String? = when (loader.lowercase()) {
        "fabric" -> "https://$FABRIC_META_HOST/v2/versions/loader/$mcVersion"
        "quilt" -> "https://$QUILT_META_HOST/v3/versions/loader/$mcVersion"
        "forge" -> "https://$FORGE_META_HOST/net/minecraftforge/forge/promotions_slim.json"
        "neoforge" -> "https://$NEOFORGE_META_HOST/api/maven/versions/releases/net/neoforged/neoforge"
        else -> null
    }

    fun resolveProfile(
        instance: JavaInstance,
        minecraftRoot: File,
        vanillaMainClass: String
    ): ResolvedLoaderProfile {
        if (instance.modLoader == "vanilla" || instance.modLoaderVersion.isNullOrBlank()) {
            return ResolvedLoaderProfile(
                loader = "vanilla",
                loaderVersion = null,
                mainClass = vanillaMainClass,
                extraLibraries = emptyList(),
                extraJvmArgs = emptyList(),
                extraGameArgs = emptyList(),
                installed = true,
                librariesTotal = 0,
                missingLibraries = emptyList(),
                processorsCount = 0,
                processorsPending = false
            )
        }

        val manifestFile = File(instance.gameDir, "nexora-loader.json")
        if (manifestFile.exists()) {
            val parsed = runCatching { JSONObject(manifestFile.readText()) }.getOrNull()
            if (parsed != null) {
                val mainClass = parsed.optString("mainClass", "").ifBlank {
                    defaultMainClass(instance.modLoader, vanillaMainClass)
                }
                val libsDir = File(minecraftRoot, "libraries")
                val libs = mutableListOf<File>()
                val missing = mutableListOf<String>()
                var totalLibs = 0
                val libsArr = parsed.optJSONArray("libraries")
                if (libsArr != null) {
                    val abi = JavaCoreEngine.targetAbi()
                    for (i in 0 until libsArr.length()) {
                        val libObj = libsArr.optJSONObject(i) ?: continue
                        val rules = libObj.optJSONArray("rules")
                        if (rules != null && !MinecraftDownloadEngine.isLibraryAllowed(rules, abi)) continue
                        val artifactPath = libObj.optJSONObject("downloads")
                            ?.optJSONObject("artifact")
                            ?.optString("path", "")
                            ?.takeIf { it.isNotBlank() }
                        val rel = artifactPath ?: mavenCoordToPath(libObj.optString("name", "")) ?: continue
                        if (rel.contains("..") || rel.contains('\u0000')) continue
                        totalLibs++
                        val jar = File(libsDir, rel)
                        val expectedSize = libObj.optJSONObject("downloads")
                            ?.optJSONObject("artifact")
                            ?.optLong("size", 0L) ?: 0L
                        if (jar.exists() && jar.length() > 0L && (expectedSize <= 0L || jar.length() == expectedSize)) {
                            libs.add(jar)
                        } else {
                            missing.add("libraries/$rel")
                        }
                    }
                }
                val jvmArgs = mutableListOf<String>()
                val gameArgs = mutableListOf<String>()
                val loaderArguments = parsed.optJSONObject("arguments")
                if (loaderArguments != null) {
                    val abi = JavaCoreEngine.targetAbi()
                    loaderArguments.optJSONArray("jvm")?.let { arr ->
                        jvmArgs.addAll(MinecraftArgumentBuilder.evaluateArgumentArray(arr, abi, emptyMap()))
                    }
                    loaderArguments.optJSONArray("game")?.let { arr ->
                        gameArgs.addAll(MinecraftArgumentBuilder.evaluateArgumentArray(arr, abi, emptyMap()))
                    }
                }
                val legacyLoaderArgs = parsed.optString("minecraftArguments", "").trim()
                if (legacyLoaderArgs.isNotEmpty()) {
                    gameArgs.addAll(MinecraftArgumentBuilder.tokenizeCommandLine(legacyLoaderArgs))
                }
                if (instance.modLoader == "forge" || instance.modLoader == "neoforge") {
                    val launchTarget = parsed.optString("launchTarget", "")
                    if (launchTarget.isNotBlank() && !gameArgs.contains("--launchTarget")) {
                        gameArgs.add("--launchTarget")
                        gameArgs.add(launchTarget)
                    }
                }
                val processorsCount = parsed.optInt("processorsCount", 0)
                val processorsPending = parsed.optBoolean("processorsPending", false)
                val requiresManual = parsed.optBoolean("requiresManualInstaller", false)
                val hasStubOnly = parsed.optBoolean("isStubOnly", false) ||
                    (totalLibs == 0 && parsed.optString("mainClass", "").isBlank())
                val isInstalled = !hasStubOnly && !requiresManual && missing.isEmpty() && !processorsPending

                return ResolvedLoaderProfile(
                    loader = instance.modLoader,
                    loaderVersion = instance.modLoaderVersion,
                    mainClass = mainClass,
                    extraLibraries = libs,
                    extraJvmArgs = jvmArgs,
                    extraGameArgs = gameArgs,
                    installed = isInstalled,
                    librariesTotal = totalLibs,
                    missingLibraries = missing,
                    processorsCount = processorsCount,
                    processorsPending = processorsPending
                )
            }
        }

        return ResolvedLoaderProfile(
            loader = instance.modLoader,
            loaderVersion = instance.modLoaderVersion,
            mainClass = defaultMainClass(instance.modLoader, vanillaMainClass),
            extraLibraries = emptyList(),
            extraJvmArgs = emptyList(),
            extraGameArgs = emptyList(),
            installed = false,
            librariesTotal = 0,
            missingLibraries = listOf("nexora-loader.json"),
            processorsCount = 0,
            processorsPending = false
        )
    }

    private fun defaultMainClass(loader: String, fallback: String): String = when (loader.lowercase()) {
        "fabric" -> "net.fabricmc.loader.impl.launch.knot.KnotClient"
        "quilt" -> "org.quiltmc.loader.impl.launch.knot.KnotClient"
        "forge", "neoforge" -> "cpw.mods.bootstraplauncher.BootstrapLauncher"
        else -> fallback
    }

    fun mavenCoordToPath(coord: String): String? {
        val trimmed = coord.trim()
        if (trimmed.isEmpty()) return null
        val atIdx = trimmed.indexOf('@')
        val ext = if (atIdx >= 0) trimmed.substring(atIdx + 1).trim().ifEmpty { "jar" } else "jar"
        val base = if (atIdx >= 0) trimmed.substring(0, atIdx) else trimmed
        val parts = base.split(":")
        if (parts.size < 3) return null
        val group = parts[0].trim().replace('.', '/')
        val artifact = parts[1].trim()
        val version = parts[2].trim()
        if (group.isEmpty() || artifact.isEmpty() || version.isEmpty()) return null
        val classifier = if (parts.size >= 4 && parts[3].trim().isNotEmpty()) "-${parts[3].trim()}" else ""
        val rel = "$group/$artifact/$version/$artifact-$version$classifier.$ext"
        return if (rel.contains("..") || rel.contains('\u0000')) null else rel
    }
}
