package com.nexora.launcher.javaengine

import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.nio.charset.StandardCharsets
import java.util.Locale
import java.util.UUID

/**
 * Memory allocation report after clamping requested RAM to ABI limits and real device memory.
 */
data class MemoryAllocationInfo(
    val requestedMb: Int,
    val allocatedMb: Int,
    val minMb: Int,
    val deviceTotalMb: Int,
    val deviceAvailableMb: Int,
    val abiCapMb: Int,
    val clamped: Boolean,
    val reason: String?
)

/**
 * Complete, validated, ordered launch argument specification for a Minecraft invocation.
 */
data class BuiltLaunchArguments(
    val argsFormat: String, // "modern" | "legacy" | "fallback"
    val jvmArgs: List<String>,
    val gameArgs: List<String>,
    val envVars: Map<String, String>,
    val mainClass: String,
    val classpath: String,
    val memoryInfo: MemoryAllocationInfo,
    val redactedCommandPreview: String,
    val redactedJvmArgs: List<String>,
    val redactedGameArgs: List<String>,
    val warnings: List<String>
)

/**
 * Inputs required to assemble Minecraft launch arguments from official version JSON
 * (supporting both modern `arguments.{jvm,game}` and legacy `minecraftArguments`).
 */
data class LaunchArgInput(
    val versionMeta: JSONObject,
    val versionId: String,
    val mainClass: String,
    val versionType: String,
    val gameDir: File,
    val assetsDir: File,
    val assetIndexId: String,
    val librariesDir: File,
    val nativesDir: File,
    val clientJar: File,
    val classpathEntries: List<String>,
    val javaHome: File,
    val javaMajor: Int,
    val ldLibraryPath: String,
    val abi: String,
    val username: String,
    val uuid: String,
    val accessToken: String,
    val userType: String,
    val clientId: String = "0",
    val xuid: String = "0",
    val width: Int = 1280,
    val height: Int = 720,
    val requestedMemoryMb: Int = 2048,
    val loggingJvmArg: String? = null,
    val rendererId: String = "gl4es",
    val extraJvmArgsRaw: String = "",
    val loaderJvmArgs: List<String> = emptyList(),
    val loaderGameArgs: List<String> = emptyList(),
    val isDemoUser: Boolean = false,
    val launcherName: String = "NEXORA Launcher",
    val launcherVersion: String = "2.0",
    val nativeTmpDir: File? = null
)

/**
 * Unified Mojang Launch Argument Builder & Secret Redactor for Android.
 *
 * Guarantees:
 * - Reads both modern `arguments.{jvm,game}` (with OS/arch/feature rules) and legacy `minecraftArguments`.
 * - Expands all official Minecraft placeholders without truncating or dropping flag values.
 * - Converts `-cp <val>` / `-classpath <val>` into `-Djava.class.path=<val>` for JNI_CreateJavaVM.
 * - Deduplicates singleton JVM properties while preserving correct argument order.
 * - Tokenizes quoted arguments properly (never splits spaces inside quotes).
 * - Clamps JVM heap memory to real device RAM (`/proc/meminfo`) and ABI caps.
 * - Redacts authentication tokens, session strings, and secrets in every logged/displayed command.
 */
object MinecraftArgumentBuilder {

    private const val REDACTED = "<REDACTED>"

    private val SENSITIVE_GAME_FLAGS = setOf(
        "--accesstoken",
        "--auth_access_token",
        "--auth_session",
        "--session",
        "--clientid",
        "--xuid",
        "--password",
        "--secret"
    )

    private val SENSITIVE_ENV_KEY_REGEX = Regex(
        "(TOKEN|SECRET|PASSWORD|PASSWD|AUTH_KEY|API_KEY|SESSION|CREDENTIAL)",
        RegexOption.IGNORE_CASE
    )

    private val INLINE_SECRET_PROP_REGEX = Regex(
        "^((-D[^=]*(?:token|secret|password|session|credential|auth_key)=))(.*)$",
        RegexOption.IGNORE_CASE
    )

