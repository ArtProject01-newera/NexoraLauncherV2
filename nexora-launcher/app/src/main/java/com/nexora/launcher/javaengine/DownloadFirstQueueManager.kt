package com.nexora.launcher.javaengine

import android.content.Context
import android.net.ConnectivityManager
import android.net.Network
import android.net.NetworkCapabilities
import android.net.NetworkRequest
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicBoolean

/**
 * Persistent, sequential, non-simulated Download First Queue Manager.
 *
 * Guarantees:
 * - Single sequential worker thread (never duplicates downloads).
 * - Persists queue order, per-item attempts, failures, and offline pause state to disk.
 * - Skips components that are already installed & valid on disk.
 * - Automatically retries transient network errors up to [RealSetupManager.MAX_QUEUE_ATTEMPTS]
 *   with exponential backoff, transitioning status to "Mengunduh ulang".
 * - Pauses automatically on lost connectivity and resumes automatically when network returns.
 * - Keeps going to remaining independent components if one component fails (never wipes valid items).
 * - Performs a real final verification check; `setupComplete` is true ONLY when every required
 *   component is genuinely installed and verified.
 */
class DownloadFirstQueueManager private constructor(
    private val appContext: Context,
    baseStorageDir: File,
    runtimeRootDir: File
) {
    val setupManager = RealSetupManager(appContext, baseStorageDir, runtimeRootDir)

    private val queueStateFile = File(File(baseStorageDir, "files/config"), "setup_queue_state.json")
    private val executor = Executors.newSingleThreadExecutor { r ->
        Thread(r, "NexoraDownloadFirstQueue").apply { isDaemon = true }
    }
    private val lock = Any()
    private val running = AtomicBoolean(false)
    private val cancelRequested = AtomicBoolean(false)

    private val _snapshotFlow = MutableStateFlow<RealSetupSnapshot?>(null)
    val snapshotFlow: StateFlow<RealSetupSnapshot?> = _snapshotFlow.asStateFlow()

    @Volatile private var listener: ((RealSetupSnapshot) -> Unit)? = null
    @Volatile private var activeMcVersion: String = "1.21.4"
    @Volatile private var queueOrder: MutableList<String> = mutableListOf()
    @Volatile private var failedItems: MutableMap<String, JSONObject> = linkedMapOf()
    @Volatile private var pausedOffline: Boolean = false
    @Volatile private var persistedActive: Boolean = false
    @Volatile private var networkCallbackRegistered = false
    private var networkCallback: ConnectivityManager.NetworkCallback? = null

    init {
        loadPersistedState()
        registerNetworkCallback()
    }

    fun setServiceListener(cb: ((RealSetupSnapshot) -> Unit)?) {
        listener = cb
    }

    fun isRunning(): Boolean = running.get()

    fun isPausedOffline(): Boolean = pausedOffline

    fun hasPendingPersistedQueue(): Boolean = synchronized(lock) {
        (persistedActive || pausedOffline) && queueOrder.isNotEmpty()
    }

    fun persistedMcVersion(): String = activeMcVersion

    fun refreshSnapshot(mcVersion: String = activeMcVersion, forceRefreshCatalog: Boolean = false): RealSetupSnapshot {
        activeMcVersion = mcVersion.ifBlank { "1.21.4" }
        val snap = setupManager.inspect(activeMcVersion, forceRefreshCatalog)
        publish(snap)
        return snap
    }

    private fun publish(snap: RealSetupSnapshot) {
        _snapshotFlow.value = snap
        listener?.invoke(snap)
    }

    private fun loadPersistedState() {
        runCatching {
            if (!queueStateFile.exists()) return
            val obj = JSONObject(queueStateFile.readText(Charsets.UTF_8))
            synchronized(lock) {
                activeMcVersion = obj.optString("mcVersion", "1.21.4").ifBlank { "1.21.4" }
                persistedActive = obj.optBoolean("queueRunning", false)
                pausedOffline = obj.optBoolean("pausedOffline", false)
                queueOrder.clear()
                val arr = obj.optJSONArray("queueOrder") ?: JSONArray()
                for (i in 0 until arr.length()) {
                    val id = arr.optString(i)
                    if (id.isNotBlank() && id != "minecraft-core") queueOrder.add(id)
                }
                failedItems.clear()
                val fails = obj.optJSONObject("failedItems") ?: JSONObject()
                val keys = fails.keys()
                while (keys.hasNext()) {
                    val k = keys.next()
                    if (k == "minecraft-core") continue
                    fails.optJSONObject(k)?.let { failedItems[k] = it }
                }
            }
        }
    }

    private fun persistState(activeId: String?, runningFlag: Boolean) {
        runCatching {
            val payload = synchronized(lock) {
                val fails = JSONObject()
                failedItems.forEach { (id, info) -> fails.put(id, info) }
                JSONObject()
                    .put("schemaVersion", 1)
                    .put("mcVersion", activeMcVersion)
                    .put("queueRunning", runningFlag)
                    .put("pausedOffline", pausedOffline)
                    .put("activeComponentId", activeId ?: JSONObject.NULL)
                    .put("queueOrder", JSONArray(queueOrder))
                    .put("failedItems", fails)
                    .put("updatedAt", System.currentTimeMillis())
            }
            JavaCoreEngine.atomicWrite(queueStateFile, payload.toString(2))
        }
    }

    private fun registerNetworkCallback() {
        if (networkCallbackRegistered) return
        runCatching {
            val cm = appContext.getSystemService(Context.CONNECTIVITY_SERVICE) as? ConnectivityManager
                ?: return
            val req = NetworkRequest.Builder()
                .addCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)
                .build()
            val cb = object : ConnectivityManager.NetworkCallback() {
                override fun onAvailable(network: Network) {
                    if (pausedOffline && !running.get() && hasPendingPersistedQueue()) {
                        resumePendingQueueIfAny()
                    }
                }
            }
            cm.registerNetworkCallback(req, cb)
            networkCallback = cb
            networkCallbackRegistered = true
        }
    }

    /**
     * Enqueues all missing/invalid required components sequentially and starts processing.
     * Already-running queues are never duplicated.
     */
    fun enqueueAllRequired(mcVersion: String): Boolean {
        val cleanMc = mcVersion.trim().ifBlank { "1.21.4" }
        if (running.get()) {
            // Do not duplicate an active queue.
            return false
        }
        activeMcVersion = cleanMc
        cancelRequested.set(false)
        pausedOffline = false
        persistedActive = true
        executor.execute {
            runAllRequiredFlow(cleanMc, forceCatalogRefresh = true, overrideOrder = null)
        }
        return true
    }

    /**
     * Enqueues a single component (or retry) on the same sequential queue so processes never overlap.
     */
    fun enqueueSingle(componentId: String, mcVersion: String, isRetry: Boolean): Boolean {
        val cleanMc = mcVersion.trim().ifBlank { "1.21.4" }
        if (running.get()) {
            synchronized(lock) {
                if (!queueOrder.contains(componentId)) {
                    queueOrder.add(componentId)
                    setupManager.markComponentQueued(componentId)
                    persistState(null, true)
                }
            }
            return false
        }
        activeMcVersion = cleanMc
        cancelRequested.set(false)
        pausedOffline = false
        persistedActive = true
        executor.execute {
            if (isRetry) {
                runCatching {
                    setupManager.clearComponentLiveState(componentId)
                    synchronized(lock) { failedItems.remove(componentId) }
                }
            }
            runAllRequiredFlow(cleanMc, forceCatalogRefresh = isRetry, overrideOrder = listOf(componentId))
        }
        return true
    }

    /**
     * Restores an interrupted or offline-paused queue persisted before app close or process restart.
     */
    fun resumePendingQueueIfAny(): Boolean {
        if (running.get()) return false
        val pendingOrder: List<String>
        val version: String
        synchronized(lock) {
            if ((!persistedActive && !pausedOffline) || queueOrder.isEmpty()) return false
            pendingOrder = queueOrder.toList()
            version = activeMcVersion
        }
        val anyNeedsNetwork = pendingOrder.any { !setupManager.isComponentBundledOffline(it, version) }
        if (anyNeedsNetwork && !setupManager.isInternetCurrentlyAvailable()) {
            pausedOffline = true
            pendingOrder.forEach { id ->
                if (!setupManager.isComponentInstalledAndValid(id, version)) {
                    setupManager.markComponentPausedOffline(id, "Koneksi internet terputus. Antrean akan lanjut otomatis saat online.")
                }
            }
            setupManager.setQueueOverlayState(
                active = false,
                pausedOffline = true,
                order = pendingOrder,
                activeComponentId = pendingOrder.firstOrNull(),
                activePhaseLabel = "Menunggu koneksi internet…"
            )
            persistState(pendingOrder.firstOrNull(), false)
            publish(setupManager.inspect(version, false))
            return false
        }
        cancelRequested.set(false)
        pausedOffline = false
        persistedActive = true
        executor.execute {
            runAllRequiredFlow(version, forceCatalogRefresh = false, overrideOrder = pendingOrder)
        }
        return true
    }

    fun cancelQueue() {
        cancelRequested.set(true)
        pausedOffline = false
        persistedActive = false
        setupManager.cancelAll()
        synchronized(lock) {
            for (id in queueOrder) {
                if (!setupManager.isComponentInstalledAndValid(id, activeMcVersion)) {
                    setupManager.clearComponentLiveState(id)
                }
            }
            queueOrder.clear()
        }
        setupManager.setQueueOverlayState(
            active = false,
            pausedOffline = false,
            order = emptyList(),
            activeComponentId = null,
            activePhaseLabel = "Antrean dibatalkan"
        )
        persistState(null, false)
        publish(setupManager.inspect(activeMcVersion, false))
    }

    private fun runAllRequiredFlow(
        mcVersion: String,
        forceCatalogRefresh: Boolean,
        overrideOrder: List<String>?
    ) {
        if (!running.compareAndSet(false, true)) return
        try {
            // 1. Inspect real catalog & disk integrity
            setupManager.setQueueOverlayState(
                active = true,
                pausedOffline = false,
                order = overrideOrder ?: emptyList(),
                activeComponentId = null,
                activePhaseLabel = "Memeriksa komponen wajib…"
            )
            publish(setupManager.inspect(mcVersion, forceCatalogRefresh))

            val initialOrder = overrideOrder ?: setupManager.getInstallAllQueueOrder(mcVersion)
            val pending = mutableListOf<String>()
            synchronized(lock) {
                for (id in initialOrder) {
                    val (incompat, _) = setupManager.isComponentIncompatible(id, mcVersion)
                    if (incompat) {
                        failedItems.remove(id)
                        setupManager.clearComponentLiveState(id)
                        continue
                    }
                    if (!setupManager.isComponentInstalledAndValid(id, mcVersion)) {
                        pending.add(id)
                    } else {
                        failedItems.remove(id)
                    }
                }
                queueOrder.clear()
                queueOrder.addAll(pending)
                pending.forEach { id ->
                    setupManager.markComponentQueued(id, attempt = 0, maxAttempts = RealSetupManager.MAX_QUEUE_ATTEMPTS)
                }
            }

            if (pending.isEmpty()) {
                // Everything required is already installed and verified!
                finishQueue(mcVersion, cancelled = false)
                return
            }

            persistState(pending.first(), true)
            setupManager.setQueueOverlayState(
                active = true,
                pausedOffline = false,
                order = pending.toList(),
                activeComponentId = pending.first(),
                activePhaseLabel = "Memulai antrean (${pending.size} komponen)…"
            )
            publish(setupManager.inspect(mcVersion, false))

            // 2. Process queue sequentially, item by item, without stopping after one item
            var idx = 0
            while (idx < synchronized(lock) { queueOrder.size }) {
                if (cancelRequested.get()) {
                    finishQueue(mcVersion, cancelled = true)
                    return
                }

                val componentId = synchronized(lock) { queueOrder[idx] }

                // Skip if another check already validated this component on disk or it is incompatible
                val (incompatNow, _) = setupManager.isComponentIncompatible(componentId, mcVersion)
                if (incompatNow) {
                    synchronized(lock) { failedItems.remove(componentId) }
                    setupManager.clearComponentLiveState(componentId)
                    idx++
                    continue
                }
                if (setupManager.isComponentInstalledAndValid(componentId, mcVersion)) {
                    synchronized(lock) { failedItems.remove(componentId) }
                    setupManager.clearComponentLiveState(componentId)
                    idx++
                    continue
                }

                // Pause cleanly if connectivity drops (except offline-bundled APK components & local renderer check)
                val needsNetwork = !setupManager.isComponentBundledOffline(componentId, mcVersion)
                if (needsNetwork && !setupManager.isInternetCurrentlyAvailable()) {
                    val remaining = synchronized(lock) { queueOrder.subList(idx, queueOrder.size).toList() }
                    pausedOffline = true
                    persistedActive = true
                    remaining.forEach { remId ->
                        setupManager.markComponentPausedOffline(
                            remId,
                            "Koneksi internet terputus. Akan dilanjutkan otomatis saat online."
                        )
                    }
                    setupManager.setQueueOverlayState(
                        active = false,
                        pausedOffline = true,
                        order = remaining,
                        activeComponentId = componentId,
                        activePhaseLabel = "Menunggu koneksi internet…"
                    )
                    persistState(componentId, false)
                    publish(setupManager.inspect(mcVersion, false))
                    return
                }

                // Run bounded retry loop for this component
                val maxAttempts = RealSetupManager.MAX_QUEUE_ATTEMPTS
                var succeeded = false
                var lastErr: Throwable? = null
                var lastRetryable = true

                for (attempt in 1..maxAttempts) {
                    if (cancelRequested.get()) {
                        finishQueue(mcVersion, cancelled = true)
                        return
                    }
                    if (attempt > 1) {
                        val backoffMs = when (attempt) {
                            2 -> 1200L
                            3 -> 3500L
                            else -> 8000L
                        }
                        setupManager.markComponentRetrying(
                            componentId,
                            attempt,
                            maxAttempts,
                            lastErr?.message ?: "gangguan jaringan sementara"
                        )
                        setupManager.setQueueOverlayState(
                            active = true,
                            pausedOffline = false,
                            order = synchronized(lock) { queueOrder.toList() },
                            activeComponentId = componentId,
                            activePhaseLabel = "Mengunduh ulang ($attempt/$maxAttempts)…"
                        )
                        publish(setupManager.inspect(mcVersion, false))
                        runCatching { Thread.sleep(backoffMs) }
                        if (cancelRequested.get()) {
                            finishQueue(mcVersion, cancelled = true)
                            return
                        }
                        if (needsNetwork && !setupManager.isInternetCurrentlyAvailable()) {
                            val remaining = synchronized(lock) { queueOrder.subList(idx, queueOrder.size).toList() }
                            pausedOffline = true
                            persistedActive = true
                            remaining.forEach { remId ->
                                setupManager.markComponentPausedOffline(
                                    remId,
                                    "Koneksi hilang saat mencoba ulang. Menunggu koneksi kembali.",
                                    attempt = attempt
                                )
                            }
                            setupManager.setQueueOverlayState(
                                active = false,
                                pausedOffline = true,
                                order = remaining,
                                activeComponentId = componentId,
                                activePhaseLabel = "Menunggu koneksi internet…"
                            )
                            persistState(componentId, false)
                            publish(setupManager.inspect(mcVersion, false))
                            return
                        }
                    }

                    setupManager.setQueueOverlayState(
                        active = true,
                        pausedOffline = false,
                        order = synchronized(lock) { queueOrder.toList() },
                        activeComponentId = componentId,
                        activePhaseLabel = null
                    )
                    persistState(componentId, true)

                    try {
                        setupManager.installComponentAttempt(
                            componentId = componentId,
                            mcVersion = mcVersion,
                            attempt = attempt,
                            maxAttempts = maxAttempts
                        ) { snap ->
                            publish(snap)
                        }
                        succeeded = true
                        synchronized(lock) { failedItems.remove(componentId) }
                        break
                    } catch (err: Throwable) {
                        lastErr = err
                        if (cancelRequested.get()) {
                            finishQueue(mcVersion, cancelled = true)
                            return
                        }
                        lastRetryable = setupManager.isTransientError(err)
                        if (!lastRetryable || attempt >= maxAttempts) {
                            break
                        }
                    }
                }

                if (!succeeded) {
                    val errMsg = lastErr?.message?.takeIf { it.isNotBlank() }
                        ?: "${lastErr?.javaClass?.simpleName ?: "Error"}: Komponen gagal dipasang."
                    val attemptsUsed = if (lastRetryable) maxAttempts else 1
                    setupManager.markComponentFailed(
                        componentId = componentId,
                        message = errMsg,
                        attempt = attemptsUsed,
                        retryable = lastRetryable
                    )
                    synchronized(lock) {
                        failedItems[componentId] = JSONObject()
                            .put("id", componentId)
                            .put("error", errMsg)
                            .put("retryable", lastRetryable)
                            .put("attempts", attemptsUsed)
                            .put("failedAt", System.currentTimeMillis())
                    }
                    persistState(componentId, true)
                    publish(setupManager.inspect(mcVersion, false))
                }

                // Always continue to next item in queue (never wipe previously valid items)
                idx++
            }

            // 3. Final verification pass across all required components
            finishQueue(mcVersion, cancelled = false)
        } catch (err: Throwable) {
            val activeId = synchronized(lock) { queueOrder.firstOrNull() }
            if (activeId != null) {
                val errMsg = err.message?.takeIf { it.isNotBlank() }
                    ?: "${err.javaClass.simpleName}: Antrean terhenti karena kesalahan tak terduga."
                setupManager.markComponentFailed(activeId, errMsg, attempt = 1, retryable = false)
            }
            finishQueue(mcVersion, cancelled = false)
        } finally {
            running.set(false)
        }
    }

    private fun finishQueue(mcVersion: String, cancelled: Boolean) {
        pausedOffline = false
        persistedActive = false
        val remainingFails = synchronized(lock) {
            queueOrder.clear()
            failedItems.keys.toList()
        }
        setupManager.setQueueOverlayState(
            active = false,
            pausedOffline = false,
            order = remainingFails,
            activeComponentId = null,
            activePhaseLabel = if (cancelled) "Antrean dibatalkan" else "Memvalidasi akhir…"
        )
        persistState(null, false)
        val finalSnap = setupManager.inspect(mcVersion, false)
        publish(finalSnap)
    }

    companion object {
        @Volatile private var instance: DownloadFirstQueueManager? = null

        fun getInstance(context: Context): DownloadFirstQueueManager {
            val existing = instance
            if (existing != null) return existing
            return synchronized(this) {
                instance ?: run {
                    val app = context.applicationContext
                    val base = app.filesDir
                    val runtimeRoot = File(app.filesDir, "runtime")
                    DownloadFirstQueueManager(app, base, runtimeRoot).also { instance = it }
                }
            }
        }
    }
}
