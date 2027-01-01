package com.nexora.launcher.ui

import android.net.Uri
import android.os.Build
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.nexora.launcher.bridge.NativeBridge
import com.nexora.launcher.javaengine.JavaCoreEngine
import com.nexora.launcher.javaengine.MinecraftDownloadEngine
import com.nexora.launcher.launch.GameLaunchManager
import com.nexora.launcher.runtime.RuntimeManager
import com.nexora.launcher.storage.ContentTarget
import com.nexora.launcher.storage.StorageManager
import com.nexora.launcher.version.VersionManager
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import org.json.JSONObject
import java.io.File

enum class LauncherSection(val title: String) {
    VERSIONS("Versions"),
    RUNTIMES("Runtimes"),
    DOWNLOADS("Downloads"),
    CONTENT("Content"),
    GRAPHICS("Graphics & ABI"),
    ACCOUNTS("Accounts"),
    LOGS("Logs")
}

data class VersionDownloadState(
    val versionId: String = "",
    val active: Boolean = false,
    val completed: Boolean = false,
    val failed: Boolean = false,
    val progress: Int = 0,
    val label: String = "",
    val phase: String = "",
    val currentFile: String = "",
    val filesDone: Int = 0,
    val filesTotal: Int = 0,
    val bytesDone: Long = 0L,
    val bytesTotal: Long = 0L,
    val error: String? = null
)

data class LauncherUiState(
    val activeSection: LauncherSection = LauncherSection.VERSIONS,
    val nativeReady: Boolean = false,
    val deviceAbis: String = Build.SUPPORTED_ABIS.joinToString(", "),
    val engineAbi: String = JavaCoreEngine.targetAbi(),
    val engineVersion: String = JavaCoreEngine.ENGINE_VERSION,
    val statusText: String = "",
    val outputText: String = "",
    val isBusy: Boolean = false,
    val activeContentTarget: ContentTarget = ContentTarget.MOD,
    val selectedRuntimeId: String = "internal-17",
    val versionDownload: VersionDownloadState = VersionDownloadState()
)

class LauncherViewModel : ViewModel() {
    private val runtimeManager = RuntimeManager()
    private val versionManager = VersionManager()
    private val launchManager = GameLaunchManager()
    private val _state = MutableStateFlow(LauncherUiState())
    val state: StateFlow<LauncherUiState> = _state.asStateFlow()
    @Volatile private var activeDownloadEngine: MinecraftDownloadEngine? = null

    fun bootstrap(initResponse: String) {
        val rendererReady = NativeBridge.isJavaEngineReady()
        val abi = JavaCoreEngine.targetAbi()
        val version = JavaCoreEngine.ENGINE_VERSION
        val status = if (rendererReady) {
            "Java Engine Natif active ($abi)"
        } else {
            "Java Engine active (EGL renderer bridge pending: ${NativeBridge.loadError ?: "unknown"})"
        }

        _state.value = _state.value.copy(
            nativeReady = rendererReady,
            engineAbi = abi,
            engineVersion = version,
            statusText = status,
            outputText = initResponse.ifBlank { "{\"status\":\"ready\",\"engine\":\"java-native\"}" }
        )
    }

    fun selectSection(section: LauncherSection) {
        _state.value = _state.value.copy(activeSection = section)
        when (section) {
            LauncherSection.VERSIONS -> loadVersionManagerSnapshot(forceRefresh = false)
            LauncherSection.RUNTIMES -> loadRuntimeCatalog()
            LauncherSection.DOWNLOADS -> refreshDownloads()
            LauncherSection.CONTENT -> scanContent("mods")
            LauncherSection.GRAPHICS -> probeGraphics()
            LauncherSection.ACCOUNTS -> refreshAccounts()
            LauncherSection.LOGS -> refreshLogs()
        }
    }

    fun loadVersionManagerSnapshot(forceRefresh: Boolean = false) {
        runEngineTask("Loading official Mojang Version Manager snapshot...") {
            versionManager.getSnapshot(forceRefresh)
        }
    }

