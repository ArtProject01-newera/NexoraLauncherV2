package com.nexora.launcher.javaengine

import org.json.JSONObject
import java.io.File

data class ResolvedLoaderProfile(
    val loader: String,
    val loaderVersion: String?,
    val mainClass: String,
    val extraLibraries: List<File>,
    val extraJvmArgs: List<String>,
    val extraGameArgs: List<String>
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
                extraGameArgs = emptyList()
            )
        }

        val manifestFile = File(instance.gameDir, "nexora-loader.json")
        if (manifestFile.exists()) {
            val parsed = runCatching { JSONObject(manifestFile.readText()) }.getOrNull()
            if (parsed != null) {
                val mainClass = parsed.optString("mainClass", "").ifBlank { defaultMainClass(instance.modLoader, vanillaMainClass) }
                val libsDir = File(minecraftRoot, "libraries")
                val libs = mutableListOf<File>()
                val libsArr = parsed.optJSONArray("libraries")
                if (libsArr != null) {
                    for (i in 0 until libsArr.length()) {
                        val libObj = libsArr.optJSONObject(i) ?: continue
                        val rel = mavenCoordToPath(libObj.optString("name", "")) ?: continue
                        val jar = File(libsDir, rel)
                        if (jar.exists()) libs.add(jar)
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
                return ResolvedLoaderProfile(
                    loader = instance.modLoader,
                    loaderVersion = instance.modLoaderVersion,
                    mainClass = mainClass,
                    extraLibraries = libs,
                    extraJvmArgs = jvmArgs,
                    extraGameArgs = gameArgs
                )
            }
        }

        return ResolvedLoaderProfile(
            loader = instance.modLoader,
            loaderVersion = instance.modLoaderVersion,
            mainClass = defaultMainClass(instance.modLoader, vanillaMainClass),
            extraLibraries = emptyList(),
            extraJvmArgs = emptyList(),
            extraGameArgs = emptyList()
        )
    }

    private fun defaultMainClass(loader: String, fallback: String): String = when (loader.lowercase()) {
        "fabric" -> "net.fabricmc.loader.impl.launch.knot.KnotClient"
        "quilt" -> "org.quiltmc.loader.impl.launch.knot.KnotClient"
        "forge", "neoforge" -> "cpw.mods.bootstraplauncher.BootstrapLauncher"
        else -> fallback
    }

    private fun mavenCoordToPath(coord: String): String? {
        val parts = coord.split(":")
        if (parts.size < 3) return null
        val group = parts[0].replace('.', '/')
        val artifact = parts[1]
        val version = parts[2]
        val classifier = if (parts.size >= 4) "-${parts[3]}" else ""
        return "$group/$artifact/$version/$artifact-$version$classifier.jar"
    }
}
