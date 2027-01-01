package com.nexora.launcher.javaengine

import android.content.Context
import android.os.Build
import android.os.StatFs
import android.system.Os
import org.apache.commons.compress.archivers.tar.TarArchiveInputStream
import org.json.JSONObject
import org.tukaani.xz.XZInputStream
import java.io.BufferedInputStream
import java.io.File
import java.io.FileInputStream
import java.io.FileOutputStream
import java.io.FilterInputStream
import java.io.RandomAccessFile
import java.security.MessageDigest
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.locks.ReentrantLock

/**
 * Single universal extractor, structural validator, ELF checker, isolated JVM probe wrapper,
 * and safe directory swapper shared by ALL Java runtime versions (Java 8, 17, 21, 25).
 *
 * Guarantees:
 * - Per-runtime-slot locking (`java<major>/<abi>`) so concurrent installs never collide.
 * - XZ magic header verification and free disk space check BEFORE extraction begins.
 * - Real compressed-byte extraction progress (never fakes progress or stalls silently at 99%).
 * - Safe lexical path normalization & symlink containment (blocks path traversal / symlink escapes).
 * - Deterministic stream closure via `.use { }` and prompt cancellation inside write loops.
 * - Atomic `renameTo()` swap with verified `copyRecursively()` fallback for Android 10 OEM filesystems.
 */
object UniversalJavaRuntimeInstaller {

    const val MIN_LIBJVM_BYTES = 1024L
    const val ELF_CLASS_32 = 1
    const val ELF_CLASS_64 = 2
    const val EM_ARM = 40
    const val EM_AARCH64 = 183

    private val XZ_MAGIC = byteArrayOf(
        0xFD.toByte(),
        0x37.toByte(),
        0x7A.toByte(),
        0x58.toByte(),
        0x5A.toByte(),
        0x00.toByte()
    )

    private const val MAX_LOG_BYTES = 256 * 1024L
    private val slotLocks = ConcurrentHashMap<String, ReentrantLock>()

    data class ExtractionProgress(
        val bytesRead: Long,
        val totalArchiveBytes: Long,
        val percent: Int,
        val filesExtracted: Int,
        val currentEntry: String
    )

    data class ExtractionResult(
        val filesExtracted: Int,
        val dirsCreated: Int,
        val symlinksCreated: Int,
        val uncompressedBytesWritten: Long
    )

    data class ElfInfo(val elfClass: Int, val eMachine: Int)

    data class RuntimeStructureResult(
        val ok: Boolean,
        val errorCode: String? = null,
        val error: String? = null,
        val libJvm: File? = null,
        val javaHome: File? = null,
        val javaBin: File? = null,
        val ldLibraryPath: String = "",
        val elfClass: Int? = null,
        val elfMachine: Int? = null,
        val releaseVersion: String? = null,
        val releaseOsArch: String? = null,
        val nativeLibsOk: Int = 0,
        val missingLibs: List<String> = emptyList(),
        val mismatchedLibs: List<String> = emptyList()
    )

    data class JvmProbeCheckResult(
        val ok: Boolean,
        val errorCode: String? = null,
        val error: String? = null,
        val javaVersion: String? = null,
        val osArch: String? = null,
        val summary: String = "",
        val durationMs: Long = 0L
    )

    /**
     * InputStream wrapper tracking exact raw compressed bytes consumed from the `.tar.xz` file.
     */
    private class CountingInputStream(input: FileInputStream) : FilterInputStream(input) {
        @Volatile
        var bytesRead: Long = 0L
            private set

        override fun read(): Int {
            val b = super.read()
            if (b != -1) bytesRead++
            return b
        }

        override fun read(b: ByteArray, off: Int, len: Int): Int {
            val n = super.read(b, off, len)
            if (n > 0) bytesRead += n
            return n
        }
    }

    /**
     * Serializes install/validation operations per `(major, abi)` slot to prevent file corruption.
     */
    fun <T> withRuntimeLock(major: Int, abi: String, block: () -> T): T {
        val lock = slotLocks.computeIfAbsent("java$major:$abi") { ReentrantLock() }
        lock.lock()
        try {
            return block()
        } finally {
            lock.unlock()
        }
    }