    private val JWT_REGEX = Regex("eyJ[A-Za-z0-9_-]{8,}\\.[A-Za-z0-9_-]{8,}\\.[A-Za-z0-9_-]{6,}")
    private val BEARER_REGEX = Regex("(Bearer\\s+)[A-Za-z0-9._~+/=-]+", RegexOption.IGNORE_CASE)
    private val LOCAL_OFFLINE_REGEX = Regex("local-offline-([a-fA-F0-9-]{8,})")
    private val PLACEHOLDER_REGEX = Regex("\\$\\{([a-zA-Z0-9_.-]+)\\}")
    private val UUID_HEX32_REGEX = Regex("^[a-fA-F0-9]{32}$")
    private val UUID_HYPHEN_REGEX = Regex("^[a-fA-F0-9]{8}-[a-fA-F0-9]{4}-[a-fA-F0-9]{4}-[a-fA-F0-9]{4}-[a-fA-F0-9]{12}$")

    /**
     * Builds the full validated launch argument specification from [input].
     */
    fun build(input: LaunchArgInput): BuiltLaunchArguments {
        val warnings = mutableListOf<String>()

        // 1. Validate & normalize player identity
        val safeUsername = input.username.trim().ifBlank {
            warnings.add("Username kosong, menggunakan fallback 'Player'.")
            "Player"
        }
        val normalizedUuid = normalizeUuid(input.uuid, safeUsername, warnings)
        val safeToken = input.accessToken.ifBlank { "0" }
        val safeUserType = input.userType.trim().ifBlank { "legacy" }
        val safeWidth = input.width.coerceIn(320, 3840)
        val safeHeight = input.height.coerceIn(240, 2160)
        val safeVersionType = input.versionType.trim().ifBlank { "release" }
        val archBits = if (input.abi == "armeabi-v7a") "32" else "64"

        // 2. Compute safe memory allocation from device RAM + ABI cap
        val memoryInfo = computeMemoryAllocation(input.requestedMemoryMb, input.abi)
        if (memoryInfo.clamped && memoryInfo.reason != null) {
            warnings.add(memoryInfo.reason)
        }

        // 3. Deduplicate & join classpath cleanly
        val dedupedCp = LinkedHashSet<String>()
        input.classpathEntries.forEach { entry ->
            val trimmed = entry.trim()
            if (trimmed.isNotEmpty()) dedupedCp.add(trimmed)
        }
        if (input.clientJar.absolutePath.isNotBlank()) {
            dedupedCp.add(input.clientJar.absolutePath)
        }
        val classpathStr = dedupedCp.joinToString(File.pathSeparator)

        // 4. Legacy virtual assets path (pre-1.7.3)
        val legacyVirtualDir = File(input.assetsDir, "virtual/legacy")
        val gameAssetsPath = if (legacyVirtualDir.isDirectory) {
            legacyVirtualDir.absolutePath
        } else {
            input.assetsDir.absolutePath
        }

        val uuidNoHyphen = normalizedUuid.replace("-", "")
        val placeholders = linkedMapOf(
            "auth_player_name" to safeUsername,
            "version_name" to input.versionId,
            "game_directory" to input.gameDir.absolutePath,
            "assets_root" to input.assetsDir.absolutePath,
            "game_assets" to gameAssetsPath,
            "assets_index_name" to input.assetIndexId,
            "auth_uuid" to normalizedUuid,
            "auth_access_token" to safeToken,
            "clientid" to input.clientId.ifBlank { "0" },
            "auth_xuid" to input.xuid.ifBlank { "0" },
            "user_type" to safeUserType,
            "version_type" to safeVersionType,
            "user_properties" to "{}",
            "auth_session" to "token:$safeToken:$uuidNoHyphen",
            "natives_directory" to input.nativesDir.absolutePath,
            "launcher_name" to input.launcherName,
            "launcher_version" to input.launcherVersion,
            "classpath" to classpathStr,
            "classpath_separator" to File.pathSeparator,
            "library_directory" to input.librariesDir.absolutePath,
            "resolution_width" to safeWidth.toString(),
            "resolution_height" to safeHeight.toString(),
            "primary_jar" to input.clientJar.absolutePath,
            "arch" to archBits,
            "quickPlayPath" to "",
            "quickPlaySingleplayer" to "",
            "quickPlayMultiplayer" to "",
            "quickPlayRealms" to ""
        )

        val features = mapOf(
            "has_custom_resolution" to (safeWidth > 0 && safeHeight > 0),
            "is_demo_user" to input.isDemoUser,
            "has_quick_plays_support" to false,
            "is_quick_play_singleplayer" to false,
            "is_quick_play_multiplayer" to false,
            "is_quick_play_realms" to false,
            "is_quick_play_log" to false
        )

        // 5. Read raw arguments from version JSON (modern vs legacy vs fallback)
        val argumentsObj = input.versionMeta.optJSONObject("arguments")
        val legacyStr = input.versionMeta.optString("minecraftArguments", "").trim()

        val rawJvmFromJson = mutableListOf<String>()
        val rawGameFromJson = mutableListOf<String>()
        val argsFormat: String

        when {
            argumentsObj != null && (argumentsObj.has("game") || argumentsObj.has("jvm")) -> {
                argsFormat = "modern"
                val jvmArr = argumentsObj.optJSONArray("jvm")
                if (jvmArr != null) {
                    rawJvmFromJson.addAll(evaluateArgumentArray(jvmArr, input.abi, features))
                }
                val gameArr = argumentsObj.optJSONArray("game")
                if (gameArr != null) {
                    rawGameFromJson.addAll(evaluateArgumentArray(gameArr, input.abi, features))
                }
            }
            legacyStr.isNotEmpty() -> {
                argsFormat = "legacy"
                rawGameFromJson.addAll(tokenizeCommandLine(legacyStr))
            }
            else -> {
                argsFormat = "fallback"
                warnings.add("Version JSON tidak memiliki 'arguments' maupun 'minecraftArguments'; memakai argumen standar Minecraft.")
            }
        }

        // 6. Expand placeholders in JSON JVM args, loader JVM args, and user extra JVM args
        val combinedJvm = mutableListOf<String>()
        // Always set memory & core Android OpenJDK properties first
        combinedJvm.add("-Xms${memoryInfo.minMb}M")
        combinedJvm.add("-Xmx${memoryInfo.allocatedMb}M")
        combinedJvm.add("-Djava.home=${input.javaHome.absolutePath}")
        combinedJvm.add("-Djava.library.path=${input.nativesDir.absolutePath}")
        combinedJvm.add("-Dorg.lwjgl.librarypath=${input.nativesDir.absolutePath}")
        combinedJvm.add("-Djava.awt.headless=false")
        combinedJvm.add("-Dorg.lwjgl.system.allocator=system")
        val effectiveTmpDir = (input.nativeTmpDir ?: File(input.gameDir, "tmp")).apply { mkdirs() }
        combinedJvm.add("-Djava.io.tmpdir=${effectiveTmpDir.absolutePath}")
        combinedJvm.add("-Dorg.lwjgl.system.SharedLibraryExtractPath=${effectiveTmpDir.absolutePath}")
        combinedJvm.add("-Dio.netty.native.workdir=${effectiveTmpDir.absolutePath}")
        combinedJvm.add("-Djava.net.preferIPv4Stack=true")
        combinedJvm.add("-Dminecraft.launcher.brand=${input.launcherName}")
        combinedJvm.add("-Dminecraft.launcher.version=${input.launcherVersion}")
        if (input.javaMajor >= 17) {
            combinedJvm.add("-XX:+UseG1GC")
            combinedJvm.add("-XX:+UnlockExperimentalVMOptions")
        } else {
            combinedJvm.add("-XX:+UseConcMarkSweepGC")
        }
        if (input.javaMajor >= 21) {
            combinedJvm.add("--enable-native-access=ALL-UNNAMED")
        }
        if (!input.loggingJvmArg.isNullOrBlank()) {
            combinedJvm.add(input.loggingJvmArg)
        }

        // Append expanded JVM args from version JSON (converting -cp/-classpath -> -Djava.class.path)
        val expandedJsonJvm = expandArgList(rawJvmFromJson, placeholders, warnings)
        combinedJvm.addAll(normalizeJvmArgs(expandedJsonJvm, classpathStr, warnings))

        // Append mod loader JVM args (if any)
        if (input.loaderJvmArgs.isNotEmpty()) {
            val expandedLoaderJvm = expandArgList(input.loaderJvmArgs, placeholders, warnings)
            combinedJvm.addAll(normalizeJvmArgs(expandedLoaderJvm, classpathStr, warnings))
        }

        // Append user-supplied extra JVM args (quoted tokenization safe)
        if (input.extraJvmArgsRaw.isNotBlank()) {
            val extraTokens = tokenizeCommandLine(input.extraJvmArgsRaw)
            val expandedExtra = expandArgList(extraTokens, placeholders, warnings)
            combinedJvm.addAll(normalizeJvmArgs(expandedExtra, classpathStr, warnings))
        }

        // Ensure authoritative classpath property is present once
        combinedJvm.add("-Djava.class.path=$classpathStr")

        val finalJvmArgs = deduplicateJvmArgs(combinedJvm, memoryInfo.allocatedMb, memoryInfo.minMb, warnings)

        // 7. Expand placeholders in game args and ensure all required flags exist in proper pairs/order
        val expandedJsonGame = expandArgList(rawGameFromJson, placeholders, warnings)
        val expandedLoaderGame = if (input.loaderGameArgs.isNotEmpty()) {
            expandArgList(input.loaderGameArgs, placeholders, warnings)
        } else {
            emptyList()
        }

        val finalGameArgs = finalizeGameArgs(
            baseArgs = expandedJsonGame + expandedLoaderGame,
            requiredPairs = listOf(
                "--username" to safeUsername,
                "--version" to input.versionId,
                "--gameDir" to input.gameDir.absolutePath,
                "--assetsDir" to input.assetsDir.absolutePath,
                "--assetIndex" to input.assetIndexId,
                "--uuid" to normalizedUuid,
                "--accessToken" to safeToken,
                "--userType" to safeUserType,
                "--versionType" to safeVersionType,
                "--width" to safeWidth.toString(),
                "--height" to safeHeight.toString()
            ),
            warnings = warnings
        )

        // 8. Build environment variables required on Android OpenJDK / LWJGL / OpenAL / Voice Chat mods
        val alsoftConf = writeOpenAlVoiceConfig(effectiveTmpDir)
        val envVars = linkedMapOf(
            "HOME" to input.gameDir.absolutePath,
            "TMPDIR" to effectiveTmpDir.absolutePath,
            "NEXORA_VOICE_TMPDIR" to effectiveTmpDir.absolutePath,
            "USER" to safeUsername,
            "JAVA_HOME" to input.javaHome.absolutePath,
            "LD_LIBRARY_PATH" to input.ldLibraryPath,
            "NEXORA_GAME_DIR" to input.gameDir.absolutePath,
            "ALSOFT_DRIVERS" to "opensl,null",
            "ALSOFT_CONF" to alsoftConf.absolutePath,
            "ALSOFT_LOGLEVEL" to "2",
            "LC_ALL" to "C.UTF-8"
        )
        when (input.rendererId.lowercase()) {
            "krypton" -> {
                envVars["NEXORA_RENDERER"] = "krypton"
                envVars["LIBGL_ES"] = "3"
                envVars["KRYPTON_CORE_PROFILE"] = "1"
            }
            "gl4es" -> {
                envVars["NEXORA_RENDERER"] = "gl4es"
                envVars["LIBGL_ES"] = "2"
                envVars["LIBGL_GL"] = "21"
                envVars["LIBGL_MIPMAP"] = "3"
                envVars["LIBGL_NOERROR"] = "1"
            }
            "kopper_zink" -> {
                envVars["NEXORA_RENDERER"] = "kopper_zink"
                envVars["GALLIUM_DRIVER"] = "zink"
                envVars["MESA_LOADER_DRIVER_OVERRIDE"] = "zink"
                envVars["MESA_GL_VERSION_OVERRIDE"] = "4.6"
                envVars["MESA_GLSL_VERSION_OVERRIDE"] = "460"
            }
            "mobileglues" -> {
                envVars["NEXORA_RENDERER"] = "mobileglues"
                envVars["MG_DIR_PATH"] = "renderers/mobileglues"
                envVars["MG_ENABLE_MULTIDRAW"] = "1"
            }
            "virglrenderer" -> {
                envVars["NEXORA_RENDERER"] = "virglrenderer"
                envVars["GALLIUM_DRIVER"] = "virpipe"
                envVars["VTEST_USE_EGL_SURFACELESS"] = "1"
            }
            "freedreno" -> {
                envVars["NEXORA_RENDERER"] = "freedreno"
                envVars["GALLIUM_DRIVER"] = "freedreno"
                envVars["FD_MESA_DEBUG"] = "noconform"
            }
            "panfrost" -> {
                envVars["NEXORA_RENDERER"] = "panfrost"
                envVars["GALLIUM_DRIVER"] = "panfrost"
                envVars["PAN_MESA_DEBUG"] = "gl3"
            }
            else -> {
                if (input.rendererId.isNotBlank()) {
                    envVars["NEXORA_RENDERER"] = input.rendererId
                }
            }
        }

        // 9. Produce redacted command line & arg arrays for safe logging/UI preview
        val redactedJvmArgs = redactArgs(finalJvmArgs)
        val redactedGameArgs = redactArgs(finalGameArgs)
        val javaExec = File(input.javaHome, "bin/java").absolutePath
        val fullCommandTokens = mutableListOf(javaExec)
        fullCommandTokens.addAll(redactedJvmArgs)
        fullCommandTokens.add(input.mainClass)
        fullCommandTokens.addAll(redactedGameArgs)
        val redactedCommandPreview = fullCommandTokens.joinToString(" ") { shellQuote(it) }

        return BuiltLaunchArguments(
            argsFormat = argsFormat,
            jvmArgs = finalJvmArgs,
            gameArgs = finalGameArgs,
            envVars = envVars,
            mainClass = input.mainClass,
            classpath = classpathStr,
            memoryInfo = memoryInfo,
            redactedCommandPreview = redactedCommandPreview,
            redactedJvmArgs = redactedJvmArgs,
            redactedGameArgs = redactedGameArgs,
            warnings = warnings.distinct()
        )
    }