    fun installMinecraftVersion(versionId: String) {
        runEngineTask("Preparing official Mojang install for Minecraft $versionId...") {
            versionManager.installVersion(versionId)
        }
    }

    fun cancelActiveVersionDownload() {
        val eng = activeDownloadEngine
        if (eng != null) {
            eng.cancelActiveDownload()
        }
        val cur = _state.value.versionDownload
        if (cur.active) {
            _state.value = _state.value.copy(
                isBusy = false,
                statusText = "Dibatalkan",
                versionDownload = cur.copy(
                    active = false,
                    failed = true,
                    label = "Unduhan dibatalkan",
                    error = "Dibatalkan oleh pengguna"
                )
            )
        }
    }

    /**
     * Installs an official Mojang version with real progress callbacks piped to UI state
     * (used by the inline Home #bar, expanded capsule #dlt, Version Manager, Download Manager, and Account Drawer #tasks).
     */
    fun installMinecraftVersionWithProgress(versionId: String) {
        if (_state.value.versionDownload.active) return
        _state.value = _state.value.copy(
            isBusy = true,
            statusText = "Mengunduh Minecraft $versionId...",
            versionDownload = VersionDownloadState(
                versionId = versionId,
                active = true,
                completed = false,
                failed = false,
                progress = 0,
                label = "Mengunduh 0%",
                phase = "Menyiapkan metadata Mojang",
                error = null
            )
        )
        viewModelScope.launch(Dispatchers.IO) {
            val engine = runCatching {
                MinecraftDownloadEngine(
                    minecraftRoot = File(JavaCoreEngine.requireBaseDir(), ".minecraft"),
                    cacheRoot = JavaCoreEngine.requireCacheDir()
                )
            }.getOrElse { err ->
                val msg = err.message ?: "Engine belum siap"
                _state.value = _state.value.copy(
                    isBusy = false,
                    statusText = "Error",
                    outputText = msg,
                    versionDownload = VersionDownloadState(
                        versionId = versionId,
                        active = false,
                        failed = true,
                        label = "Gagal: $msg",
                        error = msg
                    )
                )
                return@launch
            }
            activeDownloadEngine = engine
            runCatching {
                val result = engine.installVersion(
                    versionId = versionId,
                    abi = JavaCoreEngine.targetAbi(),
                    assetScope = "full"
                ) { snap ->
                    val pct = snap.progressPercent.coerceIn(0, 100)
                    val label = when {
                        snap.state == "completed" -> "Unduhan selesai"
                        snap.state == "failed" -> "Gagal: ${snap.error ?: "kesalahan unduhan"}"
                        pct in 1..99 -> "Mengunduh $pct%"
                        snap.phase.isNotBlank() -> snap.phase
                        else -> "Mengunduh 0%"
                    }
                    _state.value = _state.value.copy(
                        versionDownload = VersionDownloadState(
                            versionId = versionId,
                            active = snap.state != "completed" && snap.state != "failed",
                            completed = snap.state == "completed",
                            failed = snap.state == "failed",
                            progress = pct,
                            label = label,
                            phase = snap.phase,
                            currentFile = snap.currentFile,
                            filesDone = snap.filesDone,
                            filesTotal = snap.filesTotal,
                            bytesDone = snap.bytesDone,
                            bytesTotal = snap.bytesTotal,
                            error = snap.error
                        )
                    )
                }
                val ok = result.optBoolean("ok", false)
                if (ok) {
                    if (versionManager.getDefaultVersionId() == null) {
                        versionManager.setDefaultVersion(versionId)
                    }
                    // Create a ready vanilla instance automatically if none exists for this version
                    val existingArr = JSONObject(versionManager.listInstances()).optJSONArray("instances")
                    var hasMatching = false
                    if (existingArr != null) {
                        for (i in 0 until existingArr.length()) {
                            if (existingArr.optJSONObject(i)?.optString("versionId") == versionId) {
                                hasMatching = true
                                break
                            }
                        }
                    }
                    if (!hasMatching) {
                        val maxRam = if (_state.value.engineAbi == "armeabi-v7a") 1024 else 2048
                        versionManager.createInstance(
                            name = "Java $versionId",
                            versionId = versionId,
                            javaRuntimeId = _state.value.selectedRuntimeId,
                            maxMemoryMb = maxRam
                        )
                    }
                }
                result
            }.onSuccess { res ->
                activeDownloadEngine = null
                val ok = res.optBoolean("ok", false)
                val errMsg = res.optString("error").takeIf { it.isNotBlank() }
                _state.value = _state.value.copy(
                    isBusy = false,
                    statusText = if (ok) "Ready" else "Error",
                    outputText = res.toString(2),
                    versionDownload = if (ok) {
                        VersionDownloadState(
                            versionId = versionId,
                            active = false,
                            completed = true,
                            failed = false,
                            progress = 100,
                            label = "Unduhan selesai",
                            phase = "Selesai",
                            error = null
                        )
                    } else {
                        VersionDownloadState(
                            versionId = versionId,
                            active = false,
                            completed = false,
                            failed = true,
                            progress = _state.value.versionDownload.progress,
                            label = "Gagal: ${errMsg ?: "unduhan tidak lengkap"}",
                            phase = "Gagal",
                            error = errMsg ?: "Unduhan gagal"
                        )
                    }
                )
            }.onFailure { err ->
                activeDownloadEngine = null
                val msg = err.message ?: "Gagal mengunduh Minecraft $versionId"
                _state.value = _state.value.copy(
                    isBusy = false,
                    statusText = "Error",
                    outputText = msg,
                    versionDownload = VersionDownloadState(
                        versionId = versionId,
                        active = false,
                        completed = false,
                        failed = true,
                        progress = _state.value.versionDownload.progress,
                        label = "Gagal: $msg",
                        phase = "Gagal",
                        error = msg
                    )
                )
            }
        }
    }