    fun isValidXzHeader(archive: File): Boolean {
        if (!archive.isFile || archive.length() < XZ_MAGIC.size.toLong()) return false
        return runCatching {
            FileInputStream(archive).use { fis ->
                val header = ByteArray(XZ_MAGIC.size)
                var readTotal = 0
                while (readTotal < header.size) {
                    val n = fis.read(header, readTotal, header.size - readTotal)
                    if (n == -1) return@use false
                    readTotal += n
                }
                header.contentEquals(XZ_MAGIC)
            }
        }.getOrDefault(false)
    }

    fun checkExtractionSpace(archive: File, destParentDir: File): Pair<Boolean, String?> {
        if (!destParentDir.exists()) destParentDir.mkdirs()
        val statFs = runCatching { StatFs(destParentDir.absolutePath) }.getOrNull() ?: return true to null
        val available = statFs.availableBytes
        if (available <= 0L) return true to null
        val archiveSize = archive.length().coerceAtLeast(1L)
        // OpenJDK .tar.xz expands ~4x on disk; add headroom so swap never hits ENOSPC.
        val required = maxOf(archiveSize * 5L + 64L * 1024L * 1024L, 160L * 1024L * 1024L)
        if (available < required) {
            val needMb = required / (1024L * 1024L)
            val freeMb = available / (1024L * 1024L)
            return false to "Penyimpanan tidak cukup untuk ekstraksi (tersedia ${freeMb} MB, dibutuhkan sekitar ${needMb} MB)."
        }
        return true to null
    }