    /**
     * Evaluates a modern Mojang `arguments.jvm` or `arguments.game` JSONArray.
     */
    fun evaluateArgumentArray(
        arr: JSONArray,
        abi: String,
        features: Map<String, Boolean>
    ): List<String> {
        val out = mutableListOf<String>()
        for (i in 0 until arr.length()) {
            val item = arr.opt(i) ?: continue
            when (item) {
                is String -> out.add(item)
                is JSONObject -> {
                    val rules = item.optJSONArray("rules")
                    if (!isRuleListAllowed(rules, abi, features)) continue
                    val value = item.opt("value") ?: continue
                    when (value) {
                        is String -> out.add(value)
                        is JSONArray -> {
                            for (j in 0 until value.length()) {
                                val s = value.optString(j, "")
                                if (s.isNotEmpty()) out.add(s)
                            }
                        }
                    }
                }
            }
        }
        return out
    }

    /**
     * Evaluates Mojang argument `rules` against Android (Linux + target ABI) and runtime features.
     */
    fun isRuleListAllowed(
        rules: JSONArray?,
        abi: String,
        features: Map<String, Boolean>
    ): Boolean {
        if (rules == null || rules.length() == 0) return true
        val targetArch = if (abi == "armeabi-v7a") "arm" else "aarch64"
        val osVersion = System.getProperty("os.version").orEmpty()
        var allowed = false

        for (i in 0 until rules.length()) {
            val rule = rules.optJSONObject(i) ?: continue
            val osObj = rule.optJSONObject("os")
            val osMatch = if (osObj == null) {
                true
            } else {
                val osName = osObj.optString("name", "").lowercase(Locale.US)
                val osArch = osObj.optString("arch", "").lowercase(Locale.US)
                val osVerPattern = osObj.optString("version", "")

                val nameOk = osName.isEmpty() || osName == "linux"
                val archOk = osArch.isEmpty() ||
                    osArch == targetArch ||
                    (osArch == "arm64" && targetArch == "aarch64") ||
                    (osArch == "arm32" && targetArch == "arm") ||
                    (osArch == "x86" && targetArch == "arm") // never treat ARM64 as x86
                val verOk = osVerPattern.isEmpty() || runCatching {
                    Regex(osVerPattern).containsMatchIn(osVersion)
                }.getOrDefault(false)
                nameOk && archOk && verOk
            }

            val featObj = rule.optJSONObject("features")
            val featMatch = if (featObj == null || featObj.length() == 0) {
                true
            } else {
                var allOk = true
                val keys = featObj.keys()
                while (keys.hasNext()) {
                    val k = keys.next()
                    val expected = featObj.optBoolean(k, false)
                    val actual = features[k] ?: false
                    if (expected != actual) {
                        allOk = false
                        break
                    }
                }
                allOk
            }

            if (osMatch && featMatch) {
                allowed = rule.optString("action", "disallow") == "allow"
            }
        }
        return allowed
    }

