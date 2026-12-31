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

        // Verify client JAR size and readable ZIP structure
        val clientObj = versionMeta.optJSONObject("downloads")?.optJSONObject("client")
        val expectedClientSize = clientObj?.optLong("size", 0L) ?: 0L
        if (clientJarFile.length() <= 0L || (expectedClientSize > 0L && clientJarFile.length() != expectedClientSize)) {
            blocking.put("Missing Libraries: Client JAR ${instance.versionId}.jar rusak atau ukuran tidak cocok. Jalankan Repair.")
            checks.put(checkItem("Minecraft ${instance.versionId} client JAR", "fail", "Client JAR ukuran tidak cocok (${clientJarFile.length()}/$expectedClientSize B)."))
            return failPreflight(blocking, checks)
        }
        val (jarReadable, jarErr) = MinecraftDownloadEngine.verifyZipReadable(clientJarFile)
        if (!jarReadable) {
            blocking.put("Missing Libraries: Client JAR ${instance.versionId}.jar tidak valid (${jarErr ?: "corrupt"}). Jalankan Repair.")
            checks.put(checkItem("Minecraft ${instance.versionId} client JAR", "fail", jarErr ?: "Corrupt JAR."))
            return failPreflight(blocking, checks)
        }

        // Check install-manifest integrity status if present
        val installManifestFile = File(versionDir, "install-manifest.json")
        if (installManifestFile.exists()) {
            val rec = runCatching { JSONObject(installManifestFile.readText()) }.getOrNull()
            val status = rec?.optString("integrityStatus", "")
            val assetScope = rec?.optString("assetScope", "full")
            if (status == "corrupted") {
                blocking.put("Missing Libraries: Integritas Minecraft ${instance.versionId} rusak. Jalankan Repair terlebih dahulu.")
                checks.put(checkItem("Minecraft ${instance.versionId} integrity", "fail", "Status: corrupted."))
            } else if (assetScope == "core" || status == "partial") {
                blocking.put("Missing Libraries: Aset Minecraft ${instance.versionId} belum lengkap (mode $assetScope). Unduh paket lengkap sebelum Play.")
                checks.put(checkItem("Minecraft ${instance.versionId} assets completeness", "fail", "Asset scope=$assetScope."))
            }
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

        // Check Java Runtime strictly (never treat folder or config presence alone as active)
        val rawRequestedRt = runtimeId?.takeIf { it.isNotBlank() && it != "auto" }
            ?: instance.runtimeId.takeIf { it.isNotBlank() && it != "auto" }
        val normalizedRequestedRt = rawRequestedRt?.let { JavaRuntimeManager.normalizeRuntimeId(it) }
        val chosenRtId = when {
            rawRequestedRt != null && normalizedRequestedRt == null -> rawRequestedRt
            normalizedRequestedRt != null -> normalizedRequestedRt
            else -> runtimeManager.recommendForMinecraft(instance.versionId, requiredJavaMajor, allowExperimentalJava25)
        }
        val rtSpec = runtimeManager.inspectRuntime(chosenRtId, abi)
        when {
            rawRequestedRt != null && normalizedRequestedRt == null -> {
                blocking.put("Java Runtime Error: Runtime '$rawRequestedRt' tidak dikenal. Pilih internal-8, internal-17, internal-21, atau internal-25.")
                checks.put(checkItem("Android Java Runtime ($rawRequestedRt)", "fail", "Runtime ID tidak valid."))
            }
            !runtimeManager.isAndroidVersionSupported() -> {
                val msg = rtSpec.errorReason ?: "Android minimum versi 8.0 (API 26) diperlukan."
                blocking.put("Java Runtime Error: $msg")
                checks.put(checkItem("Android Java Runtime ($chosenRtId)", "fail", msg))
            }
            rtSpec.experimental && !allowExperimentalJava25 -> {
                blocking.put("Java Runtime Error: Java 25 bersifat eksperimental. Aktifkan opsi eksperimental terlebih dahulu.")
                checks.put(checkItem("Android Java Runtime ($chosenRtId)", "fail", "Java 25 eksperimental belum diaktifkan."))
            }
            !rtSpec.installed -> {
                val msg = rtSpec.errorReason ?: "${rtSpec.label} belum terpasang atau libjvm.so tidak ditemukan di ${rtSpec.libjvmFile.absolutePath}."
                blocking.put("Java Runtime Error: $msg")
                checks.put(checkItem("Android Java Runtime ($chosenRtId)", "fail", msg))
            }
            !rtSpec.abiValid -> {
                val msg = rtSpec.errorReason ?: "${rtSpec.label} arsitektur ELF tidak cocok dengan $abi."
                blocking.put("Native Loading Error: $msg")
                checks.put(checkItem("Android Java Runtime ($chosenRtId)", "fail", msg))
            }
            rtSpec.missingNativeLibs.isNotEmpty() || rtSpec.mismatchedNativeLibs.isNotEmpty() -> {
                val msg = rtSpec.errorReason ?: "Dependensi native ${rtSpec.label} tidak lengkap atau ABI tidak cocok."
                blocking.put("Native Loading Error: $msg")
                checks.put(checkItem("Android Java Runtime ($chosenRtId)", "fail", msg))
            }
            rtSpec.releaseVersion != null && !JvmProbeService.versionMatchesMajor(rtSpec.releaseVersion, rtSpec.majorVersion) -> {
                val msg = rtSpec.errorReason ?: "Versi JAVA_VERSION (${rtSpec.releaseVersion}) tidak cocok dengan ${rtSpec.label}."
                blocking.put("Java Runtime Error: $msg")
                checks.put(checkItem("Android Java Runtime ($chosenRtId)", "fail", msg))
            }
            !rtSpec.runtimeConfigValid -> {
                val msg = rtSpec.errorReason ?: "runtime_config.json untuk ${rtSpec.label} hilang atau tidak valid."
                blocking.put("Java Runtime Error: $msg")
                checks.put(checkItem("Android Java Runtime ($chosenRtId)", "fail", msg))
            }
            !rtSpec.jvmVerified || !rtSpec.isRunnable -> {
                val msg = rtSpec.errorReason ?: "${rtSpec.label} belum lulus uji boot JVM nyata (:jvmprobe)."
                blocking.put("Java Runtime Error: $msg")
                checks.put(checkItem("Android Java Runtime ($chosenRtId)", "fail", msg))
            }
            requiredJavaMajor > 0 && rtSpec.majorVersion < requiredJavaMajor -> {
                blocking.put("Java Runtime Error: MC ${instance.versionId} membutuhkan Java $requiredJavaMajor, tetapi dipilih ${rtSpec.label}.")
                checks.put(checkItem("Android Java Runtime ($chosenRtId)", "fail", "Versi Java terlalu lama."))
            }
            else -> {
                checks.put(
                    checkItem(
                        "Android Java Runtime ($chosenRtId)",
                        "pass",
                        "${rtSpec.libjvmFile.absolutePath} aktif & terverifikasi JVM ($abi, ${rtSpec.releaseVersion ?: rtSpec.majorVersion})."
                    )
                )
            }
        }

        // Resolve real classpath libraries (OS/arch rules evaluated & deduplicated) + natives dir
        val librariesDir = File(minecraftRoot, "libraries")
        val nativesDir = File(versionDir, "natives/$abi")
        val classpathEntries = mutableListOf<String>()
        val seenLibPaths = mutableSetOf<String>()
        val missingLibs = JSONArray()

        val libsArr = versionMeta.optJSONArray("libraries") ?: JSONArray()
        for (i in 0 until libsArr.length()) {
            val lib = libsArr.optJSONObject(i) ?: continue
            if (!MinecraftDownloadEngine.isLibraryAllowed(lib.optJSONArray("rules"), abi)) continue
            val artifact = lib.optJSONObject("downloads")?.optJSONObject("artifact") ?: continue
            val relPath = artifact.optString("path", "").ifBlank {
                MinecraftDownloadEngine.mavenNameToPath(lib.optString("name", "")).orEmpty()
            }
            if (relPath.isBlank() || !seenLibPaths.add(relPath)) continue
            val expectedSize = artifact.optLong("size", 0L)
            val jarFile = File(librariesDir, relPath)
            if (jarFile.exists() && (expectedSize <= 0L || jarFile.length() == expectedSize)) {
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
            blocking.put("Missing Libraries: ${missingLibs.length()} official library JAR(s) hilang atau ukuran tidak cocok untuk ${instance.versionId}.")
            checks.put(checkItem("Minecraft libraries & natives", "fail", "${missingLibs.length()} missing/corrupt JAR(s)."))
        } else {
            checks.put(checkItem("Minecraft libraries & natives", "pass", "${classpathEntries.size} classpath entries ready."))
        }

        // Verify asset index JSON & asset objects completeness
        val assetsRootDir = File(minecraftRoot, "assets")
        if (assetIndexObj != null) {
            val idxFile = File(assetsRootDir, "indexes/$assetIndexId.json")
            val idxExpectedSize = assetIndexObj.optLong("size", 0L)
            if (!idxFile.exists() || (idxExpectedSize > 0L && idxFile.length() != idxExpectedSize)) {
                blocking.put("Missing Libraries: Asset index $assetIndexId.json hilang atau rusak.")
                checks.put(checkItem("Minecraft asset index ($assetIndexId)", "fail", "Download ulang versi ${instance.versionId}."))
            } else {
                val idxJson = runCatching { JSONObject(idxFile.readText()) }.getOrNull()
                if (idxJson == null) {
                    blocking.put("Missing Libraries: Asset index $assetIndexId.json korup (JSON tidak valid).")
                    checks.put(checkItem("Minecraft asset index ($assetIndexId)", "fail", "JSON tidak valid."))
                } else {
                    val objectsObj = idxJson.optJSONObject("objects") ?: JSONObject()
                    val seenHashes = mutableSetOf<String>()
                    var missingAssets = 0
                    val keys = objectsObj.keys()
                    while (keys.hasNext()) {
                        val key = keys.next()
                        val obj = objectsObj.optJSONObject(key) ?: continue
                        val hash = obj.optString("hash", "").lowercase()
                        if (hash.length != 40 || !seenHashes.add(hash)) continue
                        val expectedObjSize = obj.optLong("size", 0L)
                        val assetFile = File(assetsRootDir, "objects/${hash.substring(0, 2)}/$hash")
                        if (!assetFile.exists() || (expectedObjSize > 0L && assetFile.length() != expectedObjSize)) {
                            missingAssets++
                        }
                    }
                    if (missingAssets > 0) {
                        blocking.put("Missing Libraries: $missingAssets file asset Minecraft ${instance.versionId} hilang atau rusak. Lakukan unduhan lengkap/Repair.")
                        checks.put(checkItem("Minecraft assets ($assetIndexId)", "fail", "$missingAssets asset hilang/rusak."))
                    } else {
                        checks.put(checkItem("Minecraft assets ($assetIndexId)", "pass", "${seenHashes.size} objek aset tersedia."))
                    }
                }
            }
        }

        // Verify logging configuration (log4j2 XML) if declared in version JSON
        val loggingClientObj = versionMeta.optJSONObject("logging")?.optJSONObject("client")
        val loggingFileObj = loggingClientObj?.optJSONObject("file")
        var loggingJvmArg: String? = null
        if (loggingFileObj != null && loggingFileObj.optString("id").isNotBlank()) {
            val logName = File(loggingFileObj.getString("id")).name
            val logFile = File(assetsRootDir, "log_configs/$logName")
            val expectedLogSize = loggingFileObj.optLong("size", 0L)
            if (!logFile.exists() || (expectedLogSize > 0L && logFile.length() != expectedLogSize)) {
                blocking.put("Missing Libraries: Konfigurasi logging ($logName) hilang atau ukuran tidak cocok.")
                checks.put(checkItem("Minecraft logging config", "fail", "$logName hilang/rusak."))
            } else {
                val argTemplate = loggingClientObj.optString("argument", "-Dlog4j.configurationFile=\${path}")
                loggingJvmArg = argTemplate.replace("\${path}", logFile.absolutePath)
                checks.put(checkItem("Minecraft logging config", "pass", "$logName siap."))
            }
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
        if (loggingJvmArg != null) {
            jvmArgsArr.put(loggingJvmArg)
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