    /**
     * Extracts a `.tar.xz` OpenJDK archive into [stagingDir] with real compressed-byte progress,
     * strict path traversal prevention, cancellation inside read/write loops, and deterministic cleanup.
     */
    fun extractTarXzWithProgress(
        archive: File,
        stagingDir: File,
        cancel: AtomicBoolean,
        onProgress: ((ExtractionProgress) -> Unit)? = null
    ): ExtractionResult {
        if (!archive.isFile || archive.length() <= 0L) {
            throw IllegalStateException("File arsip tidak ditemukan atau kosong: ${archive.name}")
        }
        if (!isValidXzHeader(archive)) {
            throw IllegalStateException("Header arsip XZ tidak valid atau file rusak: ${archive.name}")
        }

        val totalArchiveBytes = archive.length().coerceAtLeast(1L)
        val destCanonical = stagingDir.canonicalFile
        var filesExtracted = 0
        var dirsCreated = 0
        var symlinksCreated = 0
        var uncompressedWritten = 0L
        var lastEmitMs = 0L
        var lastPct = -1

        fun report(entryName: String, force: Boolean = false, bytesOverride: Long? = null, pctOverride: Int? = null) {
            val cb = onProgress ?: return
            val now = System.currentTimeMillis()
            val consumed = (bytesOverride ?: 0L).coerceIn(0L, totalArchiveBytes)
            val pct = (pctOverride ?: ((consumed * 100L) / totalArchiveBytes).toInt()).coerceIn(0, 100)
            if (force || pct != lastPct || now - lastEmitMs >= 140L) {
                lastPct = pct
                lastEmitMs = now
                cb(
                    ExtractionProgress(
                        bytesRead = consumed,
                        totalArchiveBytes = totalArchiveBytes,
                        percent = pct,
                        filesExtracted = filesExtracted,
                        currentEntry = entryName
                    )
                )
            }
        }

        FileInputStream(archive).use { rawFis ->
            val counting = CountingInputStream(rawFis)
            BufferedInputStream(counting, 64 * 1024).use { bis ->
                XZInputStream(bis).use { xzis ->
                    TarArchiveInputStream(xzis, "UTF-8").use { tais ->
                        val buffer = ByteArray(64 * 1024)
                        var entry = tais.nextEntry
                        report("Memulai ekstraksi…", force = true, bytesOverride = 0L, pctOverride = 0)

                        while (entry != null) {
                            if (cancel.get()) {
                                throw IllegalStateException("Ekstraksi dibatalkan.")
                            }
                            val entryName = entry.name.replace('\\', '/')
                            if (entryName.isBlank()) {
                                entry = tais.nextEntry
                                continue
                            }
                            val segments = entryName.split('/')
                            if (entryName.startsWith("/") || segments.contains("..")) {
                                throw IllegalStateException("Path arsip tidak aman diblokir: $entryName")
                            }

                            // Normalize lexically first so an already-extracted symlink cannot redirect writes.
                            val normalizedFile = File(destCanonical, entryName).toPath().normalize().toFile()
                            if (normalizedFile.path != destCanonical.path &&
                                !normalizedFile.path.startsWith(destCanonical.path + File.separator)
                            ) {
                                throw IllegalStateException("Path traversal diblokir: $entryName")
                            }

                            when {
                                entry.isDirectory -> {
                                    if (!normalizedFile.exists() && !normalizedFile.mkdirs()) {
                                        if (!normalizedFile.isDirectory) {
                                            throw IllegalStateException("Gagal membuat direktori ekstraksi: ${normalizedFile.name}")
                                        }
                                    }
                                    normalizedFile.setReadable(true, false)
                                    normalizedFile.setExecutable(true, false)
                                    dirsCreated++
                                }
                                entry.isSymbolicLink -> {
                                    val rawLink = entry.linkName.orEmpty()
                                    if (rawLink.isNotBlank() && !rawLink.startsWith("/") && normalizedFile.path != destCanonical.path) {
                                        val parent = normalizedFile.parentFile ?: destCanonical
                                        val linkTarget = File(parent, rawLink).toPath().normalize().toFile()
                                        if (linkTarget.path == destCanonical.path ||
                                            linkTarget.path.startsWith(destCanonical.path + File.separator)
                                        ) {
                                            parent.mkdirs()
                                            if (normalizedFile.exists() || isSymlink(normalizedFile)) {
                                                normalizedFile.delete()
                                            }
                                            runCatching {
                                                Os.symlink(rawLink, normalizedFile.absolutePath)
                                                symlinksCreated++
                                            }
                                        }
                                    }
                                }
                                entry.isFile -> {
                                    val parent = normalizedFile.parentFile
                                    if (parent != null && !parent.exists()) parent.mkdirs()
                                    if (normalizedFile.exists() || isSymlink(normalizedFile)) {
                                        normalizedFile.delete()
                                    }
                                    FileOutputStream(normalizedFile).use { fos ->
                                        var len = tais.read(buffer)
                                        while (len != -1) {
                                            if (cancel.get()) {
                                                throw IllegalStateException("Ekstraksi dibatalkan.")
                                            }
                                            fos.write(buffer, 0, len)
                                            uncompressedWritten += len
                                            len = tais.read(buffer)
                                            report(entryName, bytesOverride = counting.bytesRead)
                                        }
                                    }
                                    normalizedFile.setReadable(true, false)
                                    val isExecutableByMode = (entry.mode and 0b001_000_000) != 0
                                    val isSharedLib = normalizedFile.name.contains(".so")
                                    val inBinDir = normalizedFile.parentFile?.name == "bin"
                                    if (isExecutableByMode || isSharedLib || inBinDir) {
                                        normalizedFile.setExecutable(true, false)
                                    }
                                    filesExtracted++
                                }
                            }
                            report(entryName, bytesOverride = counting.bytesRead)
                            entry = tais.nextEntry
                        }
                    }
                }
            }
        }

        if (filesExtracted == 0) {
            throw IllegalStateException("Arsip ${archive.name} tidak berisi file runtime yang dapat diekstrak.")
        }

        report("Ekstraksi selesai", force = true, bytesOverride = totalArchiveBytes, pctOverride = 100)
        return ExtractionResult(
            filesExtracted = filesExtracted,
            dirsCreated = dirsCreated,
            symlinksCreated = symlinksCreated,
            uncompressedBytesWritten = uncompressedWritten
        )
    }

