package com.nexora.launcher.javaengine

import android.content.Context
import android.os.Build
import com.nexora.launcher.bridge.NativeBridge
import org.apache.commons.compress.archivers.tar.TarArchiveInputStream
import org.json.JSONArray
import org.json.JSONObject
import org.tukaani.xz.XZInputStream
import java.io.BufferedInputStream
import java.io.File
import java.io.FileInputStream
import java.io.FileOutputStream
import java.io.RandomAccessFile
import java.security.MessageDigest
import java.util.concurrent.atomic.AtomicBoolean

enum class RuntimeHealthStatus(val label: String) {
    READY("Siap digunakan"),
    UNVERIFIED("Belum terverifikasi JVM"),
    MISSING("Belum terpasang"),
    CORRUPTED("File rusak / tidak valid"),
    ABI_MISMATCH("Arsitektur CPU tidak cocok"),
    VERSION_MISMATCH("Versi Java tidak cocok"),
    MISSING_LIBS("Dependensi native belum lengkap"),
    CONFIG_INVALID("runtime_config.json tidak valid"),
    PERMISSION_ERROR("Izin baca/eksekusi ditolak"),
    UNSUPPORTED_ANDROID("Versi Android tidak didukung")
}

data class JavaRuntimeSpec(
    val id: String,
    val majorVersion: Int,
    val label: String,
    val targetAbi: String,
    val supportedAbis: List<String>,
    val runtimeRootDir: File,
    val javaHome: File,
    val libjvmFile: File,
    val javaBinFile: File?,
    val configFile: File,
    val ldLibraryPath: String,
    val installed: Boolean,
    val abiValid: Boolean,
    val releaseVersion: String?,
    val releaseOsArch: String?,
    val elfClass: Int?,
    val elfMachine: Int?,
    val runtimeConfigValid: Boolean,
    val jvmVerified: Boolean,
    val active: Boolean,
    val status: RuntimeHealthStatus,
    val errorReason: String?,
    val testSummary: String?,
    val testedAtMs: Long,
    val nativeLibsOk: Int,
    val nativeLibsTotal: Int,
    val missingNativeLibs: List<String>,
    val mismatchedNativeLibs: List<String>,
    val experimental: Boolean
) {
    val isRunnable: Boolean
        get() = active &&
            installed &&
            abiValid &&
            missingNativeLibs.isEmpty() &&
            mismatchedNativeLibs.isEmpty() &&
            runtimeConfigValid &&
            jvmVerified
}

data class RuntimeSelectionResult(
    val ok: Boolean,
    val runtimeId: String,
    val majorVersion: Int,
    val targetAbi: String,
    val spec: JavaRuntimeSpec?,
    val warning: String?,
    val error: String?
)

/**
 * Pure Kotlin/Java Runtime Manager for Android OpenJDK (Java 8, 17, 21, 25).
 *
 * Enforces Android 8.0+ (API 26+), strict dual-ABI separation (arm64-v8a & armeabi-v7a),
 * consistent storage layout (`files/runtime/java<major>/<abi>`), full ELF/native library/
 * release metadata/config validation, safe tar.xz installation, and isolated `:jvmprobe`
 * JVM boot verification. Never treats an empty folder or stale config as an active runtime.
 */
class JavaRuntimeManager(private val runtimeRootDir: File) {

    private val filesBaseDir: File =
        if (runtimeRootDir.name == "runtime" && runtimeRootDir.parentFile?.name == "files") {
            runtimeRootDir.parentFile!!
        } else {
            runtimeRootDir.parentFile ?: runtimeRootDir
        }

    fun canonicalRuntimeRoot(): File = runtimeRootDir

    fun primaryAbi(): String {
        val supported = Build.SUPPORTED_ABIS?.toList().orEmpty()
        return when {
            supported.contains("arm64-v8a") -> "arm64-v8a"
            supported.contains("armeabi-v7a") -> "armeabi-v7a"
            else -> supported.firstOrNull()?.takeIf { it.isNotBlank() } ?: "arm64-v8a"
        }
    }

    fun deviceSupportedAbis(): List<String> =
        Build.SUPPORTED_ABIS?.toList().orEmpty().filter { it == "arm64-v8a" || it == "armeabi-v7a" }

    fun isAbiSupportedOnDevice(targetAbi: String): Boolean {
        val abis = Build.SUPPORTED_ABIS?.toList().orEmpty()
        return abis.isEmpty() || abis.contains(targetAbi)
    }

    fun isAndroidVersionSupported(): Boolean =
        Build.VERSION.SDK_INT >= MIN_ANDROID_SDK

    fun recommendForMinecraft(
        mcVersion: String,
        metadataJavaMajor: Int = 0,
        allowExperimental25: Boolean = false
    ): String {
        if (metadataJavaMajor >= 25) {
            return if (allowExperimental25) "internal-25" else "internal-21"
        }
        if (metadataJavaMajor in 21..24) return "internal-21"
        if (metadataJavaMajor in 17..20) return "internal-17"
        if (metadataJavaMajor in 8..16) return "internal-8"

        val clean = mcVersion.substringBefore('-').trim()
        val parts = clean.split('.')
        val maj = parts.getOrNull(0)?.toIntOrNull() ?: return "internal-8"
        val min = parts.getOrNull(1)?.toIntOrNull() ?: 0
        val patch = parts.getOrNull(2)?.toIntOrNull() ?: 0

        return when {
            maj >= 25 -> if (allowExperimental25) "internal-25" else "internal-21"
            maj == 1 && min <= 16 -> "internal-8"
            maj == 1 && (min <= 19 || (min == 20 && patch <= 4)) -> "internal-17"
            else -> "internal-21"
        }
    }

    /**
     * Candidate directories searched in priority order for a runtime slot and ABI.
     * Primary location matches RealSetupManager & server-setup.ts (`files/runtime/java<major>/<abi>`).
     */
    private fun candidateRuntimeDirs(runtimeId: String, targetAbi: String): List<File> {
        val major = majorForRuntimeIdOrNull(runtimeId) ?: return emptyList()
        val dirs = linkedSetOf<File>()
        // 1. Primary configured root
        dirs.add(File(runtimeRootDir, "java$major/$targetAbi"))
        // 2. Sibling `files/runtime` vs `runtime` fallback for legacy installs
        val appBase = when {
            runtimeRootDir.name == "runtime" && runtimeRootDir.parentFile?.name == "files" ->
                runtimeRootDir.parentFile?.parentFile
            runtimeRootDir.name == "runtime" -> runtimeRootDir.parentFile
            else -> null
        }
        if (appBase != null) {
            dirs.add(File(appBase, "files/runtime/java$major/$targetAbi"))
            dirs.add(File(appBase, "runtime/java$major/$targetAbi"))
            dirs.add(File(appBase, "files/runtime/$runtimeId"))
            dirs.add(File(appBase, "runtime/$runtimeId"))
        }
        dirs.add(File(runtimeRootDir, runtimeId))
        return dirs.toList()
    }

    fun runtimeBaseDir(runtimeId: String, targetAbi: String = primaryAbi()): File {
        val major = majorForRuntimeIdOrNull(runtimeId)
            ?: throw IllegalArgumentException("Runtime ID tidak dikenal: '$runtimeId'. Gunakan internal-8, internal-17, internal-21, atau internal-25.")
        val canonical = File(runtimeRootDir, "java$major/$targetAbi")
        if (canonical.isDirectory && findFileRecursive(canonical, "libjvm.so", 6) != null) {
            return canonical
        }
        // Only fall back to secondary/legacy directories if a REAL libjvm.so with matching ELF ABI exists
        for (candidate in candidateRuntimeDirs(runtimeId, targetAbi)) {
            if (candidate.canonicalPath == canonical.canonicalPath) continue
            val jvm = findFileRecursive(candidate, "libjvm.so", 6) ?: continue
            if (jvm.length() > MIN_LIBJVM_BYTES && verifyElfMachine(jvm, targetAbi)) {
                return candidate
            }
        }
        return canonical
    }