    fun verifyOrRepairMinecraftVersion(versionId: String, repair: Boolean) {
        val action = if (repair) "Verifying & repairing" else "Verifying SHA-1 integrity of"
        runEngineTask("$action Minecraft $versionId...") {
            if (repair) versionManager.repairVersion(versionId) else versionManager.verifyVersion(versionId)
        }
    }

    fun createInstance(name: String, versionId: String, runtimeId: String = "") {
        runEngineTask("Creating isolated instance '$name' for Minecraft $versionId...") {
            val maxRam = if (_state.value.engineAbi == "armeabi-v7a") 1024 else 2048
            versionManager.createInstance(name, versionId, runtimeId, maxRam)
        }
    }

    fun deleteInstance(instanceId: String) {
        runEngineTask("Deleting instance '$instanceId'...") {
            versionManager.deleteInstance(instanceId)
        }
    }

    fun inspectLaunchPreflight(
        instanceId: String,
        requiresOfficialEntitlement: Boolean = false
    ) {
        runEngineTask("Running launch preflight for instance '$instanceId'...") {
            launchManager.buildPreflight(
                instanceId = instanceId,
                runtimeId = _state.value.selectedRuntimeId,
                requiresOfficialEntitlement = requiresOfficialEntitlement
            )
        }
    }

    fun launchMinecraftInstance(
        instanceId: String,
        requiresOfficialEntitlement: Boolean = false
    ) {
        runEngineTask("Starting Minecraft Java JVM for instance '$instanceId'...") {
            launchManager.launchInstance(
                instanceId = instanceId,
                runtimeId = _state.value.selectedRuntimeId,
                requiresOfficialEntitlement = requiresOfficialEntitlement
            )
        }
    }

    fun stopMinecraftInstance() {
        runEngineTask("Sending graceful stop request...") {
            """{"stopRequested":${launchManager.stopGracefully()}}"""
        }
    }

