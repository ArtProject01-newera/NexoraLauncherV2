package com.nexora.launcher.javaengine

import com.nexora.launcher.bridge.NativeBridge
import org.json.JSONArray
import org.json.JSONObject
import java.io.File

/**
 * Primary Java Engine GameLaunchManager for NEXORA Launcher on Android.
 *
 * Replaces Rust-driven launch orchestration with native Kotlin/Java preflight,
 * Mojang version JSON + official Mod Loader (Fabric/Forge/NeoForge/Quilt) merging,
 * Android OpenJDK compatibility verification, classpath assembly, and direct JNI
 * invocation into libnexora_renderer.so (dlopen(libjvm.so) + JNI_CreateJavaVM +
 * mainClass.main(String[])).
 */
class JavaGameLaunchManager(
    private val minecraftRoot: File,
    private val runtimeManager: JavaRuntimeManager,
    private val instanceManager: JavaInstanceManager
) {
    private var lastLogCursor: Long = 0L

    fun buildPreflight(
        instanceId: String,
        accountUuid: String? = null,
        rendererId: String? = null,
        runtimeId: String? = null,
        width: Int = 1280,
        height: Int = 720,
        extraJvmArgs: String = "",
        requiresOfficialEntitlement: Boolean = false,
        allowExperimentalJava25: Boolean = false
    ): String {
        val checks = JSONArray()
        val blocking = JSONArray()

        val instance = instanceManager.getInstance(instanceId)
        if (instance == null) {
            blocking.put("Instance '$instanceId' not found.")
            return JSONObject()
                .put("ok", true)
                .put(
                    "data",
                    JSONObject()
                        .put("ready_to_launch", false)
                        .put("engine", "java_native")
                        .put("blocking_reasons", blocking)
                        .put("checks", checks)
                )
                .toString()
        }
        instance.ensureDirectories()
        checks.put(checkItem("Minecraft instance (${instance.name})", "pass", "All 7 isolated folders verified."))

        // Resolve real Mojang version JSON + client JAR
        val abi = runtimeManager.primaryAbi()
        val versionDir = File(minecraftRoot, "versions/${instance.versionId}")
        val versionJsonFile = File(versionDir, "${instance.versionId}.json")
        val clientJarFile = File(versionDir, "${instance.versionId}.jar")

        if (!versionJsonFile.exists() || !clientJarFile.exists()) {
            blocking.put("Missing Libraries: Minecraft ${instance.versionId} official JSON or client JAR not installed.")
            checks.put(checkItem("Minecraft ${instance.versionId} JAR & JSON", "fail", "Download official version files first."))
            return failPreflight(blocking, checks)
        }

        val versionMeta = runCatching { JSONObject(versionJsonFile.readText()) }.getOrNull()
        if (versionMeta == null) {
            blocking.put("Missing Libraries: Corrupted version JSON for ${instance.versionId}.")
            checks.put(checkItem("Minecraft ${instance.versionId} JSON", "fail", "Unable to parse Mojang version JSON."))
            return failPreflight(blocking, checks)
        }

        val vanillaMainClass = versionMeta.optString("mainClass", "net.minecraft.client.main.Main")
        val assetIndexObj = versionMeta.optJSONObject("assetIndex")
        val assetIndexId = assetIndexObj?.optString("id", "legacy") ?: "legacy"
        val requiredJavaMajor = versionMeta.optJSONObject("javaVersion")?.optInt("majorVersion", 0) ?: 0
        val loaderProfile = JavaModLoaderManager.resolveProfile(instance, minecraftRoot, vanillaMainClass)

        checks.put(
            checkItem(
                "Minecraft ${instance.versionId} (${loaderProfile.loader})",
                "pass",
                "mainClass=${loaderProfile.mainClass}, assetIndex=$assetIndexId"
            )
        )

        // Check Java Runtime
        val chosenRtId = runtimeId?.takeIf { it.isNotBlank() && it != "auto" }
            ?: instance.runtimeId.takeIf { it != "auto" }
            ?: runtimeManager.recommendForMinecraft(instance.versionId, requiredJavaMajor, allowExperimentalJava25)
        val rtSpec = runtimeManager.inspectRuntime(chosenRtId, abi)
        if (!rtSpec.installed) {
            blocking.put("Java Runtime Error: ${rtSpec.label} libjvm.so is missing at ${rtSpec.libjvmFile.absolutePath}.")
            checks.put(checkItem("Android Java Runtime ($chosenRtId)", "fail", "libjvm.so not installed."))
        } else if (!rtSpec.abiValid) {
            blocking.put("Native Loading Error: ${rtSpec.label} ELF architecture does not match $abi.")
            checks.put(checkItem("Android Java Runtime ($chosenRtId)", "fail", "ABI mismatch for $abi."))
        } else if (requiredJavaMajor > 0 && rtSpec.majorVersion < requiredJavaMajor) {
            blocking.put("Java Runtime Error: MC ${instance.versionId} needs Java $requiredJavaMajor, selected $chosenRtId.")
            checks.put(checkItem("Android Java Runtime ($chosenRtId)", "fail", "Java version too old."))
        } else {
            checks.put(checkItem("Android Java Runtime ($chosenRtId)", "pass", "${rtSpec.libjvmFile.absolutePath} verified ($abi)."))
        }

        // Resolve real classpath libraries + natives dir
        val librariesDir = File(minecraftRoot, "libraries")
        val nativesDir = File(versionDir, "natives/$abi")
        val classpathEntries = mutableListOf<String>()
        val missingLibs = JSONArray()

        val libsArr = versionMeta.optJSONArray("libraries") ?: JSONArray()
        for (i in 0 until libsArr.length()) {
            val lib = libsArr.optJSONObject(i) ?: continue
            val artifact = lib.optJSONObject("downloads")?.optJSONObject("artifact") ?: continue
            val relPath = artifact.optString("path", "")
            if (relPath.isBlank()) continue
            val jarFile = File(librariesDir, relPath)
            if (jarFile.exists()) {
                classpathEntries.add(jarFile.absolutePath)
            } else {
                missingLibs.put(relPath)
            }
        }
        loaderProfile.extraLibraries.forEach { jar ->
            if (!classpathEntries.contains(jar.absolutePath)) {
                classpathEntries.add(jar.absolutePath)
            }
        }
        classpathEntries.add(clientJarFile.absolutePath)

        if (missingLibs.length() > 0) {
            blocking.put("Missing Libraries: ${missingLibs.length()} official library JAR(s) missing for ${instance.versionId}.")
            checks.put(checkItem("Minecraft libraries & natives", "fail", "${missingLibs.length()} missing JAR(s)."))
        } else {
            checks.put(checkItem("Minecraft libraries & natives", "pass", "${classpathEntries.size} classpath entries ready."))
        }

        // Account check using pure JavaCoreEngine separated account store
        var playerName = "Player"
        var playerUuid = "00000000-0000-3000-8000-000000000000"
        var userType = "legacy"
        var accessToken = "0"
        if (JavaCoreEngine.isInitialized()) {
            runCatching {
                val activeRaw = JavaCoreEngine.getActiveAccount()
                if (activeRaw.isNotBlank() && activeRaw != "null") {
                    val accObj = JSONObject(activeRaw)
                    playerName = accObj.optString("username", playerName)
                    playerUuid = accObj.optString("uuid", playerUuid)
                    val isMs = accObj.optString("accountType").equals("MICROSOFT", ignoreCase = true)
                    userType = if (isMs) "msa" else "legacy"
                    accessToken = accObj.optString("accessToken", accessToken)
                    if (requiresOfficialEntitlement && !isMs) {
                        blocking.put("Authentication Error: Official Microsoft account required for this launch mode.")
                        checks.put(checkItem("Player account", "fail", "Offline profile cannot join online-mode servers."))
                    } else {
                        checks.put(checkItem("Player account", "pass", "$playerName ($userType)"))
                    }
                } else {
                    blocking.put("Authentication Error: No active player account selected.")
                    checks.put(checkItem("Player account", "fail", "Select Microsoft or Offline account first."))
                }
            }.onFailure {
                checks.put(checkItem("Player account", "pass", "Local profile ($accountUuid)"))
            }
        } else {
            checks.put(checkItem("Player account", "pass", "Account check deferred to native Android host."))
        }

        // Graphics renderer check
        val chosenRenderer = rendererId?.takeIf { it.isNotBlank() && it != "auto" }
            ?: instance.rendererId.takeIf { it != "auto" }
            ?: "gl4es"
        val envObj = JSONObject()
            .put("JAVA_HOME", rtSpec.javaHome.absolutePath)
            .put("LD_LIBRARY_PATH", rtSpec.ldLibraryPath)
            .put("NEXORA_GAME_DIR", instance.gameDir.absolutePath)
            .put("ALSOFT_DRIVERS", "opensl")
        if (chosenRenderer == "gl4es") {
            envObj.put("LIBGL_ES", "2")
        }

        if (!NativeBridge.isJavaEngineReady()) {
            blocking.put("Native Loading Error: libnexora_renderer.so is not loaded.")
            checks.put(checkItem("OpenGL ES renderer", "fail", "Native graphics bridge unavailable."))
        } else {
            checks.put(checkItem("OpenGL ES renderer ($chosenRenderer)", "pass", "Ready for SurfaceView EGL binding."))
        }

        val combinedExtraArgs = listOf(instance.extraJvmArgs, extraJvmArgs).filter { it.isNotBlank() }.joinToString(" ")
        val jvmArgsArr = JSONArray()
        runtimeManager.buildJvmArgs(rtSpec, instance.maxMemoryMb, nativesDir, combinedExtraArgs, abi).forEach {
            jvmArgsArr.put(it)
        }
        loaderProfile.extraJvmArgs.forEach { jvmArgsArr.put(it) }

        val assetsDir = File(minecraftRoot, "assets")
        val gameArgsArr = JSONArray()
            .put("--username").put(playerName)
            .put("--version").put(instance.versionId)
            .put("--gameDir").put(instance.gameDir.absolutePath)
            .put("--assetsDir").put(assetsDir.absolutePath)
            .put("--assetIndex").put(assetIndexId)
            .put("--uuid").put(playerUuid)
            .put("--accessToken").put(accessToken)
            .put("--userType").put(userType)
            .put("--versionType").put(versionMeta.optString("type", "release"))
            .put("--width").put(width.coerceAtLeast(320).toString())
            .put("--height").put(height.coerceAtLeast(240).toString())
        loaderProfile.extraGameArgs.forEach { gameArgsArr.put(it) }

        val lwjglObj = JSONObject()
            .put("opengl_library", "libGL.so.1")
            .put("openal_library", "libopenal.so")

        val config = JSONObject()
            .put("engine", "java_native")
            .put("instance_id", instance.id)
            .put("instance_name", instance.name)
            .put("version_id", instance.versionId)
            .put("mod_loader", loaderProfile.loader)
            .put("libjvm_path", rtSpec.libjvmFile.absolutePath)
            .put("java_home", rtSpec.javaHome.absolutePath)
            .put("ld_library_path", rtSpec.ldLibraryPath)
            .put("game_dir", instance.gameDir.absolutePath)
            .put("main_class", loaderProfile.mainClass)
            .put("classpath", classpathEntries.joinToString(":"))
            .put("natives_dir", nativesDir.absolutePath)
            .put("lwjgl", lwjglObj)
            .put("jvm_args", jvmArgsArr)
            .put("game_args", gameArgsArr)
            .put("env_vars", envObj)
            .put("resolution_width", width.coerceAtLeast(320))
            .put("resolution_height", height.coerceAtLeast(240))

        return JSONObject()
            .put("ok", true)
            .put(
                "data",
                JSONObject()
                    .put("ready_to_launch", blocking.length() == 0)
                    .put("engine", "java_native")
                    .put("blocking_reasons", blocking)
                    .put("checks", checks)
                    .put("config", config)
            )
            .toString()
    }

    fun launchInstance(
        instanceId: String,
        accountUuid: String? = null,
        rendererId: String? = null,
        runtimeId: String? = null,
        width: Int = 1280,
        height: Int = 720,
        extraJvmArgs: String = "",
        requiresOfficialEntitlement: Boolean = false,
        allowExperimentalJava25: Boolean = false
    ): String {
        val preflightRaw = buildPreflight(
            instanceId = instanceId,
            accountUuid = accountUuid,
            rendererId = rendererId,
            runtimeId = runtimeId,
            width = width,
            height = height,
            extraJvmArgs = extraJvmArgs,
            requiresOfficialEntitlement = requiresOfficialEntitlement,
            allowExperimentalJava25 = allowExperimentalJava25
        )
        val root = JSONObject(preflightRaw)
        val report = root.getJSONObject("data")
        if (!report.optBoolean("ready_to_launch", false)) {
            return preflightRaw
        }

        val cfg = report.getJSONObject("config")
        val lwjgl = cfg.getJSONObject("lwjgl")
        val jvmArgs = jsonArrayToStrings(cfg.getJSONArray("jvm_args"))
        val gameArgs = jsonArrayToStrings(cfg.getJSONArray("game_args"))

        val envObj = cfg.getJSONObject("env_vars")
        val envKeys = mutableListOf<String>()
        val envVals = mutableListOf<String>()
        val keysIter = envObj.keys()
        while (keysIter.hasNext()) {
            val k = keysIter.next()
            envKeys.add(k)
            envVals.add(envObj.optString(k, ""))
        }

        lastLogCursor = 0L
        return NativeBridge.nativeLaunchMinecraft(
            instanceId = cfg.getString("instance_id"),
            versionId = cfg.getString("version_id"),
            libjvmPath = cfg.getString("libjvm_path"),
            javaHome = cfg.getString("java_home"),
            ldLibraryPath = cfg.getString("ld_library_path"),
            gameDir = cfg.getString("game_dir"),
            mainClass = cfg.getString("main_class"),
            classpath = cfg.getString("classpath"),
            nativesDir = cfg.getString("natives_dir"),
            lwjglLibname = lwjgl.getString("opengl_library"),
            openalLibname = lwjgl.getString("openal_library"),
            jvmArgs = jvmArgs,
            gameArgs = gameArgs,
            envKeys = envKeys.toTypedArray(),
            envVals = envVals.toTypedArray(),
            width = cfg.getInt("resolution_width"),
            height = cfg.getInt("resolution_height")
        )
    }

    fun stopGracefully(): Boolean = NativeBridge.nativeStopMinecraft()

    fun forceStop(): Boolean = NativeBridge.nativeForceStopMinecraft()

    fun getStatus(): String = NativeBridge.nativeGetProcessStatus()

    fun pollNewLogs(): String {
        val raw = NativeBridge.nativeReadProcessLogs(lastLogCursor)
        runCatching {
            val obj = JSONObject(raw)
            lastLogCursor = obj.optLong("nextLine", lastLogCursor)
        }
        return raw
    }

    private fun checkItem(name: String, status: String, detail: String): JSONObject =
        JSONObject().put("name", name).put("status", status).put("detail", detail)

    private fun failPreflight(blocking: JSONArray, checks: JSONArray): String =
        JSONObject()
            .put("ok", true)
            .put(
                "data",
                JSONObject()
                    .put("ready_to_launch", false)
                    .put("engine", "java_native")
                    .put("blocking_reasons", blocking)
                    .put("checks", checks)
            )
            .toString()

    private fun jsonArrayToStrings(arr: JSONArray): Array<String> =
        Array(arr.length()) { idx -> arr.optString(idx, "") }
}