    fun deleteRuntime(runtimeId: String, targetAbi: String = primaryAbi()): Boolean {
        val major = majorForRuntimeIdOrNull(runtimeId)
            ?: throw IllegalArgumentException("Runtime ID tidak dikenal: '$runtimeId'.")
        if (!isValidAbi(targetAbi)) {
            throw IllegalArgumentException("ABI tidak didukung: '$targetAbi'.")
        }
        var removed = false
        val primaryDir = File(runtimeRootDir, "java$major/$targetAbi")
        if (primaryDir.exists()) {
            removed = primaryDir.deleteRecursively() || removed
            primaryDir.mkdirs()
        }
        // Also clear matching legacy directory only if its libjvm matches this ABI or is empty/orphaned
        val legacyDir = File(runtimeRootDir, "internal-$major")
        if (legacyDir.exists()) {
            val legacyJvm = findFileRecursive(legacyDir, "libjvm.so", 6)
            if (legacyJvm == null || verifyElfMachine(legacyJvm, targetAbi)) {
                removed = legacyDir.deleteRecursively() || removed
            }
        }
        return removed
    }

    fun resolveWithManualOverride(
        mcVersion: String,
        metadataJavaMajor: Int = 0,
        overrideRuntimeId: String? = null,
        allowExperimental25: Boolean = false
    ): Triple<String, Boolean, String?> {
        val autoId = recommendForMinecraft(mcVersion, metadataJavaMajor, allowExperimental25)
        val cleanOverride = overrideRuntimeId?.trim()
        if (cleanOverride.isNullOrEmpty() || cleanOverride == "auto") {
            if (metadataJavaMajor >= 25 && !allowExperimental25) {
                return Triple(
                    autoId,
                    false,
                    "Minecraft $mcVersion membutuhkan Java 25 (eksperimental). Aktifkan opsi Java 25 terlebih dahulu."
                )
            }
            return Triple(autoId, true, null)
        }
        val normalized = normalizeRuntimeId(cleanOverride)
            ?: return Triple(
                autoId,
                false,
                "Runtime ID '$cleanOverride' tidak valid. Gunakan internal-8, internal-17, internal-21, atau internal-25."
            )
        if (normalized == "internal-25" && !allowExperimental25 && metadataJavaMajor < 25) {
            return Triple(
                normalized,
                false,
                "Java 25 bersifat eksperimental. Aktifkan opsi eksperimental terlebih dahulu."
            )
        }
        val autoMajor = maxOf(majorForRuntimeIdOrNull(autoId) ?: 8, metadataJavaMajor)
        val overrideMajor = majorForRuntimeIdOrNull(normalized) ?: return Triple(autoId, false, "Runtime tidak valid.")
        return when {
            overrideMajor < autoMajor -> Triple(
                normalized,
                false,
                "Java $overrideMajor tidak kompatibel untuk Minecraft $mcVersion (membutuhkan Java $autoMajor+)."
            )
            overrideMajor > autoMajor -> Triple(
                normalized,
                true,
                "Menggunakan Java $overrideMajor secara manual (direkomendasikan Java $autoMajor)."
            )
            else -> Triple(normalized, true, null)
        }
    }