    fun forceStopMinecraftInstance() {
        runEngineTask("Force-stopping Minecraft process...") {
            """{"forceStopped":${launchManager.forceStop()}}"""
        }
    }

    fun pollMinecraftProcess() {
        runEngineTask("Polling JVM process status and logs...") {
            val status = launchManager.getStatus()
            val logs = launchManager.pollNewLogs()
            "--- Process Status ---\n$status\n\n--- Process Logs ---\n$logs"
        }
    }

    fun selectRuntime(runtimeId: String) {
        _state.value = _state.value.copy(selectedRuntimeId = runtimeId)
    }

    fun loadRuntimeCatalog() {
        _state.value = _state.value.copy(activeContentTarget = ContentTarget.JAVA_RUNTIME)
        runEngineTask("Loading Android OpenJDK runtime catalog & compatibility matrix...") {
            val catalog = runtimeManager.listCatalog()
            val installed = runtimeManager.listInstalledRuntimes()
            val rec116 = runtimeManager.resolveForMinecraft("1.16.5")
            val rec1204 = runtimeManager.resolveForMinecraft("1.20.4")
            val rec1214 = runtimeManager.resolveForMinecraft("1.21.4")
            "--- Java Runtime Catalog ---\n$catalog\n\n--- Installed Runtimes ---\n$installed\n\n--- Compatibility Checks ---\nMC 1.16.5: $rec116\nMC 1.20.4: $rec1204\nMC 1.21.4: $rec1214"
        }
    }

    fun verifySelectedRuntime(runtimeId: String = _state.value.selectedRuntimeId) {
        runEngineTask("Verifying runtime '$runtimeId' (ELF ABI & libjvm.so)...") {
            runtimeManager.verify(runtimeId)
        }
    }

    fun setDefaultRuntime(runtimeId: String = _state.value.selectedRuntimeId) {
        runEngineTask("Setting '$runtimeId' as default runtime...") {
            runtimeManager.setDefault(runtimeId)
        }
    }

    fun deleteSelectedRuntime(runtimeId: String = _state.value.selectedRuntimeId) {
        runEngineTask("Deleting runtime '$runtimeId'...") {
            runtimeManager.delete(runtimeId)
        }
    }

    fun testSelectedRuntimeJvm(context: android.content.Context, runtimeId: String = _state.value.selectedRuntimeId) {
        runEngineTask("Booting isolated JVM probe (:jvmprobe) for '$runtimeId'...") {
            val maxHeap = if (_state.value.engineAbi == "armeabi-v7a") 512 else 768
            runtimeManager.runLiveJvmTest(
                runtimeId = runtimeId,
                heapMinMb = 256,
                heapMaxMb = maxHeap,
                context = context.applicationContext
            )
        }
    }

    fun loadVersions(forceRefresh: Boolean, filter: String) {
        runEngineTask("Fetching Mojang version_manifest_v2.json ($filter)...") {
            JavaCoreEngine.fetchVersionManifest(forceRefresh, filter)
        }
    }

    fun enqueueManifestCacheDownload(url: String, storageManager: StorageManager) {
        runEngineTask("Enqueueing HTTPS download task...") {
            val dest = "${storageManager.cacheDir.absolutePath}/downloads/manual_artifact.json"
            val req = """{"url":"$url","destination":"$dest"}"""
            JavaCoreEngine.enqueueDownload(req)
        }
    }

    fun refreshDownloads() {
        runEngineTask("Reading download queue...") {
            JavaCoreEngine.getDownloadQueue()
        }
    }

    fun scanContent(category: String) {
        val target = when (category) {
            "mods" -> ContentTarget.MOD
            "resourcepacks" -> ContentTarget.RESOURCE_PACK
            "shaderpacks" -> ContentTarget.SHADER_PACK
            "modpacks" -> ContentTarget.MODPACK
            else -> ContentTarget.JAVA_RUNTIME
        }
        _state.value = _state.value.copy(activeContentTarget = target)
        runEngineTask("Scanning $category in scoped storage...") {
            JavaCoreEngine.scanContent(category)
        }
    }

