package com.nexora.launcher.javaengine

import android.content.Context
import android.os.Build
import com.nexora.launcher.bridge.NativeBridge
import org.json.JSONObject
import java.io.File
import java.io.RandomAccessFile

data class JavaRuntimeSpec(
    val id: String,
    val majorVersion: Int,
    val label: String,
    val supportedAbis: List<String>,
    val javaHome: File,
    val libjvmFile: File,
    val ldLibraryPath: String,
    val installed: Boolean,
    val abiValid: Boolean,
    val releaseVersion: String?,
    val nativeLibsOk: Int,
    val nativeLibsTotal: Int,
    val missingNativeLibs: List<String>,
    val experimental: Boolean
)

/**
 * Pure Kotlin/Java Runtime Manager for Android OpenJDK (Java 8, 17, 21, 25).
 * Supports both arm64-v8a and armeabi-v7a across all four versions with dynamic
 * layout discovery, native library verification, and isolated JVM boot testing.
 */
class JavaRuntimeManager(private val runtimeRootDir: File) {

    fun primaryAbi(): String {
        val supported = Build.SUPPORTED_ABIS.toList()
        return when {
            supported.contains("arm64-v8a") -> "arm64-v8a"
            supported.contains("armeabi-v7a") -> "armeabi-v7a"
            else -> supported.firstOrNull() ?: "arm64-v8a"
        }
    }

    fun recommendForMinecraft(mcVersion: String, metadataJavaMajor: Int = 0, allowExperimental25: Boolean = false): String {
        if (allowExperimental25 && metadataJavaMajor >= 25) return "internal-25"
        if (metadataJavaMajor >= 25) return "internal-25"
        if (metadataJavaMajor in 21..24) return "internal-21"
        if (metadataJavaMajor in 17..20) return "internal-17"
        if (metadataJavaMajor in 8..16) return "internal-8"

        val clean = mcVersion.substringBefore('-').trim()
        val parts = clean.split('.')
        val maj = parts.getOrNull(0)?.toIntOrNull() ?: return "internal-8"
        val min = parts.getOrNull(1)?.toIntOrNull() ?: 0
        val patch = parts.getOrNull(2)?.toIntOrNull() ?: 0

        return when {
            maj >= 25 -> "internal-25"
            maj == 1 && min <= 16 -> "internal-8"
            maj == 1 && (min <= 19 || (min == 20 && patch <= 4)) -> "internal-17"
            else -> "internal-21"
        }
    }

    fun inspectRuntime(runtimeId: String, targetAbi: String = primaryAbi()): JavaRuntimeSpec {
        val major = when (runtimeId) {
            "internal-8" -> 8
            "internal-17" -> 17
            "internal-25" -> 25
            else -> 21
        }
        // AngelAuraMC provides Android-compatible builds for both arm64-v8a and armeabi-v7a on Java 8, 17, 21, and 25
        val supportedAbis = listOf("arm64-v8a", "armeabi-v7a")
        val runtimeBase = File(runtimeRootDir, runtimeId)
        val archSubdir = if (targetAbi == "armeabi-v7a") "arm" else "aarch64"

        // Dynamically discover real libjvm.so & javaHome (supports server/client & nested archive roots)
        val discoveredJvm = findFileRecursive(runtimeBase, "libjvm.so", 6)
        val defaultJvm = if (major == 8) {
            File(runtimeBase, "lib/$archSubdir/server/libjvm.so")
        } else {
            File(runtimeBase, "lib/server/libjvm.so")
        }
        val libjvmFile = discoveredJvm ?: defaultJvm
        val javaHome = if (discoveredJvm != null) findJavaHome(discoveredJvm, runtimeBase) else runtimeBase
        val ldLibraryPath = buildLdLibraryPath(javaHome, libjvmFile)

        val missingLibs = mutableListOf<String>()
        var nativeOk = 0
        val installed = discoveredJvm != null && discoveredJvm.length() > 1024L
        if (installed) {
            for (libName in REQUIRED_NATIVE_LIBS) {
                val found = if (libName == "libjvm.so") discoveredJvm else findFileRecursive(javaHome, libName, 6)
                if (found != null && found.length() > 0L && verifyElfMachine(found, targetAbi)) {
                    nativeOk++
                } else {
                    missingLibs.add(libName)
                }
            }
        } else {
            missingLibs.addAll(REQUIRED_NATIVE_LIBS)
        }

        val releaseVersion = parseReleaseVersion(File(javaHome, "release"))
        val abiValid = installed &&
            verifyElfMachine(libjvmFile, targetAbi) &&
            (releaseVersion == null || JvmProbeService.versionMatchesMajor(releaseVersion, major))

        return JavaRuntimeSpec(
            id = runtimeId,
            majorVersion = major,
            label = "Android OpenJDK $major ($runtimeId)",
            supportedAbis = supportedAbis,
            javaHome = javaHome,
            libjvmFile = libjvmFile,
            ldLibraryPath = ldLibraryPath,
            installed = installed,
            abiValid = abiValid,
            releaseVersion = releaseVersion,
            nativeLibsOk = nativeOk,
            nativeLibsTotal = REQUIRED_NATIVE_LIBS.size,
            missingNativeLibs = missingLibs,
            experimental = runtimeId == "internal-25"
        )
    }