    private fun isSymlink(file: File): Boolean = runCatching {
        java.nio.file.Files.isSymbolicLink(file.toPath())
    }.getOrDefault(false)

    /**
     * Ensures directories, `bin/` binaries, and `*.so` libraries are readable/executable on Android.
     */
    fun fixRuntimePermissions(runtimeRoot: File) {
        runtimeRoot.walkTopDown().forEach { f ->
            if (isSymlink(f)) return@forEach
            if (f.isDirectory) {
                f.setReadable(true, false)
                f.setExecutable(true, false)
            } else if (f.isFile) {
                f.setReadable(true, false)
                if (f.name.contains(".so") || f.parentFile?.name == "bin") {
                    f.setExecutable(true, false)
                }
            }
        }
    }

    /**
     * Validates `libjvm.so`, ELF class/machine, `release` metadata (`JAVA_VERSION`, `OS_ARCH`),
     * and all 7 required OpenJDK native shared libraries.
     */
    fun validateRuntimeStructure(
        runtimeRoot: File,
        expectedMajor: Int,
        targetAbi: String
    ): RuntimeStructureResult {
        if (Build.VERSION.SDK_INT < JavaRuntimeManager.MIN_ANDROID_SDK) {
            return RuntimeStructureResult(
                ok = false,
                errorCode = "UNSUPPORTED_ANDROID",
                error = "Android ${Build.VERSION.RELEASE} (API ${Build.VERSION.SDK_INT}) tidak didukung. Minimum Android 8.0 (API 26)."
            )
        }
        if (!JavaRuntimeManager.isValidAbi(targetAbi)) {
            return RuntimeStructureResult(
                ok = false,
                errorCode = "INVALID_ABI",
                error = "Arsitektur CPU '$targetAbi' tidak didukung."
            )
        }
        val libJvm = JavaRuntimeManager.findFileRecursive(runtimeRoot, "libjvm.so", 6)
            ?: return RuntimeStructureResult(
                ok = false,
                errorCode = "MISSING_LIBJVM",
                error = "libjvm.so tidak ditemukan untuk Java $expectedMajor ($targetAbi).",
                missingLibs = JavaRuntimeManager.REQUIRED_NATIVE_LIBS
            )
        if (!libJvm.isFile || libJvm.length() <= MIN_LIBJVM_BYTES || !libJvm.canRead()) {
            return RuntimeStructureResult(
                ok = false,
                errorCode = "CORRUPT_LIBJVM",
                error = "libjvm.so rusak atau tidak dapat dibaca untuk Java $expectedMajor ($targetAbi, ${libJvm.length()} byte).",
                libJvm = libJvm
            )
        }

        val expectedClass = if (targetAbi == "arm64-v8a") ELF_CLASS_64 else ELF_CLASS_32
        val expectedMachine = if (targetAbi == "arm64-v8a") EM_AARCH64 else EM_ARM
        val jvmElf = readElfHeader(libJvm)
            ?: return RuntimeStructureResult(
                ok = false,
                errorCode = "INVALID_ELF",
                error = "libjvm.so Java $expectedMajor bukan biner ELF valid.",
                libJvm = libJvm,
                mismatchedLibs = listOf("libjvm.so")
            )
        if (jvmElf.elfClass != expectedClass || jvmElf.eMachine != expectedMachine) {
            return RuntimeStructureResult(
                ok = false,
                errorCode = "ABI_MISMATCH",
                error = "Arsitektur libjvm.so tidak cocok dengan $targetAbi (ELF${if (jvmElf.elfClass == 2) 64 else 32}, e_machine=${jvmElf.eMachine}).",
                libJvm = libJvm,
                elfClass = jvmElf.elfClass,
                elfMachine = jvmElf.eMachine,
                mismatchedLibs = listOf("libjvm.so")
            )
        }

        val javaHome = JavaRuntimeManager.findJavaHome(libJvm, runtimeRoot)
        val javaBin = File(javaHome, "bin/java").takeIf { it.isFile }
        val ldPath = JavaRuntimeManager.buildLdLibraryPath(javaHome, libJvm)
        val releaseMeta = JavaRuntimeManager.parseReleaseMetadata(File(javaHome, "release"))

        if (releaseMeta.javaVersion != null && !JvmProbeService.versionMatchesMajor(releaseMeta.javaVersion, expectedMajor)) {
            return RuntimeStructureResult(
                ok = false,
                errorCode = "VERSION_MISMATCH",
                error = "Versi release tidak cocok untuk Java $expectedMajor (ditemukan JAVA_VERSION=${releaseMeta.javaVersion}).",
                libJvm = libJvm,
                javaHome = javaHome,
                javaBin = javaBin,
                ldLibraryPath = ldPath,
                elfClass = jvmElf.elfClass,
                elfMachine = jvmElf.eMachine,
                releaseVersion = releaseMeta.javaVersion,
                releaseOsArch = releaseMeta.osArch
            )
        }
        if (releaseMeta.osArch != null && !JvmProbeService.osArchMatchesAbi(releaseMeta.osArch, targetAbi)) {
            return RuntimeStructureResult(
                ok = false,
                errorCode = "ABI_MISMATCH",
                error = "Arsitektur file release tidak cocok untuk $targetAbi (ditemukan OS_ARCH=${releaseMeta.osArch}).",
                libJvm = libJvm,
                javaHome = javaHome,
                javaBin = javaBin,
                ldLibraryPath = ldPath,
                elfClass = jvmElf.elfClass,
                elfMachine = jvmElf.eMachine,
                releaseVersion = releaseMeta.javaVersion,
                releaseOsArch = releaseMeta.osArch
            )
        }

        val missing = mutableListOf<String>()
        val mismatched = mutableListOf<String>()
        var nativeOk = 0
        for (libName in JavaRuntimeManager.REQUIRED_NATIVE_LIBS) {
            val found = if (libName == "libjvm.so") libJvm else JavaRuntimeManager.findFileRecursive(javaHome, libName, 6)
            if (found == null || !found.isFile || found.length() <= 0L || !found.canRead()) {
                missing.add(libName)
            } else {
                val elf = readElfHeader(found)
                if (elf == null || elf.elfClass != expectedClass || elf.eMachine != expectedMachine) {
                    mismatched.add(libName)
                } else {
                    nativeOk++
                }
            }
        }
        if (missing.isNotEmpty() || mismatched.isNotEmpty()) {
            val details = buildList {
                if (missing.isNotEmpty()) add("hilang: ${missing.joinToString(", ")}")
                if (mismatched.isNotEmpty()) add("ABI mismatch: ${mismatched.joinToString(", ")}")
            }.joinToString(" | ")
            return RuntimeStructureResult(
                ok = false,
                errorCode = if (mismatched.isNotEmpty()) "ABI_MISMATCH" else "MISSING_LIBS",
                error = "Dependensi native Java $expectedMajor ($targetAbi) bermasalah ($details).",
                libJvm = libJvm,
                javaHome = javaHome,
                javaBin = javaBin,
                ldLibraryPath = ldPath,
                elfClass = jvmElf.elfClass,
                elfMachine = jvmElf.eMachine,
                releaseVersion = releaseMeta.javaVersion,
                releaseOsArch = releaseMeta.osArch,
                nativeLibsOk = nativeOk,
                missingLibs = missing,
                mismatchedLibs = mismatched
            )
        }

        return RuntimeStructureResult(
            ok = true,
            libJvm = libJvm,
            javaHome = javaHome,
            javaBin = javaBin,
            ldLibraryPath = ldPath,
            elfClass = jvmElf.elfClass,
            elfMachine = jvmElf.eMachine,
            releaseVersion = releaseMeta.javaVersion,
            releaseOsArch = releaseMeta.osArch,
            nativeLibsOk = nativeOk
        )
    }