    fun importFile(uri: Uri, storageManager: StorageManager) {
        val target = _state.value.activeContentTarget
        viewModelScope.launch(Dispatchers.IO) {
            _state.value = _state.value.copy(isBusy = true, statusText = "Importing file to ${target.dirName}...")
            runCatching {
                storageManager.importDocument(uri, target)
            }.onSuccess { result ->
                _state.value = _state.value.copy(
                    isBusy = false,
                    statusText = "Imported ${result.targetFile.name} (${result.sizeBytes} bytes)",
                    outputText = "File: ${result.targetFile.absolutePath}\nSize: ${result.sizeBytes} bytes\nSHA-256: ${result.sha256}"
                )
            }.onFailure { err ->
                _state.value = _state.value.copy(
                    isBusy = false,
                    statusText = "Import failed",
                    outputText = err.message ?: "Unknown import error"
                )
            }
        }
    }

    fun probeGraphics() {
        runEngineTask("Probing Android EGL / OpenGL ES capabilities...") {
            val caps = NativeBridge.safeProbeGraphicsCaps()
            val backends = JavaCoreEngine.listRendererCatalog()
            "--- EGL / GLES Hardware Probe ---\n$caps\n\n--- Registered Renderer Backends ---\n$backends"
        }
    }

    fun refreshAccounts() {
        runEngineTask("Loading separated Offline & Microsoft accounts...") {
            val offline = JavaCoreEngine.listOfflineAccounts()
            val microsoft = JavaCoreEngine.listMicrosoftAccounts()
            val active = JavaCoreEngine.getActiveAccount()
            "--- Active Account ---\n$active\n\n--- Microsoft Accounts (microsoft_accounts.json) ---\n$microsoft\n\n--- Offline Accounts (offline_accounts.json) ---\n$offline"
        }
    }

    fun addOfflineAccount(username: String) {
        runEngineTask("Creating offline profile '$username'...") {
            JavaCoreEngine.addOfflineAccount(username)
        }
    }

    fun editOfflineAccount(currentUuid: String, newUsername: String) {
        runEngineTask("Renaming offline profile to '$newUsername'...") {
            JavaCoreEngine.editOfflineAccount(currentUuid, newUsername)
        }
    }

    fun switchAccount(uuid: String) {
        runEngineTask("Switching active account...") {
            JavaCoreEngine.switchAccount(uuid)
        }
    }

    fun removeAccount(uuid: String) {
        runEngineTask("Removing account...") {
            val removed = JavaCoreEngine.removeAccount(uuid)
            """{"removed":$removed,"uuid":"$uuid"}"""
        }
    }

    fun checkOfflineServerAccess(uuid: String, serverOnlineMode: Boolean) {
        runEngineTask("Checking server access policy...") {
            JavaCoreEngine.checkServerAccess(uuid, serverOnlineMode)
        }
    }

    fun startMicrosoftLogin(clientId: String) {
        runEngineTask("Starting Microsoft OAuth2 Device Code login...") {
            JavaCoreEngine.startMicrosoftDeviceCode(clientId)
        }
    }

    fun refreshLogs() {
        runEngineTask("Loading recent Java Engine logs...") {
            JavaCoreEngine.getRecentLogs(100)
        }
    }

    private fun runEngineTask(label: String, block: () -> String) {
        viewModelScope.launch(Dispatchers.IO) {
            _state.value = _state.value.copy(isBusy = true, statusText = label)
            runCatching(block).onSuccess { result ->
                _state.value = _state.value.copy(
                    isBusy = false,
                    statusText = "Ready",
                    outputText = result
                )
            }.onFailure { err ->
                _state.value = _state.value.copy(
                    isBusy = false,
                    statusText = "Error",
                    outputText = err.message ?: "Java Engine call failed"
                )
            }
        }
    }
}