    fun listRuntimes(targetAbi: String = primaryAbi()): List<JavaRuntimeSpec> =
        listOf("internal-8", "internal-17", "internal-21", "internal-25").map {
            inspectRuntime(it, targetAbi)
        }

    fun buildJvmArgs(
        spec: JavaRuntimeSpec,
        maxMemoryMb: Int,
        nativesDir: File,
        extraJvmArgs: String,
        targetAbi: String = primaryAbi()
    ): Array<String> {
        val abiCap = if (targetAbi == "armeabi-v7a") 1536 else 8192
        val maxRam = maxMemoryMb.coerceIn(512, abiCap)
        val minRam = maxRam.coerceAtMost(512).coerceAtLeast(256)

        val args = mutableListOf(
            "-Xms${minRam}M",
            "-Xmx${maxRam}M",
            "-Djava.home=${spec.javaHome.absolutePath}",
            "-Djava.library.path=${nativesDir.absolutePath}",
            "-Dorg.lwjgl.librarypath=${nativesDir.absolutePath}",
            "-Djava.awt.headless=false",
            "-Dorg.lwjgl.system.allocator=system"
        )
        if (spec.majorVersion >= 17) {
            args.add("-XX:+UseG1GC")
            args.add("-XX:+UnlockExperimentalVMOptions")
        } else {
            args.add("-XX:+UseConcMarkSweepGC")
        }
        if (spec.majorVersion >= 21) {
            args.add("--enable-native-access=ALL-UNNAMED")
        }
        extraJvmArgs.split(Regex("\\s+")).filter { it.isNotBlank() }.forEach { token ->
            if (!args.contains(token)) args.add(token)
        }
        return args.toTypedArray()
    }

    /**
     * Runs a real JVM boot verification inside an isolated `:jvmprobe` Android process
     * so Java 8, 17, 21, and 25 can all be tested independently without colliding.
     */
    fun runIsolatedJvmVerification(context: Context, spec: JavaRuntimeSpec): String {
        if (!spec.installed) {
            return JSONObject()
                .put("ok", false)
                .put("error", "Java Runtime Error: libjvm.so belum terpasang untuk ${spec.label}")
                .toString()
        }
        if (!spec.abiValid) {
            return JSONObject()
                .put("ok", false)
                .put("error", "Native Loading Error: Arsitektur libjvm.so atau versi release tidak cocok untuk ${spec.label}")
                .toString()
        }
        if (spec.missingNativeLibs.isNotEmpty()) {
            return JSONObject()
                .put("ok", false)
                .put("error", "Native library belum lengkap: ${spec.missingNativeLibs.joinToString(", ")}")
                .toString()
        }
        return JvmProbeService.runProbeBlocking(
            context = context,
            expectedMajor = spec.majorVersion,
            libjvmPath = spec.libjvmFile.absolutePath,
            javaHome = spec.javaHome.absolutePath,
            ldLibraryPath = spec.ldLibraryPath
        ).toString()
    }

