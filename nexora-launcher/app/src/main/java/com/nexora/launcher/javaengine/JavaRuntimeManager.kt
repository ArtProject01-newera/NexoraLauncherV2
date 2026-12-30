package com.nexora.launcher.javaengine

import android.os.Build
import com.nexora.launcher.bridge.NativeBridge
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
    val experimental: Boolean
)

/**
 * Pure Kotlin/Java Runtime Manager for Android OpenJDK (Java 8, 17, 21, 25).
 * Replaces Rust-coupled runtime resolution for the primary Java Engine.
 */
class JavaRuntimeManager(private val runtimeRootDir: File) {

    fun primaryAbi(): String {
        val supported = Build.SUPPORTED_ABIS.toList()
        return when {
            supported.contains("arm64-v8a") -> "arm64-v8a"
            supported.contains("armeabi-v7a") -> "armeabi-v7a"
            else -> "arm64-v8a"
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
        val supportedAbis = if (major <= 17) listOf("arm64-v8a", "armeabi-v7a") else listOf("arm64-v8a")
        val javaHome = File(runtimeRootDir, runtimeId)
        val archSubdir = if (targetAbi == "armeabi-v7a") "arm" else "aarch64"
        val libjvmFile = if (major == 8) {
            File(javaHome, "lib/$archSubdir/server/libjvm.so")
        } else {
            File(javaHome, "lib/server/libjvm.so")
        }
        val ldLibraryPath = if (major == 8) {
            listOf(
                File(javaHome, "lib").absolutePath,
                File(javaHome, "lib/$archSubdir").absolutePath,
                File(javaHome, "lib/$archSubdir/server").absolutePath,
                File(javaHome, "lib/$archSubdir/jli").absolutePath
            ).joinToString(":")
        } else {
            listOf(
                File(javaHome, "lib").absolutePath,
                File(javaHome, "lib/server").absolutePath,
                File(javaHome, "lib/jli").absolutePath
            ).joinToString(":")
        }

        val installed = libjvmFile.exists() && libjvmFile.length() > 1024L
        val abiValid = installed && verifyElfMachine(libjvmFile, targetAbi)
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
        val testArgs = arrayOf("-Xms128M", "-Xmx256M", "-Djava.home=${spec.javaHome.absolutePath}")
        return NativeBridge.nativeTestJvmBoot(
            libjvmPath = spec.libjvmFile.absolutePath,
            javaHome = spec.javaHome.absolutePath,
            ldLibraryPath = spec.ldLibraryPath,
            jvmArgs = testArgs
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
}