    /**
     * Tokenizes a command line string while preserving single/double-quoted segments and escapes.
     */
    fun tokenizeCommandLine(raw: String): List<String> {
        val tokens = mutableListOf<String>()
        val cur = StringBuilder()
        var inSingle = false
        var inDouble = false
        var escaped = false
        var hasToken = false

        for (ch in raw) {
            if (escaped) {
                cur.append(ch)
                escaped = false
                hasToken = true
                continue
            }
            when {
                ch == '\\' && !inSingle -> {
                    escaped = true
                    hasToken = true
                }
                ch == '\'' && !inDouble -> {
                    inSingle = !inSingle
                    hasToken = true
                }
                ch == '"' && !inSingle -> {
                    inDouble = !inDouble
                    hasToken = true
                }
                ch.isWhitespace() && !inSingle && !inDouble -> {
                    if (hasToken) {
                        tokens.add(cur.toString())
                        cur.setLength(0)
                        hasToken = false
                    }
                }
                else -> {
                    cur.append(ch)
                    hasToken = true
                }
            }
        }
        if (escaped) cur.append('\\')
        if (hasToken) tokens.add(cur.toString())
        return tokens
    }

    /**
     * Computes safe JVM heap memory allocation from `/proc/meminfo` and ABI cap.
     */
    fun computeMemoryAllocation(requestedMb: Int, abi: String): MemoryAllocationInfo {
        val abiCap = if (abi == "armeabi-v7a") 1536 else 8192
        val (totalMb, availMb) = readDeviceMemoryMb()
        val deviceCap = if (totalMb > 0) {
            // Reserve at least 30% (minimum 512 MB) for Android OS & graphics drivers
            ((totalMb * 70L) / 100L).toInt().coerceAtLeast(512).coerceAtMost(abiCap)
        } else {
            abiCap
        }
        val effectiveCap = minOf(abiCap, deviceCap)
        val safeRequested = requestedMb.coerceAtLeast(256)
        val allocated = safeRequested.coerceIn(512.coerceAtMost(effectiveCap), effectiveCap)
        val minMb = allocated.coerceAtMost(512).coerceAtLeast(256)
        val clamped = allocated != safeRequested
        val reason = when {
            safeRequested > abiCap ->
                "Memori diminta ${safeRequested}MB melebihi batas arsitektur $abi (${abiCap}MB); disesuaikan ke ${allocated}MB."
            totalMb > 0 && safeRequested > deviceCap ->
                "Memori diminta ${safeRequested}MB melebihi batas aman perangkat (${deviceCap}MB dari ${totalMb}MB RAM); disesuaikan ke ${allocated}MB."
            safeRequested < 512 && allocated == 512 ->
                "Memori diminta ${safeRequested}MB dinaikkan ke minimum aman 512MB."
            else -> null
        }
        return MemoryAllocationInfo(
            requestedMb = safeRequested,
            allocatedMb = allocated,
            minMb = minMb,
            deviceTotalMb = totalMb,
            deviceAvailableMb = availMb,
            abiCapMb = abiCap,
            clamped = clamped,
            reason = reason
        )
    }