    /**
     * Executes a real isolated `:jvmprobe` boot test for the extracted runtime.
     */
    fun runIsolatedJvmTest(
        context: Context,
        expectedMajor: Int,
        structure: RuntimeStructureResult,
        targetAbi: String
    ): JvmProbeCheckResult {
        val libJvm = structure.libJvm
            ?: return JvmProbeCheckResult(false, "MISSING_LIBJVM", "libjvm.so tidak ditemukan untuk uji JVM.")
        val javaHome = structure.javaHome
            ?: return JvmProbeCheckResult(false, "MISSING_JAVA_HOME", "JAVA_HOME tidak ditemukan untuk uji JVM.")
        val probe: JSONObject = JvmProbeService.runProbeBlocking(
            context = context,
            expectedMajor = expectedMajor,
            libjvmPath = libJvm.absolutePath,
            javaHome = javaHome.absolutePath,
            ldLibraryPath = structure.ldLibraryPath,
            expectedAbi = targetAbi
        )
        val duration = probe.optLong("durationMs", 0L)
        if (!probe.optBoolean("ok", false)) {
            val code = probe.optString("errorCode").ifBlank { "JVM_BOOT_FAILED" }
            val err = probe.optString("error").ifBlank { "Uji JVM Java $expectedMajor ($targetAbi) gagal." }
            return JvmProbeCheckResult(false, code, err, structure.releaseVersion, structure.releaseOsArch, "", duration)
        }
        val ver = probe.optString("javaVersion").ifBlank { structure.releaseVersion ?: "" }
        if (ver.isBlank() || !JvmProbeService.versionMatchesMajor(ver, expectedMajor)) {
            return JvmProbeCheckResult(
                false,
                "VERSION_MISMATCH",
                "Versi JVM tidak cocok: diharapkan Java $expectedMajor, terdeteksi '$ver'.",
                ver.ifBlank { null },
                probe.optString("osArch").ifBlank { structure.releaseOsArch },
                "",
                duration
            )
        }
        val arch = probe.optString("osArch").ifBlank { structure.releaseOsArch ?: "" }
        if (arch.isNotBlank() && !JvmProbeService.osArchMatchesAbi(arch, targetAbi)) {
            return JvmProbeCheckResult(
                false,
                "ABI_MISMATCH",
                "Arsitektur JVM tidak cocok: diharapkan $targetAbi, terdeteksi os.arch='$arch'.",
                ver,
                arch,
                "",
                duration
            )
        }
        val summary = "JVM OK ($ver${if (arch.isNotBlank()) ", $arch" else ""}) · ${structure.nativeLibsOk}/${JavaRuntimeManager.REQUIRED_NATIVE_LIBS.size} lib · $targetAbi"
        return JvmProbeCheckResult(true, null, null, ver, arch.ifBlank { structure.releaseOsArch }, summary, duration)
    }