    /**
     * Validates a single runtime slot strictly. Never reports `active == true` or
     * `status == READY` merely because a directory or `runtime_config.json` exists.
     */
    fun inspectRuntime(runtimeId: String, targetAbi: String = primaryAbi()): JavaRuntimeSpec {
        val normalizedId = normalizeRuntimeId(runtimeId)
            ?: throw IllegalArgumentException("Runtime ID tidak dikenal: '$runtimeId'.")
        val major = majorForRuntimeIdOrNull(normalizedId)!!
        val supportedAbis = listOf("arm64-v8a", "armeabi-v7a")
        val archSubdir = if (targetAbi == "armeabi-v7a") "arm" else "aarch64"
        val expectedClass = if (targetAbi == "arm64-v8a") ELF_CLASS_64 else ELF_CLASS_32
        val expectedMachine = if (targetAbi == "arm64-v8a") EM_AARCH64 else EM_ARM
        val runtimeBase = runtimeBaseDir(normalizedId, targetAbi)
        val configFile = File(runtimeBase, "runtime_config.json")

        val defaultJvm = if (major == 8) {
            File(runtimeBase, "lib/$archSubdir/server/libjvm.so")
        } else {
            File(runtimeBase, "lib/server/libjvm.so")
        }

        // Check Android 8.0+ (API 26) target compatibility
        if (!isAndroidVersionSupported()) {
            return buildFailedSpec(
                id = normalizedId,
                major = major,
                targetAbi = targetAbi,
                supportedAbis = supportedAbis,
                javaHome = runtimeBase,
                libjvmFile = defaultJvm,
                javaBinFile = null,
                configFile = configFile,
                ldLibraryPath = "",
                status = RuntimeHealthStatus.UNSUPPORTED_ANDROID,
                error = "Android ${Build.VERSION.RELEASE} (API ${Build.VERSION.SDK_INT}) tidak didukung. Minimum Android 8.0 (API 26)."
            )
        }

        if (!isValidAbi(targetAbi)) {
            return buildFailedSpec(
                id = normalizedId,
                major = major,
                targetAbi = targetAbi,
                supportedAbis = supportedAbis,
                javaHome = runtimeBase,
                libjvmFile = defaultJvm,
                javaBinFile = null,
                configFile = configFile,
                ldLibraryPath = "",
                status = RuntimeHealthStatus.ABI_MISMATCH,
                error = "Arsitektur CPU '$targetAbi' tidak didukung. Hanya arm64-v8a dan armeabi-v7a yang didukung."
            )
        }

        if (!isAbiSupportedOnDevice(targetAbi)) {
            return buildFailedSpec(
                id = normalizedId,
                major = major,
                targetAbi = targetAbi,
                supportedAbis = supportedAbis,
                javaHome = runtimeBase,
                libjvmFile = defaultJvm,
                javaBinFile = null,
                configFile = configFile,
                ldLibraryPath = "",
                status = RuntimeHealthStatus.ABI_MISMATCH,
                error = "Perangkat ini (${Build.SUPPORTED_ABIS.joinToString(", ")}) tidak mendukung runtime ABI '$targetAbi'."
            )
        }

        // Discover real libjvm.so inside runtimeBase (never trust runtime_config.json alone)
        val discoveredJvm = findFileRecursive(runtimeBase, "libjvm.so", 6)
        if (discoveredJvm == null) {
            val staleConfigNote = if (configFile.exists()) {
                " Ditemukan runtime_config.json tanpa libjvm.so (konfigurasi yatim/rusak)."
            } else {
                ""
            }
            return buildFailedSpec(
                id = normalizedId,
                major = major,
                targetAbi = targetAbi,
                supportedAbis = supportedAbis,
                javaHome = runtimeBase,
                libjvmFile = defaultJvm,
                javaBinFile = null,
                configFile = configFile,
                ldLibraryPath = "",
                status = if (configFile.exists()) RuntimeHealthStatus.CORRUPTED else RuntimeHealthStatus.MISSING,
                error = "Runtime Java $major ($targetAbi) belum terpasang: libjvm.so tidak ditemukan di ${runtimeBase.absolutePath}.$staleConfigNote"
            )
        }

        if (discoveredJvm.length() <= MIN_LIBJVM_BYTES) {
            return buildFailedSpec(
                id = normalizedId,
                major = major,
                targetAbi = targetAbi,
                supportedAbis = supportedAbis,
                javaHome = runtimeBase,
                libjvmFile = discoveredJvm,
                javaBinFile = null,
                configFile = configFile,
                ldLibraryPath = "",
                status = RuntimeHealthStatus.CORRUPTED,
                error = "File libjvm.so Java $major ($targetAbi) rusak atau tidak lengkap (ukuran ${discoveredJvm.length()} byte)."
            )
        }

        if (!discoveredJvm.canRead()) {
            return buildFailedSpec(
                id = normalizedId,
                major = major,
                targetAbi = targetAbi,
                supportedAbis = supportedAbis,
                javaHome = runtimeBase,
                libjvmFile = discoveredJvm,
                javaBinFile = null,
                configFile = configFile,
                ldLibraryPath = "",
                status = RuntimeHealthStatus.PERMISSION_ERROR,
                error = "Izin ditolak: libjvm.so tidak dapat dibaca di ${discoveredJvm.absolutePath}."
            )
        }

        val javaHome = findJavaHome(discoveredJvm, runtimeBase)
        val javaBin = File(javaHome, "bin/java").takeIf { it.isFile }
        if (javaBin != null && !javaBin.canExecute()) {
            runCatching { javaBin.setExecutable(true, false) }
        }
        val ldLibraryPath = buildLdLibraryPath(javaHome, discoveredJvm)

        // Inspect ELF header of libjvm.so
        val jvmElf = readElfHeader(discoveredJvm)
        val jvmElfClass = jvmElf?.elfClass
        val jvmElfMachine = jvmElf?.eMachine
        if (jvmElf == null) {
            return buildFailedSpec(
                id = normalizedId,
                major = major,
                targetAbi = targetAbi,
                supportedAbis = supportedAbis,
                javaHome = javaHome,
                libjvmFile = discoveredJvm,
                javaBinFile = javaBin,
                configFile = configFile,
                ldLibraryPath = ldLibraryPath,
                status = RuntimeHealthStatus.CORRUPTED,
                error = "Header ELF pada libjvm.so Java $major ($targetAbi) tidak valid atau rusak."
            )
        }

        if (jvmElfClass != expectedClass || jvmElfMachine != expectedMachine) {
            return buildFailedSpec(
                id = normalizedId,
                major = major,
                targetAbi = targetAbi,
                supportedAbis = supportedAbis,
                javaHome = javaHome,
                libjvmFile = discoveredJvm,
                javaBinFile = javaBin,
                configFile = configFile,
                ldLibraryPath = ldLibraryPath,
                status = RuntimeHealthStatus.ABI_MISMATCH,
                error = "ABI mismatch pada libjvm.so Java $major: ditemukan ELF${if (jvmElfClass == ELF_CLASS_64) 64 else 32} (e_machine=$jvmElfMachine), dibutuhkan $targetAbi (ELF${if (expectedClass == ELF_CLASS_64) 64 else 32}, e_machine=$expectedMachine).",
                installed = true,
                elfClass = jvmElfClass,
                elfMachine = jvmElfMachine
            )
        }

        // Validate release metadata (version & OS_ARCH)
        val releaseInfo = parseReleaseMetadata(File(javaHome, "release"))
        val releaseVersion = releaseInfo.javaVersion
        val releaseOsArch = releaseInfo.osArch
        val versionValid = releaseVersion != null && JvmProbeService.versionMatchesMajor(releaseVersion, major)
        val archValid = releaseOsArch == null || JvmProbeService.osArchMatchesAbi(releaseOsArch, targetAbi)

        // Validate all 7 required OpenJDK native libraries
        val missingLibs = mutableListOf<String>()
        val mismatchedLibs = mutableListOf<String>()
        var nativeOk = 0
        for (libName in REQUIRED_NATIVE_LIBS) {
            val found = if (libName == "libjvm.so") discoveredJvm else findFileRecursive(javaHome, libName, 6)
            if (found == null || found.length() <= 0L || !found.canRead()) {
                missingLibs.add(libName)
                continue
            }
            val elf = readElfHeader(found)
            if (elf == null || elf.elfClass != expectedClass || elf.eMachine != expectedMachine) {
                mismatchedLibs.add("$libName (class=${elf?.elfClass}, e_machine=${elf?.eMachine})")
            } else {
                nativeOk++
            }
        }

        // Strictly validate runtime_config.json against real files on disk
        val cfgCheck = validateRuntimeConfig(configFile, major, targetAbi, runtimeBase, discoveredJvm)
        val jvmVerified = cfgCheck.valid && cfgCheck.jvmVerified
        val abiValid = jvmElfClass == expectedClass && jvmElfMachine == expectedMachine && archValid && mismatchedLibs.isEmpty()

        val (status, errorReason) = when {
            missingLibs.isNotEmpty() -> RuntimeHealthStatus.MISSING_LIBS to
                "Dependensi native Java $major ($targetAbi) belum lengkap: ${missingLibs.joinToString(", ")}."
            mismatchedLibs.isNotEmpty() -> RuntimeHealthStatus.ABI_MISMATCH to
                "Dependensi native Java $major tidak cocok dengan $targetAbi: ${mismatchedLibs.joinToString(", ")}."
            !archValid -> RuntimeHealthStatus.ABI_MISMATCH to
                "Metadata OS_ARCH='$releaseOsArch' tidak cocok dengan arsitektur target $targetAbi."
            releaseVersion != null && !versionValid -> RuntimeHealthStatus.VERSION_MISMATCH to
                "Versi release Java ($releaseVersion) tidak cocok dengan slot Java $major."
            !cfgCheck.valid -> RuntimeHealthStatus.CONFIG_INVALID to
                (cfgCheck.error ?: "runtime_config.json tidak valid atau tidak sinkron dengan file runtime.")
            !jvmVerified -> RuntimeHealthStatus.UNVERIFIED to
                (cfgCheck.error ?: "Runtime Java $major ($targetAbi) belum lulus uji boot JVM nyata (:jvmprobe).")
            else -> RuntimeHealthStatus.READY to null
        }

        val isActive = status == RuntimeHealthStatus.READY

        return JavaRuntimeSpec(
            id = normalizedId,
            majorVersion = major,
            label = "Android OpenJDK $major ($normalizedId · $targetAbi)",
            targetAbi = targetAbi,
            supportedAbis = supportedAbis,
            runtimeRootDir = runtimeBase,
            javaHome = javaHome,
            libjvmFile = discoveredJvm,
            javaBinFile = javaBin,
            configFile = configFile,
            ldLibraryPath = ldLibraryPath,
            installed = true,
            abiValid = abiValid,
            releaseVersion = releaseVersion,
            releaseOsArch = releaseOsArch,
            elfClass = jvmElfClass,
            elfMachine = jvmElfMachine,
            runtimeConfigValid = cfgCheck.valid,
            jvmVerified = jvmVerified,
            active = isActive,
            status = status,
            errorReason = errorReason,
            testSummary = cfgCheck.summary,
            testedAtMs = cfgCheck.testedAtMs,
            nativeLibsOk = nativeOk,
            nativeLibsTotal = REQUIRED_NATIVE_LIBS.size,
            missingNativeLibs = missingLibs,
            mismatchedNativeLibs = mismatchedLibs,
            experimental = normalizedId == "internal-25"
        )
    }

    fun listRuntimes(targetAbi: String = primaryAbi()): List<JavaRuntimeSpec> =
        SUPPORTED_RUNTIME_IDS.map { inspectRuntime(it, targetAbi) }

    /**
     * Automatically detects all genuinely installed runtimes across supported ABIs on this device.
     */
    fun detectAvailableRuntimes(includeUnverified: Boolean = true): List<JavaRuntimeSpec> {
        val abis = deviceSupportedAbis().ifEmpty { listOf(primaryAbi()) }
        val results = mutableListOf<JavaRuntimeSpec>()
        for (abi in abis) {
            for (id in SUPPORTED_RUNTIME_IDS) {
                val spec = inspectRuntime(id, abi)
                if (spec.installed && (includeUnverified || spec.isRunnable)) {
                    results.add(spec)
                }
            }
        }
        return results
    }