    private fun readDeviceMemoryMb(): Pair<Int, Int> {
        val meminfo = File("/proc/meminfo")
        if (!meminfo.isFile || !meminfo.canRead()) return 0 to 0
        return runCatching {
            var totalKb = 0L
            var availKb = 0L
            meminfo.useLines { lines ->
                for (line in lines) {
                    if (line.startsWith("MemTotal:")) {
                        totalKb = line.replace(Regex("[^0-9]"), "").toLongOrNull() ?: 0L
                    } else if (line.startsWith("MemAvailable:")) {
                        availKb = line.replace(Regex("[^0-9]"), "").toLongOrNull() ?: 0L
                    }
                    if (totalKb > 0L && availKb > 0L) break
                }
            }
            (totalKb / 1024L).toInt() to (availKb / 1024L).toInt()
        }.getOrDefault(0 to 0)
    }

    private fun normalizeUuid(rawUuid: String, username: String, warnings: MutableList<String>): String {
        val clean = rawUuid.trim()
        if (UUID_HYPHEN_REGEX.matches(clean)) return clean.lowercase(Locale.US)
        if (UUID_HEX32_REGEX.matches(clean)) {
            val h = clean.lowercase(Locale.US)
            return "${h.substring(0, 8)}-${h.substring(8, 12)}-${h.substring(12, 16)}-${h.substring(16, 20)}-${h.substring(20, 32)}"
        }
        val fallback = UUID.nameUUIDFromBytes("OfflinePlayer:$username".toByteArray(StandardCharsets.UTF_8)).toString()
        warnings.add("UUID '${clean.ifEmpty { "(kosong)" }}' tidak valid; memakai UUID offline deterministik.")
        return fallback
    }