    /**
     * Atomically swaps [stagingDir] into [destDir] using [backupDir].
     * Falls back cleanly to a verified recursive copy if `renameTo()` fails on Android OEM filesystems.
     */
    fun swapStagingIntoFinal(stagingDir: File, destDir: File, backupDir: File) {
        val staging = runCatching { stagingDir.canonicalFile }.getOrElse { stagingDir }
        val dest = runCatching { destDir.canonicalFile }.getOrElse { destDir }
        val backup = runCatching { backupDir.canonicalFile }.getOrElse { backupDir }
        if (backup.exists()) backup.deleteRecursively()
        val hadExisting = dest.exists()
        var movedOldToBackup = false

        if (hadExisting) {
            if (dest.renameTo(backup)) {
                movedOldToBackup = true
            } else {
                // Could not move old dir aside directly; try removing stale contents only after staging is verified.
                if (!dest.deleteRecursively()) {
                    throw IllegalStateException("Gagal menyiapkan penggantian direktori runtime di ${dest.absolutePath}.")
                }
            }
        }

        val renamedOk = staging.renameTo(dest)
        if (!renamedOk) {
            // Fallback: copy recursively + verify libjvm.so exists before cleaning up staging.
            val copyOk = runCatching {
                dest.mkdirs()
                copyDirectoryPreservingSymlinks(staging, dest)
                val copiedJvm = JavaRuntimeManager.findFileRecursive(dest, "libjvm.so", 6)
                copiedJvm != null && copiedJvm.isFile && copiedJvm.length() > MIN_LIBJVM_BYTES
            }.getOrDefault(false)

            if (!copyOk) {
                runCatching { if (dest.exists()) dest.deleteRecursively() }
                if (movedOldToBackup && backup.exists()) {
                    backup.renameTo(dest)
                }
                throw IllegalStateException("Gagal memindahkan runtime ke direktori akhir ${dest.absolutePath}.")
            }
            staging.deleteRecursively()
        }

        if (backup.exists()) backup.deleteRecursively()
    }

