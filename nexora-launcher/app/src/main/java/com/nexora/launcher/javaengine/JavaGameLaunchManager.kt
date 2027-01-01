package com.nexora.launcher.javaengine

import android.util.Log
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
    private val instanceManager: JavaInstanceManager,
    private val nativeTmpDir: File? = null
) {
    companion object {
        private const val TAG = "NexoraLaunchArgs"
    }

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

        val versionsRoot = File(minecraftRoot, "versions")
        val versionMeta = runCatching {
            MinecraftDownloadEngine.loadAndMergeLocalVersionJson(versionsRoot, instance.versionId)
        }.getOrNull()
        if (versionMeta == null) {
            blocking.put("Missing Libraries: Corrupted version JSON or circular inheritsFrom for ${instance.versionId}.")
            checks.put(checkItem("Minecraft ${instance.versionId} JSON", "fail", "Unable to parse or merge Mojang version JSON."))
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
        if (loaderProfile.loader != "vanilla") {
            when {
                loaderProfile.processorsPending -> {
                    val msg = "Mod Loader (${loaderProfile.loader}): ${loaderProfile.processorsCount} installer processor belum dijalankan."
                    blocking.put(msg)
                    checks.put(checkItem("Mod loader (${loaderProfile.loader})", "fail", msg))
                }
                !loaderProfile.installed || loaderProfile.missingLibraries.isNotEmpty() -> {
                    val msg = "Mod Loader (${loaderProfile.loader}): ${loaderProfile.missingLibraries.size} library hilang/belum terpasang. Jalankan Repair."
                    blocking.put(msg)
                    checks.put(checkItem("Mod loader (${loaderProfile.loader})", "fail", msg))
                }
                else -> {
                    checks.put(
                        checkItem(
                            "Minecraft ${instance.versionId} (${loaderProfile.loader})",
                            "pass",
                            "mainClass=${loaderProfile.mainClass}, assetIndex=$assetIndexId, loaderLibs=${loaderProfile.extraLibraries.size}/${loaderProfile.librariesTotal}"
                        )
                    )
                }
            }
        } else {
            checks.put(
                checkItem(
                    "Minecraft ${instance.versionId} (${loaderProfile.loader})",
                    "pass",
                    "mainClass=${loaderProfile.mainClass}, assetIndex=$assetIndexId"
                )
            )
        }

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
            val artifact = lib.optJSONObject("downloads")?.optJSONObject("artifact")
            val relPath = artifact?.optString("path", "")?.takeIf { it.isNotBlank() }
                ?: MinecraftDownloadEngine.mavenNameToPath(lib.optString("name", "")).orEmpty()
            if (relPath.isBlank() || !seenLibPaths.add(relPath)) continue
            val expectedSize = artifact?.optLong("size", 0L) ?: 0L
            val jarFile = File(librariesDir, relPath)
            if (jarFile.exists() && jarFile.length() > 0L && (expectedSize <= 0L || jarFile.length() == expectedSize)) {
                classpathEntries.add(jarFile.absolutePath)
            } else {
                missingLibs.put("libraries/$relPath")
            }
        }
        loaderProfile.missingLibraries.forEach { missingLibs.put(it) }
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

        // Account check using pure JavaCoreEngine separated account store + Keystore vault
        var playerName = "Player"
        var playerUuid = "00000000-0000-3000-8000-000000000000"
        var userType = "legacy"
        var accessToken = "0"
        if (JavaCoreEngine.isInitialized()) {
            runCatching {
                val targetRaw = if (!accountUuid.isNullOrBlank()) {
                    JavaCoreEngine.getAccountByUuid(accountUuid)
                } else {
                    JavaCoreEngine.getActiveAccount()
                }
                if (targetRaw.isBlank() || targetRaw == "null") {
                    val missingDetail = if (!accountUuid.isNullOrBlank()) {
                        "Selected account UUID '$accountUuid' was not found."
                    } else {
                        "Select Microsoft or Offline account first."
                    }
                    blocking.put("Authentication Error: $missingDetail")
                    checks.put(checkItem("Player account", "fail", missingDetail))
                } else {
                    val accObj = JSONObject(targetRaw)
                    playerName = accObj.optString("username", "").trim()
                    playerUuid = accObj.optString("uuid", "").trim()
                    val isMs = accObj.optString("accountType").equals("MICROSOFT", ignoreCase = true)
                    userType = if (isMs) "msa" else "legacy"

                    if (playerName.isBlank() || playerUuid.isBlank()) {
                        blocking.put("Authentication Error: Stored account record is missing username or UUID.")
                        checks.put(checkItem("Player account", "fail", "Corrupted account metadata."))
                    } else if (isMs) {
                        val permJson = JSONObject(JavaCoreEngine.checkLaunchPermission(playerUuid, requiresOfficialEntitlement))
                        if (!permJson.optBoolean("allowed", false)) {
                            val reason = permJson.optString("reason", "Microsoft authentication required.")
                            blocking.put("Authentication Error: $reason")
                            checks.put(checkItem("Player account ($playerName)", "fail", reason))
                        } else {
                            val realToken = JavaCoreEngine.getDecryptedMicrosoftToken(playerUuid)
                            if (realToken.isNullOrBlank()) {
                                val msg = "Microsoft access token is missing or expired in Keystore vault. Sign in again."
                                blocking.put("Authentication Error: $msg")
                                checks.put(checkItem("Player account ($playerName)", "fail", msg))
                            } else {
                                accessToken = realToken
                                checks.put(checkItem("Player account", "pass", "$playerName (msa, verified)"))
                            }
                        }
                    } else {
                        if (requiresOfficialEntitlement) {
                            blocking.put("Authentication Error: Official Microsoft account required for this launch mode.")
                            checks.put(checkItem("Player account", "fail", "Offline profile cannot join online-mode servers."))
                        } else {
                            accessToken = accObj.optString("accessToken", "local-offline-$playerUuid")
                            checks.put(checkItem("Player account", "pass", "$playerName (offline)"))
                        }
                    }
                }
            }.onFailure { err ->
                val msg = JavaCoreEngine.redactSensitiveToken(err.message ?: "Account verification error.")
                blocking.put("Authentication Error: $msg")
                checks.put(checkItem("Player account", "fail", msg))
            }
        } else {
            blocking.put("Authentication Error: JavaCoreEngine is not initialized yet.")
            checks.put(checkItem("Player account", "fail", "Initialize JavaCoreEngine before launching."))
        }

        // Graphics renderer check
        val chosenRenderer = rendererId?.takeIf { it.isNotBlank() && it != "auto" }
            ?: instance.rendererId.takeIf { it != "auto" }
            ?: "gl4es"

        if (!NativeBridge.isJavaEngineReady()) {
            blocking.put("Native Loading Error: libnexora_renderer.so is not loaded.")
            checks.put(checkItem("OpenGL ES renderer", "fail", "Native graphics bridge unavailable."))
        } else {
            val renStatus = runCatching { JSONObject(NativeBridge.safeGetRendererStatus()) }.getOrNull()
            val surfaceOk = renStatus?.optBoolean("surfaceAttached", false) ?: false
            val ctxOk = renStatus?.optBoolean("contextActive", false) ?: false
            val renActive = renStatus?.optBoolean("rendererActive", false) ?: false
            val frames = renStatus?.optInt("framesPresented", 0) ?: 0
            val detail = when {
                renActive -> "Active EGL context + surface ($frames frames presented)."
                surfaceOk && ctxOk -> "EGL surface & context bound (waiting for first frame swap)."
                else -> "Native bridge ready; waiting for SurfaceView EGL attachment & first frame."
            }
            checks.put(checkItem("OpenGL ES renderer ($chosenRenderer)", "pass", detail))
        }

        val combinedExtraArgs = listOf(instance.extraJvmArgs, extraJvmArgs).filter { it.isNotBlank() }.joinToString(" ")
        val assetsDir = File(minecraftRoot, "assets")

        val built = MinecraftArgumentBuilder.build(
            LaunchArgInput(
                versionMeta = versionMeta,
                versionId = instance.versionId,
                mainClass = loaderProfile.mainClass,
                versionType = versionMeta.optString("type", "release"),
                gameDir = instance.gameDir,
                assetsDir = assetsDir,
                assetIndexId = assetIndexId,
                librariesDir = librariesDir,
                nativesDir = nativesDir,
                clientJar = clientJarFile,
                classpathEntries = classpathEntries,
                javaHome = rtSpec.javaHome,
                javaMajor = rtSpec.majorVersion,
                ldLibraryPath = rtSpec.ldLibraryPath,
                abi = abi,
                username = playerName,
                uuid = playerUuid,
                accessToken = accessToken,
                userType = userType,
                width = width,
                height = height,
                requestedMemoryMb = instance.maxMemoryMb,
                loggingJvmArg = loggingJvmArg,
                rendererId = chosenRenderer,
                extraJvmArgsRaw = combinedExtraArgs,
                loaderJvmArgs = loaderProfile.extraJvmArgs,
                loaderGameArgs = loaderProfile.extraGameArgs,
                nativeTmpDir = nativeTmpDir
            )
        )

        val jvmArgsArr = JSONArray().apply { built.jvmArgs.forEach { put(it) } }
        val gameArgsArr = JSONArray().apply { built.gameArgs.forEach { put(it) } }
        val envObj = JSONObject().apply { built.envVars.forEach { (k, v) -> put(k, v) } }
        val warningsArr = JSONArray().apply { built.warnings.forEach { put(it) } }

        val memInfoObj = JSONObject()
            .put("requested_mb", built.memoryInfo.requestedMb)
            .put("allocated_mb", built.memoryInfo.allocatedMb)
            .put("min_mb", built.memoryInfo.minMb)
            .put("device_total_mb", built.memoryInfo.deviceTotalMb)
            .put("device_available_mb", built.memoryInfo.deviceAvailableMb)
            .put("abi_cap_mb", built.memoryInfo.abiCapMb)
            .put("clamped", built.memoryInfo.clamped)
            .put("reason", built.memoryInfo.reason ?: JSONObject.NULL)

        val lwjglObj = JSONObject()
            .put("opengl_library", "libGL.so.1")
            .put("openal_library", "libopenal.so")

        checks.put(
            checkItem(
                "Launch arguments (${built.argsFormat})",
                "pass",
                "JVM=${built.jvmArgs.size}, Game=${built.gameArgs.size}, RAM=${built.memoryInfo.allocatedMb}MB/${if (built.memoryInfo.deviceTotalMb > 0) "${built.memoryInfo.deviceTotalMb}MB" else "${built.memoryInfo.abiCapMb}MB cap"}" +
                    if (built.warnings.isNotEmpty()) " (${built.warnings.size} peringatan)" else ""
            )
        )

        val config = JSONObject()
            .put("engine", "java_native")
            .put("instance_id", instance.id)
            .put("instance_name", instance.name)
            .put("version_id", instance.versionId)
            .put("mod_loader", loaderProfile.loader)
            .put("args_format", built.argsFormat)
            .put("libjvm_path", rtSpec.libjvmFile.absolutePath)
            .put("java_home", rtSpec.javaHome.absolutePath)
            .put("ld_library_path", rtSpec.ldLibraryPath)
            .put("game_dir", instance.gameDir.absolutePath)
            .put("assets_dir", assetsDir.absolutePath)
            .put("main_class", built.mainClass)
            .put("classpath", built.classpath)
            .put("natives_dir", nativesDir.absolutePath)
            .put("lwjgl", lwjglObj)
            .put("jvm_args", jvmArgsArr)
            .put("game_args", gameArgsArr)
            .put("env_vars", envObj)
            .put("memory_info", memInfoObj)
            .put("command_preview", built.redactedCommandPreview)
            .put("args_warnings", warningsArr)
            .put("resolution_width", width.coerceIn(320, 3840))
            .put("resolution_height", height.coerceIn(240, 2160))

        val validationSteps = JSONArray()
            .put(JSONObject().put("stage", 1).put("id", "minecraft_install").put("label", "Instalasi Minecraft")
                .put("status", if (versionJsonFile.exists() && clientJarFile.exists() && loaderProfile.installed) "pass" else "fail"))
            .put(JSONObject().put("stage", 2).put("id", "account").put("label", "Akun & profil")
                .put("status", if (blocking.toString().contains("Authentication Error:")) "fail" else "pass"))
            .put(JSONObject().put("stage", 3).put("id", "java_runtime").put("label", "Runtime Java (${rtSpec.majorVersion})")
                .put("status", if (rtSpec.isRunnable && (requiredJavaMajor == 0 || rtSpec.majorVersion >= requiredJavaMajor)) "pass" else "fail"))
            .put(JSONObject().put("stage", 4).put("id", "libraries_natives_assets").put("label", "Libraries, natives & assets")
                .put("status", if (missingLibs.length() == 0 && !blocking.toString().contains("asset", ignoreCase = true)) "pass" else "fail"))
            .put(JSONObject().put("stage", 5).put("id", "renderer").put("label", "Renderer OpenGL ES ($chosenRenderer)")
                .put("status", if (NativeBridge.isJavaEngineReady()) "pass" else "fail"))
            .put(JSONObject().put("stage", 6).put("id", "main_class").put("label", "Main class (${loaderProfile.mainClass})")
                .put("status", if (loaderProfile.mainClass.isNotBlank() && missingLibs.length() == 0) "pass" else "fail"))
            .put(JSONObject().put("stage", 7).put("id", "game_loading").put("label", "Proses loading game")
                .put("status", "pending"))
            .put(JSONObject().put("stage", 8).put("id", "main_menu").put("label", "Menu utama Minecraft")
                .put("status", "pending"))
            .put(JSONObject().put("stage", 9).put("id", "touch_controls").put("label", "Kontrol sentuh (aktif setelah game berjalan)")
                .put("status", "pending"))

        return JSONObject()
            .put("ok", true)
            .put(
                "data",
                JSONObject()
                    .put("ready_to_launch", blocking.length() == 0)
                    .put("engine", "java_native")
                    .put("blocking_reasons", blocking)
                    .put("missing_files", missingLibs)
                    .put("can_repair", missingLibs.length() > 0 || blocking.toString().contains("Missing Libraries:"))
                    .put("checks", checks)
                    .put("steps", validationSteps)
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
            val reasonsArr = report.optJSONArray("blocking_reasons") ?: JSONArray()
            val reasonsList = mutableListOf<String>()
            for (i in 0 until reasonsArr.length()) {
                val r = reasonsArr.optString(i, "")
                if (r.isNotBlank()) reasonsList.add(r)
            }
            val errSummary = reasonsList.joinToString("\n").ifBlank { "Launch prerequisites not satisfied." }
            Log.w(TAG, "Launch blocked for instance=$instanceId: ${MinecraftArgumentBuilder.redactText(errSummary)}")
            return JSONObject()
                .put("ok", false)
                .put("started", false)
                .put("error", errSummary)
                .put("blocking_reasons", reasonsArr)
                .put("data", report)
                .toString()
        }

        val cfg = report.getJSONObject("config")
        val lwjgl = cfg.getJSONObject("lwjgl")
        val jvmArgs = jsonArrayToStrings(cfg.getJSONArray("jvm_args"))
        val gameArgs = jsonArrayToStrings(cfg.getJSONArray("game_args"))

        val envObj = cfg.getJSONObject("env_vars")
        val envKeys = mutableListOf<String>()
        val envVals = mutableListOf<String>()
        val envMap = linkedMapOf<String, String>()
        val keysIter = envObj.keys()
        while (keysIter.hasNext()) {
            val k = keysIter.next()
            val v = envObj.optString(k, "")
            envKeys.add(k)
            envVals.add(v)
            envMap[k] = v
        }

        // Safe redacted launch diagnostics log (never logs raw tokens or secrets)
        val redactedCmd = cfg.optString("command_preview", "")
        val redactedEnv = MinecraftArgumentBuilder.redactEnv(envMap)
        val format = cfg.optString("args_format", "unknown")
        val mainClass = cfg.getString("main_class")
        val classpath = cfg.getString("classpath")
        val cpCount = if (classpath.isBlank()) 0 else classpath.split(File.pathSeparator).count { it.isNotBlank() }
        val diagnosticsText = buildString {
            appendLine("MC=${cfg.optString("version_id")} format=$format mainClass=$mainClass")
            appendLine("javaHome=${cfg.getString("java_home")}")
            appendLine("libjvm=${cfg.getString("libjvm_path")}")
            appendLine("gameDir=${cfg.getString("game_dir")} nativesDir=${cfg.getString("natives_dir")}")
            appendLine("classpathEntries=$cpCount classpathBytes=${classpath.length}")
            appendLine("jvmArgs(${jvmArgs.size}) gameArgs(${gameArgs.size}) resolution=${cfg.getInt("resolution_width")}x${cfg.getInt("resolution_height")}")
            appendLine("env(redacted)=$redactedEnv")
            append("cmd(redacted)=$redactedCmd")
        }
        Log.i(TAG, diagnosticsText)
        val warningsArr = cfg.optJSONArray("args_warnings")
        if (warningsArr != null && warningsArr.length() > 0) {
            for (i in 0 until warningsArr.length()) {
                Log.w(TAG, "Arg warning: ${MinecraftArgumentBuilder.redactText(warningsArr.optString(i))}")
            }
        }

        lastLogCursor = 0L
        val launchRes = NativeBridge.safeLaunchMinecraft(
            instanceId = cfg.getString("instance_id"),
            versionId = cfg.getString("version_id"),
            libjvmPath = cfg.getString("libjvm_path"),
            javaHome = cfg.getString("java_home"),
            ldLibraryPath = cfg.getString("ld_library_path"),
            gameDir = cfg.getString("game_dir"),
            mainClass = mainClass,
            classpath = classpath,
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
        val parsed = runCatching { JSONObject(launchRes) }.getOrNull()
        val started = parsed?.optBoolean("started", false) ?: false
        val nativeErr = parsed?.optString("error", "").orEmpty()
        val finalErr = when {
            started -> ""
            nativeErr.isNotBlank() -> MinecraftArgumentBuilder.redactText(nativeErr)
            parsed == null -> "Invalid native launch response: $launchRes"
            else -> "nativeLaunchMinecraft returned started=false without an error message."
        }
        if (!started) {
            Log.e(TAG, "nativeLaunchMinecraft failed for ${cfg.optString("version_id")}: $finalErr")
        }
        val normalized = (parsed ?: JSONObject())
            .put("ok", started)
            .put("started", started)
            .put("error", finalErr)
            .put("launch_diagnostics", diagnosticsText)
        return normalized.toString()
    }

    fun stopGracefully(): Boolean = NativeBridge.safeStopMinecraft()

    fun forceStop(): Boolean = NativeBridge.safeForceStopMinecraft()

    fun getStatus(): String = NativeBridge.safeGetProcessStatus()

    fun pollNewLogs(): String {
        val raw = NativeBridge.safeReadProcessLogs(lastLogCursor)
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