    /**
     * Selects and strictly validates the runtime for launching a given Minecraft version.
     */
    fun selectRuntimeForLaunch(
        mcVersion: String,
        metadataJavaMajor: Int = 0,
        overrideRuntimeId: String? = null,
        targetAbi: String = primaryAbi(),
        allowExperimental25: Boolean = false
    ): RuntimeSelectionResult {
        val (resolvedId, compatible, overrideNote) = resolveWithManualOverride(
            mcVersion = mcVersion,
            metadataJavaMajor = metadataJavaMajor,
            overrideRuntimeId = overrideRuntimeId,
            allowExperimental25 = allowExperimental25
        )
        val major = majorForRuntimeIdOrNull(resolvedId) ?: 21
        if (!compatible) {
            return RuntimeSelectionResult(
                ok = false,
                runtimeId = resolvedId,
                majorVersion = major,
                targetAbi = targetAbi,
                spec = runCatching { inspectRuntime(resolvedId, targetAbi) }.getOrNull(),
                warning = null,
                error = overrideNote ?: "Runtime Java $resolvedId tidak kompatibel untuk Minecraft $mcVersion."
            )
        }

        val spec = inspectRuntime(resolvedId, targetAbi)
        if (!spec.isRunnable) {
            return RuntimeSelectionResult(
                ok = false,
                runtimeId = resolvedId,
                majorVersion = spec.majorVersion,
                targetAbi = targetAbi,
                spec = spec,
                warning = overrideNote,
                error = spec.errorReason ?: "Runtime ${spec.label} belum siap digunakan (status: ${spec.status.label})."
            )
        }

        return RuntimeSelectionResult(
            ok = true,
            runtimeId = resolvedId,
            majorVersion = spec.majorVersion,
            targetAbi = targetAbi,
            spec = spec,
            warning = overrideNote,
            error = null
        )
    }

    /**
     * Installs an OpenJDK runtime from a local `.tar.xz` archive safely:
     * 1. Verifies Android 8+ and target ABI compatibility
     * 2. Extracts safely into staging (blocks path traversal / unsafe symlinks)
     * 3. Fixes executable/read permissions on bin/ and *.so
     * 4. Validates ELF class/machine, all 7 native libs, and release metadata
     * 5. Executes real isolated JVM boot test (`:jvmprobe`)
     * 6. Atomically swaps staging into `java<major>/<abi>` and writes portable `runtime_config.json`
     * 7. Removes staging & never leaves fake/corrupted runtime marked active on error
     */
    fun installFromArchive(
        context: Context,
        runtimeId: String,
        archiveFile: File,
        targetAbi: String = primaryAbi(),
        sourceUrl: String = "",
        expectedSha256: String = "",
        cancel: AtomicBoolean = AtomicBoolean(false)
    ): JavaRuntimeSpec {
        val normalizedId = normalizeRuntimeId(runtimeId)
            ?: throw IllegalArgumentException("Runtime ID tidak dikenal: '$runtimeId'.")
        val major = majorForRuntimeIdOrNull(normalizedId)!!
        if (!isAndroidVersionSupported()) {
            throw IllegalStateException("Android ${Build.VERSION.RELEASE} (API ${Build.VERSION.SDK_INT}) tidak didukung. Minimum Android 8.0 (API 26).")
        }
        if (!isValidAbi(targetAbi) || !isAbiSupportedOnDevice(targetAbi)) {
            throw IllegalStateException("Arsitektur runtime '$targetAbi' tidak kompatibel dengan perangkat ini (${Build.SUPPORTED_ABIS.joinToString(", ")}).")
        }
        if (!archiveFile.isFile || archiveFile.length() <= 0L) {
            throw IllegalArgumentException("File arsip runtime tidak ditemukan atau kosong: ${archiveFile.absolutePath}")
        }
        val lower = archiveFile.name.lowercase()
        if (!lower.endsWith(".tar.xz") && !lower.endsWith(".txz")) {
            throw IllegalArgumentException("Format arsip tidak didukung: '${archiveFile.name}'. Gunakan arsip OpenJDK Android .tar.xz resmi.")
        }

        val actualSha256 = computeSha256(archiveFile)
        if (expectedSha256.isNotBlank() && !actualSha256.equals(expectedSha256.trim(), ignoreCase = true)) {
            throw IllegalStateException("Checksum SHA-256 tidak cocok untuk ${archiveFile.name}. File mungkin rusak atau tidak asli.")
        }

        val destDir = File(runtimeRootDir, "java$major/$targetAbi")
        val parentDir = destDir.parentFile ?: runtimeRootDir
        parentDir.mkdirs()
        val stagingDir = File(parentDir, "${destDir.name}.staging")
        val backupDir = File(parentDir, "${destDir.name}.prev")
        if (stagingDir.exists()) stagingDir.deleteRecursively()
        stagingDir.mkdirs()

        try {
            extractTarXzSafely(archiveFile, stagingDir, cancel)
            if (cancel.get()) throw IllegalStateException("Instalasi runtime dibatalkan.")

            val stagedJvm = findFileRecursive(stagingDir, "libjvm.so", 6)
                ?: throw IllegalStateException("libjvm.so tidak ditemukan di dalam arsip ${archiveFile.name}.")
            if (stagedJvm.length() <= MIN_LIBJVM_BYTES) {
                throw IllegalStateException("libjvm.so di dalam arsip terlalu kecil atau rusak (${stagedJvm.length()} byte).")
            }

            val stagedHome = findJavaHome(stagedJvm, stagingDir)
            val stagedBin = File(stagedHome, "bin/java")
            if (stagedBin.isFile) {
                stagedBin.setExecutable(true, false)
                stagedBin.parentFile?.listFiles()?.forEach { f ->
                    if (f.isFile) f.setExecutable(true, false)
                }
            }
            stagingDir.walkTopDown().forEach { f ->
                if (f.isFile && f.name.contains(".so")) {
                    f.setReadable(true, false)
                    f.setExecutable(true, false)
                }
            }

            val expectedClass = if (targetAbi == "arm64-v8a") ELF_CLASS_64 else ELF_CLASS_32
            val expectedMachine = if (targetAbi == "arm64-v8a") EM_AARCH64 else EM_ARM
            val jvmElf = readElfHeader(stagedJvm)
                ?: throw IllegalStateException("libjvm.so bukan biner ELF valid.")
            if (jvmElf.elfClass != expectedClass || jvmElf.eMachine != expectedMachine) {
                throw IllegalStateException(
                    "Arsitektur libjvm.so tidak cocok dengan $targetAbi (ELF${if (jvmElf.elfClass == 2) 64 else 32}, e_machine=${jvmElf.eMachine})."
                )
            }

            val releaseMeta = parseReleaseMetadata(File(stagedHome, "release"))
            if (releaseMeta.javaVersion != null && !JvmProbeService.versionMatchesMajor(releaseMeta.javaVersion, major)) {
                throw IllegalStateException(
                    "Versi Java dalam arsip (${releaseMeta.javaVersion}) tidak sesuai dengan slot Java $major."
                )
            }
            if (releaseMeta.osArch != null && !JvmProbeService.osArchMatchesAbi(releaseMeta.osArch, targetAbi)) {
                throw IllegalStateException(
                    "Arsitektur OS_ARCH dalam arsip (${releaseMeta.osArch}) tidak sesuai dengan $targetAbi."
                )
            }

            val missing = mutableListOf<String>()
            val mismatched = mutableListOf<String>()
            for (libName in REQUIRED_NATIVE_LIBS) {
                val found = if (libName == "libjvm.so") stagedJvm else findFileRecursive(stagedHome, libName, 6)
                if (found == null || found.length() <= 0L || !found.canRead()) {
                    missing.add(libName)
                } else {
                    val elf = readElfHeader(found)
                    if (elf == null || elf.elfClass != expectedClass || elf.eMachine != expectedMachine) {
                        mismatched.add(libName)
                    }
                }
            }
            if (missing.isNotEmpty()) {
                throw IllegalStateException("Dependensi native tidak lengkap dalam arsip: ${missing.joinToString(", ")}.")
            }
            if (mismatched.isNotEmpty()) {
                throw IllegalStateException("Arsitektur dependensi native tidak cocok dengan $targetAbi: ${mismatched.joinToString(", ")}.")
            }

            // Real isolated JVM boot verification before activating
            val stagedLd = buildLdLibraryPath(stagedHome, stagedJvm)
            val probe = JvmProbeService.runProbeBlocking(
                context = context,
                expectedMajor = major,
                libjvmPath = stagedJvm.absolutePath,
                javaHome = stagedHome.absolutePath,
                ldLibraryPath = stagedLd,
                expectedAbi = targetAbi
            )
            if (!probe.optBoolean("ok", false)) {
                val err = probe.optString("error").ifBlank { "Uji boot JVM gagal untuk Java $major ($targetAbi)." }
                throw IllegalStateException(err)
            }

            val verifiedVersion = probe.optString("javaVersion").ifBlank { releaseMeta.javaVersion ?: "$major.x" }
            val verifiedOsArch = probe.optString("osArch").ifBlank { releaseMeta.osArch ?: "" }
            val summary = "JVM OK ($verifiedVersion, $verifiedOsArch) · ${REQUIRED_NATIVE_LIBS.size}/${REQUIRED_NATIVE_LIBS.size} lib · $targetAbi"

            // Atomic swap staging -> final directory
            if (backupDir.exists()) backupDir.deleteRecursively()
            if (destDir.exists()) {
                if (!destDir.renameTo(backupDir)) {
                    throw IllegalStateException("Gagal menyiapkan penggantian direktori runtime di ${destDir.absolutePath}.")
                }
            }
            if (!stagingDir.renameTo(destDir)) {
                if (backupDir.exists()) backupDir.renameTo(destDir)
                throw IllegalStateException("Gagal memindahkan runtime ke direktori akhir ${destDir.absolutePath}.")
            }
            if (backupDir.exists()) backupDir.deleteRecursively()

            // Persist portable runtime_config.json using final paths
            val finalJvm = findFileRecursive(destDir, "libjvm.so", 6)
                ?: throw IllegalStateException("libjvm.so hilang setelah pemasangan ke ${destDir.absolutePath}.")
            val finalHome = findJavaHome(finalJvm, destDir)
            val finalBin = File(finalHome, "bin/java").takeIf { it.isFile }
            persistRuntimeConfig(
                runtimeDir = destDir,
                major = major,
                targetAbi = targetAbi,
                javaHome = finalHome,
                libJvm = finalJvm,
                javaBin = finalBin,
                elfClass = expectedClass,
                elfMachine = expectedMachine,
                releaseVersion = verifiedVersion,
                releaseOsArch = verifiedOsArch.takeIf { it.isNotBlank() },
                nativeLibsOk = REQUIRED_NATIVE_LIBS.size,
                missingLibs = emptyList(),
                mismatchedLibs = emptyList(),
                sha256 = actualSha256,
                sourceUrl = sourceUrl,
                testMode = "android-jvm",
                testPassed = true,
                jvmVerified = true,
                summary = summary,
                error = null
            )

            return inspectRuntime(normalizedId, targetAbi)
        } catch (err: Exception) {
            if (stagingDir.exists()) stagingDir.deleteRecursively()
            throw err
        }
    }