    private fun expandArgList(
        args: List<String>,
        placeholders: Map<String, String>,
        warnings: MutableList<String>
    ): List<String> = args.map { token ->
        PLACEHOLDER_REGEX.replace(token) { m ->
            val key = m.groupValues[1]
            val value = placeholders[key]
            if (value != null) {
                value
            } else {
                warnings.add("Placeholder tidak dikenal tetap dipertahankan: \${$key}")
                m.value
            }
        }
    }

    /**
     * Converts `-cp <val>` / `-classpath <val>` into `-Djava.class.path=<val>` for JNI_CreateJavaVM
     * and skips incompatible desktop-only JVM flags (macOS/Windows).
     */
    private fun normalizeJvmArgs(
        args: List<String>,
        fallbackClasspath: String,
        warnings: MutableList<String>
    ): List<String> {
        val out = mutableListOf<String>()
        var i = 0
        while (i < args.size) {
            val token = args[i]
            when {
                token == "-cp" || token == "-classpath" -> {
                    val nextVal = args.getOrNull(i + 1)
                    if (nextVal != null) {
                        out.add("-Djava.class.path=${nextVal.ifBlank { fallbackClasspath }}")
                        i += 2
                    } else {
                        warnings.add("Flag $token kehilangan nilai classpath; menggunakan classpath hasil verifikasi.")
                        out.add("-Djava.class.path=$fallbackClasspath")
                        i += 1
                    }
                }
                token == "-XstartOnFirstThread" -> {
                    i += 1 // macOS only
                }
                token.startsWith("-XX:HeapDumpPath=MojangTricksIntelDriversForPerformance") -> {
                    i += 1 // Windows Intel workaround
                }
                token.startsWith("-Dos.name=Windows") || token.startsWith("-Dos.version=") -> {
                    i += 1
                }
                else -> {
                    out.add(token)
                    i += 1
                }
            }
        }
        return out
    }