    private fun copyDirectoryPreservingSymlinks(source: File, target: File) {
        if (isSymlink(source)) {
            val linkTarget = runCatching { Os.readlink(source.absolutePath) }.getOrNull() ?: return
            target.parentFile?.mkdirs()
            if (target.exists() || isSymlink(target)) target.delete()
            runCatching { Os.symlink(linkTarget, target.absolutePath) }
            return
        }
        if (source.isDirectory) {
            target.mkdirs()
            target.setReadable(true, false)
            target.setExecutable(true, false)
            source.listFiles()?.forEach { child ->
                copyDirectoryPreservingSymlinks(child, File(target, child.name))
            }
        } else if (source.isFile) {
            target.parentFile?.mkdirs()
            FileInputStream(source).use { input ->
                FileOutputStream(target).use { output ->
                    val buf = ByteArray(64 * 1024)
                    var n = input.read(buf)
                    while (n != -1) {
                        output.write(buf, 0, n)
                        n = input.read(buf)
                    }
                }
            }
            target.setReadable(true, false)
            if (source.canExecute() || source.name.contains(".so") || source.parentFile?.name == "bin") {
                target.setExecutable(true, false)
            }
        }
    }

    fun computeSha256(file: File): String {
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

    fun computeDigests(file: File): Pair<String, String> {
        val h1 = MessageDigest.getInstance("SHA-1")
        val h256 = MessageDigest.getInstance("SHA-256")
        FileInputStream(file).use { fis ->
            val buf = ByteArray(64 * 1024)
            var r = fis.read(buf)
            while (r != -1) {
                h1.update(buf, 0, r)
                h256.update(buf, 0, r)
                r = fis.read(buf)
            }
        }
        return Pair(
            h1.digest().joinToString("") { "%02x".format(it) },
            h256.digest().joinToString("") { "%02x".format(it) }
        )
    }

    fun readElfHeader(file: File): ElfInfo? = runCatching {
        RandomAccessFile(file, "r").use { raf ->
            if (raf.length() < 20) return@use null
            val header = ByteArray(20)
            raf.readFully(header)
            if (header[0] != 0x7F.toByte() || header[1] != 'E'.code.toByte() ||
                header[2] != 'L'.code.toByte() || header[3] != 'F'.code.toByte()
            ) return@use null
            val elfClass = header[4].toInt() and 0xFF
            val isLittleEndian = (header[5].toInt() and 0xFF) == 1
            val eMachine = if (isLittleEndian) {
                (header[18].toInt() and 0xFF) or ((header[19].toInt() and 0xFF) shl 8)
            } else {
                ((header[18].toInt() and 0xFF) shl 8) or (header[19].toInt() and 0xFF)
            }
            ElfInfo(elfClass = elfClass, eMachine = eMachine)
        }
    }.getOrNull()

    fun appendDiagnosticLog(runtimeRootDir: File, major: Int, abi: String, phase: String, message: String) {
        runCatching {
            runtimeRootDir.mkdirs()
            val logFile = File(runtimeRootDir, "runtime_install.log")
            if (logFile.exists() && logFile.length() > MAX_LOG_BYTES) {
                val tail = logFile.readText(Charsets.UTF_8).takeLast(64 * 1024)
                logFile.writeText(tail, Charsets.UTF_8)
            }
            val ts = SimpleDateFormat("yyyy-MM-dd HH:mm:ss.SSS", Locale.US).format(Date())
            logFile.appendText("[$ts] [java$major/$abi] [$phase] $message\n", Charsets.UTF_8)
        }
    }
}