    fun runLiveJvmVerification(spec: JavaRuntimeSpec): String {
        if (!spec.installed) {
            return """{"ok":false,"error":"Java Runtime Error: libjvm.so not installed at ${spec.libjvmFile.absolutePath}"}"""
        }
        if (!spec.abiValid) {
            return """{"ok":false,"error":"Native Loading Error: libjvm.so ELF architecture mismatch"}"""
        }
        if (!NativeBridge.isJavaEngineReady()) {
            return """{"ok":false,"error":"Native Loading Error: libnexora_renderer.so not loaded"}"""
        }
        val testArgs = mutableListOf("-Xms64M", "-Xmx192M", "-Djava.home=${spec.javaHome.absolutePath}")
        if (spec.majorVersion >= 21) testArgs.add("--enable-native-access=ALL-UNNAMED")
        return NativeBridge.nativeTestJvmBoot(
            libjvmPath = spec.libjvmFile.absolutePath,
            javaHome = spec.javaHome.absolutePath,
            ldLibraryPath = spec.ldLibraryPath,
            jvmArgs = testArgs.toTypedArray()
        )
    }

    private fun verifyElfMachine(file: File, expectedAbi: String): Boolean = runCatching {
        RandomAccessFile(file, "r").use { raf ->
            if (raf.length() < 20) return false
            val header = ByteArray(20)
            raf.readFully(header)
            if (header[0] != 0x7F.toByte() || header[1] != 'E'.code.toByte() ||
                header[2] != 'L'.code.toByte() || header[3] != 'F'.code.toByte()
            ) return false
            val eMachine = (header[18].toInt() and 0xFF) or ((header[19].toInt() and 0xFF) shl 8)
            when (expectedAbi) {
                "arm64-v8a" -> eMachine == 183
                "armeabi-v7a" -> eMachine == 40
                else -> false
            }
        }
    }.getOrDefault(false)

    companion object {
        val REQUIRED_NATIVE_LIBS = listOf(
            "libjvm.so",
            "libjava.so",
            "libjli.so",
            "libverify.so",
            "libnet.so",
            "libnio.so",
            "libzip.so"
        )

        fun findFileRecursive(dir: File, name: String, maxDepth: Int): File? {
            if (maxDepth < 0 || !dir.isDirectory) return null
            val children = dir.listFiles() ?: return null
            for (c in children) {
                if (c.isFile && c.name == name) return c
            }
            for (c in children) {
                if (c.isDirectory) {
                    val found = findFileRecursive(c, name, maxDepth - 1)
                    if (found != null) return found
                }
            }
            return null
        }

        fun findJavaHome(libJvm: File, fallbackRoot: File): File {
            var cur: File? = libJvm.parentFile
            repeat(6) {
                if (cur == null) return@repeat
                val hasRelease = File(cur, "release").exists()
                val hasBinJava = File(cur, "bin/java").exists()
                val hasLib = File(cur, "lib").isDirectory
                if ((hasRelease || hasBinJava) && hasLib) return cur!!
                cur = cur?.parentFile
            }
            return fallbackRoot
        }

        fun buildLdLibraryPath(javaHome: File, libJvm: File): String {
            val dirs = linkedSetOf<String>()
            libJvm.parentFile?.absolutePath?.let { dirs.add(it) }
            listOf(
                "lib",
                "lib/server",
                "lib/client",
                "lib/jli",
                "lib/aarch64",
                "lib/aarch64/server",
                "lib/aarch64/client",
                "lib/aarch64/jli",
                "lib/arm",
                "lib/arm/server",
                "lib/arm/client",
                "lib/arm/jli"
            ).forEach { rel ->
                File(javaHome, rel).takeIf { it.isDirectory }?.let { dirs.add(it.absolutePath) }
            }
            return dirs.joinToString(":")
        }

        fun parseReleaseVersion(releaseFile: File): String? {
            if (!releaseFile.exists()) return null
            return runCatching {
                val match = Regex("""^JAVA_VERSION="?([^"\r\n]+)"?""", RegexOption.MULTILINE)
                    .find(releaseFile.readText(Charsets.UTF_8))
                match?.groupValues?.getOrNull(1)?.trim()
            }.getOrNull()
        }
    }
}