    private fun deduplicateJvmArgs(
        rawArgs: List<String>,
        allocatedMaxMb: Int,
        minMb: Int,
        warnings: MutableList<String>
    ): List<String> {
        // Track last index for singleton prefixes so the most specific override wins while keeping order
        val singletonPrefixes = listOf(
            "-Xms",
            "-Xmx",
            "-Djava.home=",
            "-Djava.library.path=",
            "-Dorg.lwjgl.librarypath=",
            "-Djava.class.path=",
            "-Dlog4j.configurationFile=",
            "-Djava.awt.headless=",
            "-Djava.io.tmpdir=",
            "-Dorg.lwjgl.system.SharedLibraryExtractPath=",
            "-Dio.netty.native.workdir=",
            "-Djava.net.preferIPv4Stack=",
            "-Dminecraft.launcher.brand=",
            "-Dminecraft.launcher.version="
        )
        val lastByKey = mutableMapOf<String, String>()
        val result = mutableListOf<String>()

        for (arg in rawArgs) {
            if (arg.isBlank()) continue
            val matchedPrefix = singletonPrefixes.firstOrNull { p ->
                if (p == "-Xms" || p == "-Xmx") arg.startsWith(p) else arg.startsWith(p)
            }
            if (matchedPrefix != null) {
                if (matchedPrefix == "-Xmx" && lastByKey.containsKey("-Xmx")) {
                    warnings.add("Ditemukan duplikat -Xmx; nilai terakhir (${arg}) diprioritaskan namun tetap dalam batas perangkat bila perlu.")
                }
                lastByKey[matchedPrefix] = arg
            } else if (!result.contains(arg)) {
                result.add(arg)
            }
        }

        // Enforce clamped heap bounds even if user extraJvmArgs tried to override -Xmx
        val xmxEntry = "-Xmx${allocatedMaxMb}M"
        val xmsEntry = "-Xms${minMb}M"
        lastByKey["-Xms"] = xmsEntry
        lastByKey["-Xmx"] = xmxEntry

        val ordered = mutableListOf<String>()
        val leadingOrder = listOf(
            "-Xms",
            "-Xmx",
            "-Djava.home=",
            "-Djava.library.path=",
            "-Dorg.lwjgl.librarypath=",
            "-Djava.awt.headless=",
            "-Dminecraft.launcher.brand=",
            "-Dminecraft.launcher.version=",
            "-Dlog4j.configurationFile="
        )
        leadingOrder.forEach { k ->
            lastByKey.remove(k)?.let { ordered.add(it) }
        }
        ordered.addAll(result)
        // Always place -Djava.class.path at the end of JVM options
        lastByKey.remove("-Djava.class.path=")?.let { ordered.add(it) }
        lastByKey.values.forEach { ordered.add(it) }
        return ordered
    }