    fun buildJvmArgs(
        spec: JavaRuntimeSpec,
        maxMemoryMb: Int,
        nativesDir: File,
        extraJvmArgs: String,
        targetAbi: String = spec.targetAbi
    ): Array<String> {
        val memInfo = MinecraftArgumentBuilder.computeMemoryAllocation(maxMemoryMb, targetAbi)
        val args = mutableListOf(
            "-Xms${memInfo.minMb}M",
            "-Xmx${memInfo.allocatedMb}M",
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
        MinecraftArgumentBuilder.tokenizeCommandLine(extraJvmArgs).forEach { token ->
            if (!args.contains(token)) args.add(token)
        }
        return args.toTypedArray()
    }

    /**
     * Runs a real JVM boot verification inside an isolated `:jvmprobe` Android process
     * so Java 8, 17, 21, and 25 can all be tested independently without colliding,
     * and persists the honest test result into `runtime_config.json`.
     */
    fun runIsolatedJvmVerification(
        context: Context,
        spec: JavaRuntimeSpec,
        persistResult: Boolean = true
    ): String {
        val preflightErr = validateBeforeJvmBoot(spec)
        if (preflightErr != null) {
            if (persistResult && spec.runtimeRootDir.isDirectory) {
                writeVerificationOutcome(spec, passed = false, summary = "", error = preflightErr, detectedVersion = spec.releaseVersion, detectedArch = spec.releaseOsArch)
            }
            return JSONObject()
                .put("ok", false)
                .put("runtimeId", spec.id)
                .put("abi", spec.targetAbi)
                .put("error", preflightErr)
                .toString()
        }

        val probeResult = JvmProbeService.runProbeBlocking(
            context = context,
            expectedMajor = spec.majorVersion,
            libjvmPath = spec.libjvmFile.absolutePath,
            javaHome = spec.javaHome.absolutePath,
            ldLibraryPath = spec.ldLibraryPath,
            expectedAbi = spec.targetAbi
        )
        val ok = probeResult.optBoolean("ok", false)
        val ver = probeResult.optString("javaVersion").takeIf { it.isNotBlank() } ?: spec.releaseVersion
        val osArch = probeResult.optString("osArch").takeIf { it.isNotBlank() } ?: spec.releaseOsArch
        val summary = if (ok) {
            "JVM OK (${ver ?: spec.majorVersion}, ${osArch ?: spec.targetAbi}) · ${spec.nativeLibsOk}/${spec.nativeLibsTotal} lib · ${spec.targetAbi}"
        } else {
            ""
        }
        val err = if (!ok) probeResult.optString("error").ifBlank { "Uji boot JVM gagal." } else null

        if (persistResult && spec.runtimeRootDir.isDirectory) {
            writeVerificationOutcome(spec, passed = ok, summary = summary, error = err, detectedVersion = ver, detectedArch = osArch)
        }
        return probeResult
            .put("runtimeId", spec.id)
            .put("abi", spec.targetAbi)
            .put("summary", summary)
            .toString()
    }

    fun runLiveJvmVerification(
        spec: JavaRuntimeSpec,
        heapMinMb: Int = 64,
        heapMaxMb: Int = 192,
        extraJvmArgs: String = "",
        persistResult: Boolean = true
    ): String {
        val preflightErr = validateBeforeJvmBoot(spec)
        if (preflightErr != null) {
            return JSONObject()
                .put("ok", false)
                .put("runtimeId", spec.id)
                .put("abi", spec.targetAbi)
                .put("error", preflightErr)
                .toString()
        }
        if (!NativeBridge.isJavaEngineReady()) {
            return JSONObject()
                .put("ok", false)
                .put("runtimeId", spec.id)
                .put("abi", spec.targetAbi)
                .put("error", "Native Loading Error: libnexora_renderer.so belum dimuat (${NativeBridge.loadError ?: "unknown"}).")
                .toString()
        }
        val abiCap = if (spec.targetAbi == "armeabi-v7a") 1024 else 2048
        val safeMax = heapMaxMb.coerceIn(64, abiCap)
        val safeMin = heapMinMb.coerceIn(32, safeMax)
        val testArgs = mutableListOf(
            "-Xms${safeMin}M",
            "-Xmx${safeMax}M",
            "-Djava.home=${spec.javaHome.absolutePath}"
        )
        if (spec.majorVersion >= 21) testArgs.add("--enable-native-access=ALL-UNNAMED")
        extraJvmArgs.split(Regex("\\s+")).filter { it.isNotBlank() }.forEach { token ->
            if (!testArgs.contains(token)) testArgs.add(token)
        }
        val raw = NativeBridge.safeTestJvmBoot(
            libjvmPath = spec.libjvmFile.absolutePath,
            javaHome = spec.javaHome.absolutePath,
            ldLibraryPath = spec.ldLibraryPath,
            jvmArgs = testArgs.toTypedArray()
        )
        val parsed = runCatching { JSONObject(raw) }.getOrNull()
            ?: return JSONObject().put("ok", false).put("error", "Respons JNI tidak valid: $raw").toString()

        if (!parsed.optBoolean("ok", false)) {
            val err = parsed.optString("error").ifBlank { "JNI_CreateJavaVM gagal." }
            if (persistResult && spec.runtimeRootDir.isDirectory) {
                writeVerificationOutcome(spec, passed = false, summary = "", error = err, detectedVersion = spec.releaseVersion, detectedArch = spec.releaseOsArch)
            }
            return parsed.put("runtimeId", spec.id).put("abi", spec.targetAbi).toString()
        }

        val reportedVersion = parsed.optString("javaVersion")
        val reportedArch = parsed.optString("osArch")
        if (!JvmProbeService.versionMatchesMajor(reportedVersion, spec.majorVersion)) {
            val err = "Versi JVM tidak cocok: diharapkan Java ${spec.majorVersion}, terdeteksi '$reportedVersion'."
            if (persistResult && spec.runtimeRootDir.isDirectory) {
                writeVerificationOutcome(spec, passed = false, summary = "", error = err, detectedVersion = reportedVersion, detectedArch = reportedArch)
            }
            return parsed.put("ok", false).put("error", err).toString()
        }
        if (reportedArch.isNotBlank() && !JvmProbeService.osArchMatchesAbi(reportedArch, spec.targetAbi)) {
            val err = "Arsitektur JVM tidak cocok: diharapkan ${spec.targetAbi}, terdeteksi os.arch='$reportedArch'."
            if (persistResult && spec.runtimeRootDir.isDirectory) {
                writeVerificationOutcome(spec, passed = false, summary = "", error = err, detectedVersion = reportedVersion, detectedArch = reportedArch)
            }
            return parsed.put("ok", false).put("error", err).toString()
        }

        val summary = "JVM OK ($reportedVersion, $reportedArch) · ${spec.nativeLibsOk}/${spec.nativeLibsTotal} lib · ${spec.targetAbi}"
        if (persistResult && spec.runtimeRootDir.isDirectory) {
            writeVerificationOutcome(spec, passed = true, summary = summary, error = null, detectedVersion = reportedVersion, detectedArch = reportedArch)
        }
        return parsed.put("runtimeId", spec.id).put("abi", spec.targetAbi).put("summary", summary).toString()
    }

    private fun validateBeforeJvmBoot(spec: JavaRuntimeSpec): String? {
        if (!isAndroidVersionSupported()) {
            return "Android ${Build.VERSION.RELEASE} (API ${Build.VERSION.SDK_INT}) tidak didukung. Minimum Android 8.0 (API 26)."
        }
        if (!spec.installed || !spec.libjvmFile.isFile || spec.libjvmFile.length() <= MIN_LIBJVM_BYTES) {
            return "Java Runtime Error: libjvm.so belum terpasang atau rusak untuk ${spec.label} (${spec.libjvmFile.absolutePath})."
        }
        if (!spec.abiValid) {
            return spec.errorReason ?: "Native Loading Error: Arsitektur libjvm.so atau metadata tidak cocok untuk ${spec.label}."
        }
        if (spec.missingNativeLibs.isNotEmpty()) {
            return "Dependensi native belum lengkap untuk ${spec.label}: ${spec.missingNativeLibs.joinToString(", ")}."
        }
        if (spec.mismatchedNativeLibs.isNotEmpty()) {
            return "Dependensi native memiliki arsitektur tidak cocok: ${spec.mismatchedNativeLibs.joinToString(", ")}."
        }
        if (!spec.libjvmFile.canRead()) {
            return "Permission denied: libjvm.so tidak dapat dibaca (${spec.libjvmFile.absolutePath})."
        }
        return null
    }

    private fun writeVerificationOutcome(
        spec: JavaRuntimeSpec,
        passed: Boolean,
        summary: String,
        error: String?,
        detectedVersion: String?,
        detectedArch: String?
    ) {
        val existing = runCatching {
            if (spec.configFile.exists()) JSONObject(spec.configFile.readText(Charsets.UTF_8)) else null
        }.getOrNull()
        persistRuntimeConfig(
            runtimeDir = spec.runtimeRootDir,
            major = spec.majorVersion,
            targetAbi = spec.targetAbi,
            javaHome = spec.javaHome,
            libJvm = spec.libjvmFile,
            javaBin = spec.javaBinFile,
            elfClass = spec.elfClass ?: if (spec.targetAbi == "arm64-v8a") ELF_CLASS_64 else ELF_CLASS_32,
            elfMachine = spec.elfMachine ?: if (spec.targetAbi == "arm64-v8a") EM_AARCH64 else EM_ARM,
            releaseVersion = detectedVersion,
            releaseOsArch = detectedArch,
            nativeLibsOk = spec.nativeLibsOk,
            missingLibs = spec.missingNativeLibs,
            mismatchedLibs = spec.mismatchedNativeLibs,
            sha256 = existing?.optString("checksumSha256").orEmpty(),
            sourceUrl = existing?.optString("sourceUrl").orEmpty(),
            testMode = "android-jvm",
            testPassed = passed,
            jvmVerified = passed,
            summary = summary,
            error = error
        )
    }

    private data class ConfigCheckResult(
        val valid: Boolean,
        val jvmVerified: Boolean,
        val summary: String?,
        val testedAtMs: Long,
        val error: String?
    )

    private fun validateRuntimeConfig(
        configFile: File,
        expectedMajor: Int,
        expectedAbi: String,
        runtimeDir: File,
        actualLibJvm: File
    ): ConfigCheckResult {
        if (!configFile.isFile || configFile.length() <= 0L) {
            return ConfigCheckResult(
                valid = false,
                jvmVerified = false,
                summary = null,
                testedAtMs = 0L,
                error = "runtime_config.json belum ada. Jalankan verifikasi JVM untuk mengaktifkan runtime."
            )
        }
        val json = runCatching { JSONObject(configFile.readText(Charsets.UTF_8)) }.getOrNull()
            ?: return ConfigCheckResult(
                valid = false,
                jvmVerified = false,
                summary = null,
                testedAtMs = 0L,
                error = "runtime_config.json rusak (JSON tidak valid)."
            )

        val cfgMajor = json.optInt("majorVersion", -1)
        if (cfgMajor != expectedMajor) {
            return ConfigCheckResult(
                valid = false,
                jvmVerified = false,
                summary = null,
                testedAtMs = 0L,
                error = "runtime_config.json majorVersion ($cfgMajor) tidak cocok dengan Java $expectedMajor."
            )
        }
        val cfgAbi = json.optString("abi", "").trim()
        if (cfgAbi != expectedAbi) {
            return ConfigCheckResult(
                valid = false,
                jvmVerified = false,
                summary = null,
                testedAtMs = 0L,
                error = "runtime_config.json abi ('$cfgAbi') tidak cocok dengan '$expectedAbi'."
            )
        }
        val relJvm = json.optString("libjvmPath", "").trim()
        if (relJvm.isBlank()) {
            return ConfigCheckResult(
                valid = false,
                jvmVerified = false,
                summary = null,
                testedAtMs = 0L,
                error = "runtime_config.json tidak mencantumkan libjvmPath."
            )
        }
        val resolvedFromConfig = resolveConfigPath(runtimeDir, relJvm)
        if (resolvedFromConfig == null || !resolvedFromConfig.isFile || resolvedFromConfig.length() <= MIN_LIBJVM_BYTES) {
            return ConfigCheckResult(
                valid = false,
                jvmVerified = false,
                summary = null,
                testedAtMs = 0L,
                error = "Path libjvmPath di runtime_config.json ('$relJvm') tidak ditemukan di penyimpanan."
            )
        }
        val sameJvm = runCatching {
            resolvedFromConfig.canonicalPath == actualLibJvm.canonicalPath
        }.getOrDefault(false)
        if (!sameJvm) {
            return ConfigCheckResult(
                valid = false,
                jvmVerified = false,
                summary = null,
                testedAtMs = 0L,
                error = "Path libjvmPath di runtime_config.json tidak sinkron dengan libjvm.so terpasang."
            )
        }

        val testMode = json.optString("testMode", "")
        val testPassed = json.optBoolean("testPassed", false)
        val explicitJvmVerified = if (json.has("jvmVerified")) {
            json.optBoolean("jvmVerified", false)
        } else {
            // Backward compatibility: older Android installs wrote testPassed=true without jvmVerified/testMode
            testPassed && (testMode.isBlank() || testMode == "android-jvm")
        }
        val testedAtMs = json.optLong("testedAt", 0L)
        val summary = json.optString("testSummary").takeIf { it.isNotBlank() }
        val cfgErr = json.optString("testError").takeIf { it.isNotBlank() }

        return if (testPassed && explicitJvmVerified) {
            ConfigCheckResult(
                valid = true,
                jvmVerified = true,
                summary = summary,
                testedAtMs = testedAtMs,
                error = null
            )
        } else {
            ConfigCheckResult(
                valid = true,
                jvmVerified = false,
                summary = summary,
                testedAtMs = testedAtMs,
                error = cfgErr ?: "Uji boot JVM belum lulus di perangkat Android (${testMode.ifBlank { "unverified" }})."
            )
        }
    }

    private fun resolveConfigPath(runtimeDir: File, storedPath: String): File? {
        if (storedPath.isBlank() || storedPath.contains('\u0000')) return null
        val direct = File(storedPath)
        if (direct.isAbsolute) return direct
        val candidates = listOf(
            File(runtimeDir, storedPath),
            File(filesBaseDir, storedPath),
            File(filesBaseDir.parentFile ?: filesBaseDir, storedPath)
        )
        return candidates.firstOrNull { it.exists() } ?: candidates.first()
    }

    private fun buildFailedSpec(
        id: String,
        major: Int,
        targetAbi: String,
        supportedAbis: List<String>,
        javaHome: File,
        libjvmFile: File,
        javaBinFile: File?,
        configFile: File,
        ldLibraryPath: String,
        status: RuntimeHealthStatus,
        error: String,
        installed: Boolean = false,
        elfClass: Int? = null,
        elfMachine: Int? = null
    ): JavaRuntimeSpec = JavaRuntimeSpec(
        id = id,
        majorVersion = major,
        label = "Android OpenJDK $major ($id · $targetAbi)",
        targetAbi = targetAbi,
        supportedAbis = supportedAbis,
        runtimeRootDir = runtimeRootDir.let { File(it, "java$major/$targetAbi") },
        javaHome = javaHome,
        libjvmFile = libjvmFile,
        javaBinFile = javaBinFile,
        configFile = configFile,
        ldLibraryPath = ldLibraryPath,
        installed = installed,
        abiValid = false,
        releaseVersion = null,
        releaseOsArch = null,
        elfClass = elfClass,
        elfMachine = elfMachine,
        runtimeConfigValid = false,
        jvmVerified = false,
        active = false,
        status = status,
        errorReason = error,
        testSummary = null,
        testedAtMs = 0L,
        nativeLibsOk = 0,
        nativeLibsTotal = REQUIRED_NATIVE_LIBS.size,
        missingNativeLibs = REQUIRED_NATIVE_LIBS,
        mismatchedNativeLibs = emptyList(),
        experimental = id == "internal-25"
    )

    private fun extractTarXzSafely(archive: File, destDir: File, cancel: AtomicBoolean) {
        val destCanonical = destDir.canonicalFile
        FileInputStream(archive).use { fis ->
            BufferedInputStream(fis).use { bis ->
                XZInputStream(bis).use { xzis ->
                    TarArchiveInputStream(xzis).use { tais ->
                        var entry = tais.nextEntry
                        val buffer = ByteArray(64 * 1024)
                        while (entry != null) {
                            if (cancel.get()) throw IllegalStateException("Ekstraksi dibatalkan.")
                            val entryName = entry.name
                            if (entryName.startsWith("/") || entryName.split("/").contains("..")) {
                                throw IllegalStateException("Path arsip tidak aman diblokir: $entryName")
                            }
                            val target = File(destCanonical, entryName).canonicalFile
                            if (target.path != destCanonical.path && !target.path.startsWith(destCanonical.path + File.separator)) {
                                throw IllegalStateException("Path traversal diblokir: $entryName")
                            }
                            when {
                                entry.isDirectory -> target.mkdirs()
                                entry.isSymbolicLink -> {
                                    val rawLink = entry.linkName
                                    if (!rawLink.startsWith("/")) {
                                        val linkDest = File(target.parentFile, rawLink).canonicalFile
                                        if (linkDest.path == destCanonical.path || linkDest.path.startsWith(destCanonical.path + File.separator)) {
                                            runCatching {
                                                target.parentFile?.mkdirs()
                                                android.system.Os.symlink(rawLink, target.absolutePath)
                                            }
                                        }
                                    }
                                }
                                entry.isFile -> {
                                    target.parentFile?.mkdirs()
                                    FileOutputStream(target).use { fos ->
                                        var len = tais.read(buffer)
                                        while (len != -1) {
                                            fos.write(buffer, 0, len)
                                            len = tais.read(buffer)
                                        }
                                    }
                                    if ((entry.mode and 0b001_000_000) != 0) {
                                        target.setExecutable(true, false)
                                    }
                                }
                            }
                            entry = tais.nextEntry
                        }
                    }
                }
            }
        }
    }

    private fun computeSha256(file: File): String {
        val md = MessageDigest.getInstance("SHA-256")
        FileInputStream(file).use { fis ->
            val buf = ByteArray(64 * 1024)
            var r = fis.read(buf)
            while (r != -1) {
                md.update(buf, 0, r)
                r = fis.read(buf)
            }
        }
        return md.digest().joinToString("") { "%02x".format(it) }
    }

    private data class ElfHeaderInfo(val elfClass: Int, val eMachine: Int)

    private fun readElfHeader(file: File): ElfHeaderInfo? = runCatching {
        RandomAccessFile(file, "r").use { raf ->
            if (raf.length() < 20) return null
            val header = ByteArray(20)
            raf.readFully(header)
            if (header[0] != 0x7F.toByte() || header[1] != 'E'.code.toByte() ||
                header[2] != 'L'.code.toByte() || header[3] != 'F'.code.toByte()
            ) return null
            val elfClass = header[4].toInt() and 0xFF // 1 = ELF32, 2 = ELF64
            val isLittleEndian = (header[5].toInt() and 0xFF) == 1
            val eMachine = if (isLittleEndian) {
                (header[18].toInt() and 0xFF) or ((header[19].toInt() and 0xFF) shl 8)
            } else {
                ((header[18].toInt() and 0xFF) shl 8) or (header[19].toInt() and 0xFF)
            }
            ElfHeaderInfo(elfClass = elfClass, eMachine = eMachine)
        }
    }.getOrNull()

    private fun verifyElfMachine(file: File, expectedAbi: String): Boolean {
        val info = readElfHeader(file) ?: return false
        return when (expectedAbi) {
            "arm64-v8a" -> info.elfClass == ELF_CLASS_64 && info.eMachine == EM_AARCH64
            "armeabi-v7a" -> info.elfClass == ELF_CLASS_32 && info.eMachine == EM_ARM
            else -> false
        }
    }

    private fun persistRuntimeConfig(
        runtimeDir: File,
        major: Int,
        targetAbi: String,
        javaHome: File,
        libJvm: File,
        javaBin: File?,
        elfClass: Int,
        elfMachine: Int,
        releaseVersion: String?,
        releaseOsArch: String?,
        nativeLibsOk: Int,
        missingLibs: List<String>,
        mismatchedLibs: List<String>,
        sha256: String,
        sourceUrl: String,
        testMode: String,
        testPassed: Boolean,
        jvmVerified: Boolean,
        summary: String,
        error: String?
    ) {
        val relHome = runCatching { javaHome.relativeTo(filesBaseDir).path }.getOrDefault(javaHome.name)
        val relJvm = runCatching { libJvm.relativeTo(filesBaseDir).path }.getOrDefault(libJvm.relativeTo(runtimeDir).path)
        val relBin = javaBin?.let { bin -> runCatching { bin.relativeTo(filesBaseDir).path }.getOrDefault(bin.relativeTo(runtimeDir).path) }
        val relLdDirs = buildRelativeLdLibraryPath(javaHome, libJvm, filesBaseDir)
        val json = JSONObject()
            .put("schemaVersion", 2)
            .put("runtimeId", "internal-$major")
            .put("componentId", "java$major")
            .put("majorVersion", major)
            .put("abi", targetAbi)
            .put("storageDir", "runtime/java$major/$targetAbi")
            .put("installed", true)
            .put("elfClass", if (elfClass == ELF_CLASS_64) 64 else 32)
            .put("elfMachine", elfMachine)
            .put("bionicValid", true)
            .put("dynamicLinker", if (targetAbi == "arm64-v8a") "/system/bin/linker64" else "/system/bin/linker")
            .put("javaHome", relHome)
            .put("libjvmPath", relJvm)
            .put("javaBinPath", relBin ?: JSONObject.NULL)
            .put("ldLibraryPath", relLdDirs)
            .put("releaseVersion", releaseVersion ?: JSONObject.NULL)
            .put("releaseOsArch", releaseOsArch ?: JSONObject.NULL)
            .put("requiredNativeLibs", JSONArray(REQUIRED_NATIVE_LIBS))
            .put("nativeLibsOk", nativeLibsOk)
            .put("nativeLibsTotal", REQUIRED_NATIVE_LIBS.size)
            .put("missingNativeLibs", JSONArray(missingLibs))
            .put("mismatchedLibs", JSONArray(mismatchedLibs))
            .put("checksumSha256", sha256)
            .put("sourceUrl", sourceUrl)
            .put("testMode", testMode)
            .put("testPassed", testPassed)
            .put("jvmVerified", jvmVerified)
            .put("testSummary", summary)
            .put("testError", error ?: JSONObject.NULL)
            .put("testedAt", System.currentTimeMillis())
        JavaCoreEngine.atomicWrite(File(runtimeDir, "runtime_config.json"), json.toString(2))
    }

    data class ReleaseMetadata(val javaVersion: String?, val osArch: String?, val osName: String?)

    companion object {
        const val MIN_ANDROID_SDK = Build.VERSION_CODES.O // Android 8.0 (API 26)
        private const val MIN_LIBJVM_BYTES = 1024L
        private const val ELF_CLASS_32 = 1
        private const val ELF_CLASS_64 = 2
        private const val EM_ARM = 40
        private const val EM_AARCH64 = 183

        val SUPPORTED_RUNTIME_IDS = listOf("internal-8", "internal-17", "internal-21", "internal-25")

        val REQUIRED_NATIVE_LIBS = listOf(
            "libjvm.so",
            "libjava.so",
            "libjli.so",
            "libverify.so",
            "libnet.so",
            "libnio.so",
            "libzip.so"
        )

        /**
         * Returns the canonical internal runtime root directory (`<filesDir>/runtime`) when called
         * via [forRuntimeRoot], or falls back to `<baseDir>/files/runtime` for legacy callers.
         */
        fun resolveRuntimeRoot(baseDir: File): File = File(baseDir, "files/runtime")

        fun forRuntimeRoot(runtimeRoot: File): JavaRuntimeManager = JavaRuntimeManager(runtimeRoot)

        fun forBaseDir(baseDir: File): JavaRuntimeManager = JavaRuntimeManager(resolveRuntimeRoot(baseDir))

        fun isValidAbi(abi: String): Boolean = abi == "arm64-v8a" || abi == "armeabi-v7a"

        fun normalizeRuntimeId(raw: String): String? = when (raw.trim().lowercase()) {
            "internal-8", "java8", "8" -> "internal-8"
            "internal-17", "java17", "17" -> "internal-17"
            "internal-21", "java21", "21" -> "internal-21"
            "internal-25", "java25", "25" -> "internal-25"
            else -> null
        }

        fun majorForRuntimeIdOrNull(runtimeId: String): Int? = when (normalizeRuntimeId(runtimeId)) {
            "internal-8" -> 8
            "internal-17" -> 17
            "internal-21" -> 21
            "internal-25" -> 25
            else -> null
        }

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
                "lib/aarch32",
                "lib/aarch32/server",
                "lib/aarch32/client",
                "lib/aarch32/jli",
                "lib/arm",
                "lib/arm/server",
                "lib/arm/client",
                "lib/arm/jli"
            ).forEach { rel ->
                File(javaHome, rel).takeIf { it.isDirectory }?.let { dirs.add(it.absolutePath) }
            }
            return dirs.joinToString(":")
        }