    private fun finalizeGameArgs(
        baseArgs: List<String>,
        requiredPairs: List<Pair<String, String>>,
        warnings: MutableList<String>
    ): List<String> {
        val out = mutableListOf<String>()
        val requiredMap = requiredPairs.toMap(LinkedHashMap())
        val seenFlags = mutableSetOf<String>()

        var i = 0
        while (i < baseArgs.size) {
            val token = baseArgs[i]
            if (token.startsWith("--") && token.contains("=")) {
                val eqIdx = token.indexOf('=')
                val flag = token.substring(0, eqIdx)
                val value = token.substring(eqIdx + 1)
                if (requiredMap.containsKey(flag)) {
                    if (!seenFlags.add(flag)) {
                        i += 1
                        continue
                    }
                    out.add(flag)
                    out.add(value.ifEmpty { requiredMap[flag].orEmpty() })
                } else {
                    out.add(token)
                }
                i += 1
                continue
            }

            if (requiredMap.containsKey(token)) {
                val next = baseArgs.getOrNull(i + 1)
                if (!seenFlags.add(token)) {
                    i += if (next != null && !next.startsWith("--")) 2 else 1
                    continue
                }
                out.add(token)
                if (next != null && !next.startsWith("--")) {
                    out.add(next)
                    i += 2
                } else {
                    val fallbackVal = requiredMap[token].orEmpty()
                    warnings.add("Argumen '$token' kehilangan nilai di version JSON; diisi otomatis.")
                    out.add(fallbackVal)
                    i += 1
                }
                continue
            }

            // Skip dangling empty-value quickPlay flags so Minecraft CLI parser does not crash
            if (token.startsWith("--quickPlay")) {
                val next = baseArgs.getOrNull(i + 1)
                if (next.isNullOrEmpty()) {
                    i += if (next != null) 2 else 1
                    continue
                }
            }

            out.add(token)
            i += 1
        }

        // Append any missing required pairs in canonical Minecraft order
        for ((flag, value) in requiredPairs) {
            if (seenFlags.add(flag)) {
                out.add(flag)
                out.add(value)
            }
        }
        return out
    }

    /**
     * Redacts authentication tokens, session strings, and secret values from a CLI argument array.
     */
    fun redactArgs(args: List<String>): List<String> {
        val out = mutableListOf<String>()
        var redactNext = false
        for (arg in args) {
            if (redactNext) {
                out.add(REDACTED)
                redactNext = false
                continue
            }
            val lower = arg.lowercase(Locale.US)
            if (SENSITIVE_GAME_FLAGS.contains(lower)) {
                out.add(arg)
                redactNext = true
                continue
            }
            val eqIdx = arg.indexOf('=')
            if (eqIdx > 0 && SENSITIVE_GAME_FLAGS.contains(lower.substring(0, eqIdx))) {
                out.add("${arg.substring(0, eqIdx)}=$REDACTED")
                continue
            }
            out.add(redactText(arg))
        }
        return out
    }

    /**
     * Redacts sensitive key/value pairs inside free-form log lines and JVM properties.
     */
    fun redactText(input: String): String {
        var text = INLINE_SECRET_PROP_REGEX.replace(input) { m -> "${m.groupValues[1]}$REDACTED" }
        text = JWT_REGEX.replace(text, REDACTED)
        text = BEARER_REGEX.replace(text) { m -> "${m.groupValues[1]}$REDACTED" }
        text = LOCAL_OFFLINE_REGEX.replace(text) { m -> "local-offline-${m.groupValues[1].take(8)}…" }
        return text
    }

    /**
     * Returns a copy of [envVars] with sensitive values masked for safe logging.
     */
    fun redactEnv(envVars: Map<String, String>): Map<String, String> =
        envVars.mapValues { (k, v) ->
            if (SENSITIVE_ENV_KEY_REGEX.containsMatchIn(k)) REDACTED else redactText(v)
        }

    private fun writeOpenAlVoiceConfig(tmpDir: File): File {
        val confFile = File(tmpDir, "alsoft.conf")
        val content = """
            [general]
            drivers = opensl,null
            frequency = 48000
            sample-type = int16
            allow-moves = true
            hrtf = false
            periods = 3
        """.trimIndent() + "\n"
        runCatching {
            confFile.writeText(content, StandardCharsets.UTF_8)
        }
        return confFile
    }

    private fun shellQuote(token: String): String {
        if (token.isEmpty()) return "''"
        return if (token.all { it.isLetterOrDigit() || it in "._-/:=@+" }) {
            token
        } else {
            "'" + token.replace("'", "'\"'\"'") + "'"
        }
    }
}