        fun buildRelativeLdLibraryPath(javaHome: File, libJvm: File, baseDir: File): String {
            val dirs = linkedSetOf<String>()
            libJvm.parentFile?.let { d ->
                runCatching { d.relativeTo(baseDir).path }.getOrNull()?.let { dirs.add(it) }
            }
            listOf(
                "lib",
                "lib/server",
                "lib/client",
                "lib/jli",
                "lib/aarch64",
                "lib/aarch64/server",
                "lib/aarch64/client",
                "lib/aarch64/jli",
                "lib/aarch32",
                "lib/aarch32/server",
                "lib/aarch32/client",
                "lib/aarch32/jli",
                "lib/arm",
                "lib/arm/server",
                "lib/arm/client",
                "lib/arm/jli"
            ).forEach { rel ->
                val f = File(javaHome, rel)
                if (f.isDirectory) {
                    runCatching { f.relativeTo(baseDir).path }.getOrNull()?.let { dirs.add(it) }
                }
            }
            return dirs.joinToString(":")
        }

        fun parseReleaseMetadata(releaseFile: File): ReleaseMetadata {
            if (!releaseFile.isFile) return ReleaseMetadata(null, null, null)
            return runCatching {
                val text = releaseFile.readText(Charsets.UTF_8)
                fun readVal(key: String): String? =
                    Regex("""^$key="?([^"\r\n]+)"?""", RegexOption.MULTILINE)
                        .find(text)?.groupValues?.getOrNull(1)?.trim()
                ReleaseMetadata(
                    javaVersion = readVal("JAVA_VERSION"),
                    osArch = readVal("OS_ARCH"),
                    osName = readVal("OS_NAME")
                )
            }.getOrDefault(ReleaseMetadata(null, null, null))
        }

        fun parseReleaseVersion(releaseFile: File): String? = parseReleaseMetadata(releaseFile).javaVersion
    }
}
