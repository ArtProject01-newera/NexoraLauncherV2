package com.nexora.launcher.bridge

import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.StatFs
import android.util.Base64
import android.webkit.JavascriptInterface
import androidx.core.content.ContextCompat
import com.nexora.launcher.BuildConfig
import com.nexora.launcher.NexoraApplication
import com.nexora.launcher.input.ControlLayoutManager
import com.nexora.launcher.input.InputBridge
import com.nexora.launcher.javaengine.JavaContentManager
import com.nexora.launcher.javaengine.JavaCoreEngine
import com.nexora.launcher.javaengine.JavaGameLaunchManager
import com.nexora.launcher.javaengine.JavaInstance
import com.nexora.launcher.javaengine.JavaInstanceManager
import com.nexora.launcher.javaengine.JavaRuntimeManager
import com.nexora.launcher.javaengine.LoaderCatalogClient
import com.nexora.launcher.javaengine.MinecraftDownloadEngine
import com.nexora.launcher.javaengine.ModrinthBrowseClient
import com.nexora.launcher.javaengine.RealSetupManager
import com.nexora.launcher.javaengine.RealSetupSnapshot
import com.nexora.launcher.javaengine.RealSetupStatus
import com.nexora.launcher.javaengine.RuntimeHealthStatus
import com.nexora.launcher.javaengine.SetupDownloadService
import com.nexora.launcher.permissions.LauncherPermissions
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.net.URLDecoder
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.UUID
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.atomic.AtomicBoolean

/**
 * Secure Android WebView <-> Kotlin Backend bridge for the unified React UI.
 *
 * Exposes `window.NexoraAndroid` strictly inside `https://appassets.nexora.local/`
 * and routes every `/api/...` request and `/api/.../stream` subscription to the real
 * Kotlin/Java Minecraft Engine, DownloadFirstQueueManager, JavaRuntimeManager,
 * JavaInstanceManager, JavaContentManager, ModrinthBrowseClient, LoaderCatalogClient,
 * ControlLayoutManager, StorageManager, NativeBridge (JNI libnexora_renderer.so),
 * and isolated `:game` process launcher (GameActivity).
 */
class NexoraWebBridge(
    private val context: Context,
    private val app: NexoraApplication,
    private val scope: CoroutineScope,
    private val onSendJs: (String) -> Unit,
    private val onOpenExternalUrl: (String) -> Boolean,
    private val onRequestPermissions: () -> Unit,
    private val onLaunchGameActivity: (
        instanceId: String,
        accountUuid: String?,
        runtimeId: String?,
        rendererId: String?,
        requiresOfficialEntitlement: Boolean,
        allowExperimentalJava25: Boolean
    ) -> Unit,
    private val onUiReady: () -> Unit
) {
    companion object {
        const val ASSET_HOST = "appassets.nexora.local"
        const val ASSET_ORIGIN = "https://$ASSET_HOST"
        const val START_URL = "$ASSET_ORIGIN/index.html"
        private const val PREFS_NAME = "nexora_web_ui_prefs"
        private const val MAX_BODY_CHARS = 32 * 1024 * 1024 // 32 MB cap for base64 file imports
        private const val MAX_LOG_ENTRIES = 300
    }

    private val prefs by lazy { context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE) }
    private val instanceManager by lazy {
        JavaInstanceManager(File(app.storageManager.internalDataDir, "instances"))
    }
    private val runtimeManager by lazy {
        JavaRuntimeManager.forRuntimeRoot(app.storageManager.runtimeRootDir)
    }
    private val launchManager by lazy {
        JavaGameLaunchManager(
            minecraftRoot = app.storageManager.minecraftDir,
            runtimeManager = runtimeManager,
            instanceManager = instanceManager,
            nativeTmpDir = app.storageManager.nativeTmpDir
        )
    }
    private val downloadEngine by lazy {
        MinecraftDownloadEngine(
            minecraftRoot = app.storageManager.minecraftDir,
            cacheRoot = app.storageManager.cacheDir
        )
    }

    private val setupStreamIds = ConcurrentHashMap.newKeySet<String>()
    private val versionStreamIds = ConcurrentHashMap.newKeySet<String>()
    private val versionJobs = ConcurrentHashMap<String, JSONObject>()
    private val versionJobRunning = AtomicBoolean(false)

    private val rendererSpecs = listOf(
        Triple("gl4es", "GL4ES", listOf("armeabi-v7a", "arm64-v8a")),
        Triple("mobileglues", "MobileGlues", listOf("arm64-v8a")),
        Triple("kopper_zink", "Kopper Zink (Turnip)", listOf("arm64-v8a")),
        Triple("krypton", "Krypton Wrapper", listOf("arm64-v8a")),
        Triple("virglrenderer", "VirGLRenderer", listOf("arm64-v8a")),
        Triple("freedreno", "Freedreno (Adreno)", listOf("arm64-v8a")),
        Triple("panfrost", "Panfrost (Mali)", listOf("arm64-v8a"))
    )

    @JavascriptInterface
    fun notifyUiReady() {
        onUiReady()
    }

    @JavascriptInterface
    fun sendInputEvent(payloadJson: String) {
        if (payloadJson.length > 4096) return
        InputBridge.handleWebInputEvent(payloadJson)
    }

    @JavascriptInterface
    fun getDeviceInfo(): String {
        val abi = JavaCoreEngine.targetAbi()
        return JSONObject()
            .put("platform", "android")
            .put("abi", abi)
            .put("supportedAbis", JSONArray(JavaCoreEngine.supportedAbis()))
            .put("androidVersion", Build.VERSION.RELEASE ?: "unknown")
            .put("sdkInt", Build.VERSION.SDK_INT)
            .put("appVersion", BuildConfig.VERSION_NAME)
            .put("packageName", context.packageName)
            .put("nativeReady", NativeBridge.isReady())
            .put("nativeLoadError", NativeBridge.loadError ?: JSONObject.NULL)
            .put("permissionsSummary", LauncherPermissions.statusSummary(context))
            .toString()
    }

    @JavascriptInterface
    fun openExternalUrl(rawUrl: String): Boolean {
        val clean = rawUrl.trim()
        val parsed = runCatching { Uri.parse(clean) }.getOrNull() ?: return false
        val scheme = parsed.scheme?.lowercase(Locale.US) ?: return false
        if (scheme != "https") return false
        return onOpenExternalUrl(clean)
    }

    @JavascriptInterface
    fun requestPermissions() {
        onRequestPermissions()
    }

    @JavascriptInterface
    fun subscribeStream(streamId: String, pathWithQuery: String) {
        if (streamId.isBlank() || streamId.length > 96) return
        val pathOnly = pathWithQuery.substringBefore('?')
        when (pathOnly) {
            "/api/setup/stream" -> {
                setupStreamIds.add(streamId)
                scope.launch(Dispatchers.IO) {
                    val snap = app.queueManager.snapshotFlow.value
                        ?: runCatching {
                            app.queueManager.refreshSnapshot(
                                mcVersion = queryParam(pathWithQuery, "mcVersion").ifBlank { "1.21.4" },
                                forceRefreshCatalog = false
                            )
                        }.getOrNull()
                    if (snap != null) {
                        pushStreamEvent(streamId, setupSnapshotToJson(snap).toString())
                    }
                }
            }
            "/api/versions/stream" -> {
                versionStreamIds.add(streamId)
                pushStreamEvent(streamId, buildVersionJobsPayload().toString())
            }
        }
    }

    @JavascriptInterface
    fun unsubscribeStream(streamId: String) {
        setupStreamIds.remove(streamId)
        versionStreamIds.remove(streamId)
    }

    fun broadcastSetupSnapshot(snapshot: RealSetupSnapshot) {
        if (setupStreamIds.isEmpty()) return
        val json = setupSnapshotToJson(snapshot).toString()
        for (id in setupStreamIds) {
            pushStreamEvent(id, json)
        }
    }

    private fun broadcastVersionJobs() {
        if (versionStreamIds.isEmpty()) return
        val json = buildVersionJobsPayload().toString()
        for (id in versionStreamIds) {
            pushStreamEvent(id, json)
        }
    }

    @JavascriptInterface
    fun invokeApi(
        requestId: String,
        methodRaw: String,
        pathWithQuery: String,
        bodyText: String,
        headersJson: String
    ) {
        if (requestId.isBlank() || requestId.length > 96) return
        val method = methodRaw.trim().uppercase(Locale.US)
        if (method !in setOf("GET", "POST", "PUT", "PATCH", "DELETE")) {
            sendApiError(requestId, 405, "Method tidak didukung: $method")
            return
        }
        if (!pathWithQuery.startsWith("/api/") || pathWithQuery.length > 2048 || pathWithQuery.contains('\u0000')) {
            sendApiError(requestId, 400, "Path API tidak valid.")
            return
        }
        if (bodyText.length > MAX_BODY_CHARS) {
            sendApiError(requestId, 413, "Payload terlalu besar.")
            return
        }

        scope.launch(Dispatchers.IO) {
            val headers = runCatching { JSONObject(headersJson.ifBlank { "{}" }) }.getOrDefault(JSONObject())
            try {
                val resp = dispatchApi(method, pathWithQuery, bodyText, headers)
                sendApiResponse(requestId, resp)
            } catch (err: IllegalArgumentException) {
                sendApiError(requestId, 400, err.message ?: "Permintaan tidak valid.")
            } catch (err: SecurityException) {
                sendApiError(requestId, 403, err.message ?: "Akses ditolak.")
            } catch (err: Throwable) {
                sendApiError(requestId, 500, err.message ?: "Terjadi kesalahan internal Android.")
            }
        }
    }

    private suspend fun dispatchApi(
        method: String,
        pathWithQuery: String,
        bodyText: String,
        headers: JSONObject
    ): JSONObject {
        val rawPath = pathWithQuery.substringBefore('?')
        val query = parseQuery(pathWithQuery.substringAfter('?', ""))
        val bodyJson = {
            if (bodyText.isBlank()) JSONObject()
            else runCatching { JSONObject(bodyText) }.getOrDefault(JSONObject())
        }

        // ---- Settings ----
        if (rawPath == "/api/settings" && method == "GET") {
            return okJson(JSONObject().put("settings", getSettingsObject()))
        }
        if (rawPath == "/api/settings" && method == "PUT") {
            val updated = saveSettingsObject(bodyJson())
            return okJson(JSONObject().put("settings", updated))
        }

        // ---- Accounts ----
        if (rawPath == "/api/accounts" && method == "GET") {
            return okJson(buildAccountsSnapshot())
        }
        if (rawPath == "/api/accounts/offline" && method == "POST") {
            val username = bodyJson().optString("username", "").trim()
            val res = JSONObject(JavaCoreEngine.addOfflineAccount(username))
            if (!res.optBoolean("ok", false)) {
                return errJson(400, res.optString("error", "Gagal membuat akun offline."))
            }
            return okJson(
                JSONObject()
                    .put("account", res.optJSONObject("account") ?: res)
                    .put("snapshot", buildAccountsSnapshot()),
                status = 201
            )
        }
        if (rawPath.startsWith("/api/accounts/offline/") && method == "PATCH") {
            val uuid = decodeSeg(rawPath.removePrefix("/api/accounts/offline/"))
            val username = bodyJson().optString("username", "").trim()
            val res = JSONObject(JavaCoreEngine.editOfflineAccount(uuid, username))
            if (!res.optBoolean("ok", false)) {
                return errJson(400, res.optString("error", "Gagal mengubah nama akun."))
            }
            return okJson(JSONObject().put("snapshot", buildAccountsSnapshot()))
        }
        if (rawPath == "/api/accounts/switch" && method == "POST") {
            val uuid = bodyJson().optString("uuid", "").trim()
            val res = JSONObject(JavaCoreEngine.switchAccount(uuid))
            if (!res.optBoolean("ok", false)) {
                return errJson(400, res.optString("error", "Gagal mengganti akun."))
            }
            return okJson(JSONObject().put("snapshot", buildAccountsSnapshot()))
        }
        if (rawPath.startsWith("/api/accounts/microsoft/") && rawPath.endsWith("/logout") && method == "POST") {
            val uuid = decodeSeg(rawPath.removePrefix("/api/accounts/microsoft/").removeSuffix("/logout"))
            JavaCoreEngine.logoutMicrosoftAccount(uuid)
            return okJson(JSONObject().put("snapshot", buildAccountsSnapshot()))
        }
        if (rawPath.startsWith("/api/accounts/microsoft/") && rawPath.endsWith("/validate") && method == "POST") {
            val uuid = decodeSeg(rawPath.removePrefix("/api/accounts/microsoft/").removeSuffix("/validate"))
            val res = JSONObject(JavaCoreEngine.validateOrRefreshMicrosoftSession(uuid, ""))
            return okJson(res.put("snapshot", buildAccountsSnapshot()))
        }
        if (rawPath == "/api/accounts/microsoft/device-code" && method == "POST") {
            return errJson(
                503,
                "Login Microsoft resmi memerlukan NEXORA_MSA_CLIENT_ID terkonfigurasi. Gunakan akun Offline untuk bermain lokal."
            )
        }
        if (rawPath == "/api/accounts/microsoft/oauth/url" && method == "GET") {
            return okJson(JSONObject().put("configured", false).put("url", JSONObject.NULL))
        }
        if (rawPath == "/api/auth/status" && method == "GET") {
            return okJson(JSONObject().put("authenticated", false).put("microsoftConfigured", false))
        }
        if (rawPath == "/api/accounts/check-launch" && method == "POST") {
            val b = bodyJson()
            val res = JavaCoreEngine.checkLaunchPermission(
                b.optString("uuid", ""),
                b.optBoolean("requiresOfficialEntitlement", false)
            )
            return okRaw(200, res)
        }
        if (rawPath == "/api/accounts/check-server" && method == "POST") {
            val b = bodyJson()
            val res = JavaCoreEngine.checkServerAccess(
                b.optString("uuid", ""),
                b.optBoolean("serverOnlineMode", true)
            )
            return okRaw(200, res)
        }
        if (rawPath.startsWith("/api/accounts/") && method == "DELETE") {
            val uuid = decodeSeg(rawPath.removePrefix("/api/accounts/"))
            val ok = JavaCoreEngine.removeAccount(uuid)
            return if (ok) okJson(JSONObject().put("removed", true).put("snapshot", buildAccountsSnapshot()))
            else errJson(404, "Akun tidak ditemukan.")
        }
        if (rawPath == "/api/accounts/run-tests" && method == "POST") {
            return okJson(JSONObject().put("passed", 0).put("total", 0).put("results", JSONArray()).put("note", "Tes akun server hanya tersedia di workbench desktop."))
        }

        // ---- Instances ----
        if (rawPath == "/api/instances" && method == "GET") {
            return okJson(JSONObject().put("instances", listInstancesJson()))
        }
        if (rawPath == "/api/instances" && method == "POST") {
            val b = bodyJson()
            val inst = instanceManager.createInstance(
                name = b.optString("name", "Minecraft ${b.optString("versionId", "1.21.4")}"),
                versionId = b.optString("versionId", "1.21.4"),
                modLoader = b.optString("modLoader", "vanilla"),
                modLoaderVersion = b.optString("modLoaderVersion", "").ifBlank { null },
                runtimeId = b.optString("runtimeId", "auto"),
                rendererId = b.optString("rendererId", "auto"),
                maxMemoryMb = b.optInt("maxMemoryMb", getSettingsObject().optInt("defaultRamMb", 2048)),
                width = b.optInt("width", getSettingsObject().optInt("resolutionWidth", 1280)),
                height = b.optInt("height", getSettingsObject().optInt("resolutionHeight", 720)),
                extraJvmArgs = b.optString("extraJvmArgs", "")
            )
            return okJson(
                JSONObject().put("instance", instanceToJson(inst)).put("instances", listInstancesJson()),
                status = 201
            )
        }
        if (rawPath == "/api/instances/install-with-loader" && method == "POST") {
            val b = bodyJson()
            val versionId = b.optString("versionId", "").trim()
            val loader = b.optString("loader", "vanilla").trim().lowercase(Locale.US)
            val loaderVersion = b.optString("loaderVersion", "").trim().ifBlank { null }
            val installFabricApi = b.optBoolean("installFabricApi", false)
            if (versionId.isBlank()) return errJson(400, "Versi Minecraft wajib diisi.")
            val displayLoader = LoaderCatalogClient.displayNameFor(loader)
            val finalName = b.optString("instanceName", "").trim().ifBlank { "Minecraft $versionId - $displayLoader" }
            val javaReq = LoaderCatalogClient.inferJavaReqForMc(versionId, app.storageManager.minecraftDir)
            val runtimeId = when {
                javaReq.major <= 8 -> "internal-8"
                javaReq.major <= 17 -> "internal-17"
                javaReq.major <= 21 -> "internal-21"
                else -> "internal-25"
            }
            val inst = instanceManager.createInstance(
                name = finalName,
                versionId = versionId,
                modLoader = loader,
                modLoaderVersion = loaderVersion,
                runtimeId = runtimeId,
                rendererId = "auto"
            )
            var loaderStatus: JSONObject? = null
            if (loader != "vanilla" && loader != "optifine" && loaderVersion != null) {
                val payload = runCatching { LoaderCatalogClient.fetchOfficialLoaderVersions(loader, versionId) }.getOrNull()
                val entry = payload?.versions?.firstOrNull { it.version == loaderVersion }
                loaderStatus = if (entry != null) {
                    LoaderCatalogClient.installLoader(
                        loader = loader,
                        mcVersion = versionId,
                        loaderVersion = entry.version,
                        installerUrl = entry.installerUrl ?: entry.metadataUrl,
                        gameDir = inst.gameDir,
                        minecraftRoot = app.storageManager.minecraftDir
                    )
                } else {
                    JSONObject()
                        .put("ok", false)
                        .put("status", "not_found")
                        .put("loader", loader)
                        .put("error", "Versi $loader '$loaderVersion' tidak ditemukan pada katalog resmi.")
                }
            } else if (loader == "optifine") {
                loaderStatus = LoaderCatalogClient.installLoader(
                    loader = "optifine",
                    mcVersion = versionId,
                    loaderVersion = loaderVersion,
                    installerUrl = null,
                    gameDir = inst.gameDir,
                    minecraftRoot = app.storageManager.minecraftDir
                )
            }
            if (loader == "fabric" && installFabricApi) {
                val fapi = runCatching { LoaderCatalogClient.fetchFabricApiDependency(versionId) }.getOrNull()
                if (fapi != null && fapi.available) {
                    runCatching { LoaderCatalogClient.downloadFabricApiJar(fapi, inst.modsDir) }
                }
            }
            val resp = JSONObject()
                .put("instance", instanceToJson(inst))
                .put("instances", listInstancesJson())
                .put("vanillaDownloadStarted", false)
            if (loaderStatus != null) {
                resp.put("loaderStatus", loaderStatus)
            }
            return okJson(resp, status = 201)
        }
        if (rawPath.startsWith("/api/instances/") && rawPath.endsWith("/duplicate") && method == "POST") {
            val id = decodeSeg(rawPath.removePrefix("/api/instances/").removeSuffix("/duplicate"))
            val copy = instanceManager.duplicateInstance(id, bodyJson().optString("name", "").ifBlank { null })
                ?: return errJson(404, "Instance tidak ditemukan.")
            return okJson(JSONObject().put("instance", instanceToJson(copy)).put("instances", listInstancesJson()), status = 201)
        }
        if (rawPath.startsWith("/api/instances/") && rawPath.endsWith("/summary") && method == "GET") {
            val id = decodeSeg(rawPath.removePrefix("/api/instances/").removeSuffix("/summary"))
            val inst = instanceManager.getInstance(id) ?: return errJson(404, "Instance tidak ditemukan.")
            return okJson(
                JSONObject()
                    .put("id", inst.id)
                    .put("modsCount", inst.modsDir.listFiles()?.size ?: 0)
                    .put("resourcepacksCount", inst.resourcepacksDir.listFiles()?.size ?: 0)
                    .put("shaderpacksCount", inst.shaderpacksDir.listFiles()?.size ?: 0)
                    .put("savesCount", inst.savesDir.listFiles()?.size ?: 0)
                    .put("screenshotsCount", inst.screenshotsDir.listFiles()?.size ?: 0)
                    .put("gameDir", inst.gameDir.absolutePath)
            )
        }
        if (rawPath.startsWith("/api/instances/") && method == "PUT") {
            val id = decodeSeg(rawPath.removePrefix("/api/instances/"))
            val b = bodyJson()
            val updated = instanceManager.updateInstance(id) { cur ->
                cur.copy(
                    name = b.optString("name", cur.name).take(48),
                    versionId = b.optString("versionId", cur.versionId),
                    runtimeId = b.optString("runtimeId", cur.runtimeId),
                    rendererId = b.optString("rendererId", cur.rendererId),
                    maxMemoryMb = b.optInt("maxMemoryMb", cur.maxMemoryMb).coerceIn(512, 8192),
                    width = b.optInt("width", cur.width).coerceIn(640, 3840),
                    height = b.optInt("height", cur.height).coerceIn(360, 2160),
                    extraJvmArgs = b.optString("extraJvmArgs", cur.extraJvmArgs).take(300)
                )
            } ?: return errJson(404, "Instance tidak ditemukan.")
            return okJson(JSONObject().put("instance", instanceToJson(updated)).put("instances", listInstancesJson()))
        }
        if (rawPath.startsWith("/api/instances/") && method == "DELETE") {
            val id = decodeSeg(rawPath.removePrefix("/api/instances/"))
            return if (instanceManager.deleteInstance(id)) {
                okJson(JSONObject().put("removed", true).put("instances", listInstancesJson()))
            } else errJson(404, "Instance tidak ditemukan.")
        }

        // ---- Launch Engine (launches real isolated :game process via GameActivity!) ----
        if (rawPath == "/api/launch/preflight" && method == "POST") {
            val b = bodyJson()
            val raw = launchManager.buildPreflight(
                instanceId = b.optString("instanceId", ""),
                accountUuid = b.optString("accountUuid", "").ifBlank { null },
                rendererId = b.optString("rendererId", "").ifBlank { null },
                runtimeId = b.optString("runtimeId", "").ifBlank { null },
                requiresOfficialEntitlement = b.optBoolean("requiresOfficialEntitlement", false),
                allowExperimentalJava25 = b.optBoolean("allowExperimentalJava25", false)
            )
            return okRaw(200, raw)
        }
        if (rawPath == "/api/launch/start" && method == "POST") {
            val b = bodyJson()
            val instanceId = b.optString("instanceId", "")
            val inst = instanceManager.getInstance(instanceId)
                ?: return errJson(404, "Instance Minecraft tidak ditemukan.")
            val preflightRaw = launchManager.buildPreflight(
                instanceId = instanceId,
                accountUuid = b.optString("accountUuid", "").ifBlank { null },
                rendererId = b.optString("rendererId", "").ifBlank { null },
                runtimeId = b.optString("runtimeId", "").ifBlank { null },
                requiresOfficialEntitlement = b.optBoolean("requiresOfficialEntitlement", false),
                allowExperimentalJava25 = b.optBoolean("allowExperimentalJava25", false)
            )
            val preflightObj = runCatching { JSONObject(preflightRaw) }.getOrDefault(JSONObject())
            val data = preflightObj.optJSONObject("data") ?: preflightObj
            val ready = data.optBoolean("ready_to_launch", false)
            if (!ready) {
                val reasons = data.optJSONArray("blocking_reasons") ?: JSONArray()
                val firstReason = reasons.optString(0, "Preflight gagal. Periksa Java Runtime & file Minecraft.")
                return okJson(
                    JSONObject()
                        .put("ok", false)
                        .put("started", false)
                        .put("error", firstReason)
                        .put("reason", firstReason)
                        .put("preflight", data),
                    status = 409
                )
            }
            onLaunchGameActivity(
                inst.id,
                b.optString("accountUuid", "").ifBlank { null },
                b.optString("runtimeId", "").ifBlank { null },
                b.optString("rendererId", "").ifBlank { null },
                b.optBoolean("requiresOfficialEntitlement", false),
                b.optBoolean("allowExperimentalJava25", false)
            )
            return okJson(
                JSONObject()
                    .put("ok", true)
                    .put("started", true)
                    .put("process", JSONObject().put("state", "starting").put("instanceId", inst.id).put("instanceName", inst.name))
            )
        }
        if (rawPath == "/api/launch/stop" && method == "POST") {
            val force = bodyJson().optBoolean("force", false)
            val ok = if (force) NativeBridge.safeForceStopMinecraft() else NativeBridge.safeStopMinecraft()
            return okJson(JSONObject().put("ok", ok).put("process", JSONObject(NativeBridge.safeGetProcessStatus())))
        }
        if (rawPath == "/api/launch/status" && method == "GET") {
            return okJson(JSONObject().put("process", JSONObject(NativeBridge.safeGetProcessStatus())))
        }

        // ---- Renderers ----
        if (rawPath == "/api/renderers" && method == "GET") {
            val profileId = query["profile"] ?: "adreno-740"
            val mcVersion = query["mcVersion"] ?: "1.21.4"
            return okJson(buildRenderersSnapshot(profileId, mcVersion))
        }
        if (rawPath.startsWith("/api/renderers/") && rawPath.endsWith("/select") && method == "POST") {
            val rendererId = decodeSeg(rawPath.removePrefix("/api/renderers/").removeSuffix("/select"))
            val b = bodyJson()
            val profileId = b.optString("profile", "adreno-740")
            val mcVersion = b.optString("mcVersion", "1.21.4")
            val setAsDefault = b.optBoolean("setAsDefault", false)
            JavaCoreEngine.selectRenderer(rendererId, NativeBridge.safeProbeGraphicsCaps(), mcVersion, setAsDefault)
            if (setAsDefault) {
                saveSettingsObject(JSONObject().put("defaultRendererId", rendererId))
            }
            val snap = buildRenderersSnapshot(profileId, mcVersion)
            return okJson(JSONObject().put("snapshot", snap))
        }
        if (rawPath.startsWith("/api/renderers/verify/") && method == "GET") {
            val rendererId = decodeSeg(rawPath.removePrefix("/api/renderers/verify/"))
            val snap = buildRenderersSnapshot(query["profile"] ?: "adreno-740", query["mcVersion"] ?: "1.21.4")
            val evs = snap.optJSONArray("evaluations") ?: JSONArray()
            for (i in 0 until evs.length()) {
                val ev = evs.optJSONObject(i) ?: continue
                if (ev.optJSONObject("spec")?.optString("id") == rendererId) {
                    return okJson(JSONObject().put("evaluation", ev).put("profile", snap.optJSONObject("profile")))
                }
            }
            return errJson(404, "Renderer tidak ditemukan.")
        }

        // ---- Setup / Java Runtime Manager ----
        if (rawPath == "/api/setup/status" && method == "GET") {
            val mcVersion = query["mcVersion"] ?: "1.21.4"
            val snap = app.queueManager.snapshotFlow.value ?: app.queueManager.refreshSnapshot(mcVersion, false)
            return okJson(setupSnapshotToJson(snap))
        }
        if (rawPath == "/api/setup/check" && method == "POST") {
            val b = bodyJson()
            val mcVersion = b.optString("mcVersion", query["mcVersion"] ?: "1.21.4")
            val snap = app.queueManager.refreshSnapshot(mcVersion, b.optBoolean("force", true))
            return okJson(setupSnapshotToJson(snap))
        }
        if (rawPath == "/api/setup/install-all" && method == "POST") {
            val mcVersion = bodyJson().optString("mcVersion", "1.21.4")
            startSetupService(SetupDownloadService.ACTION_INSTALL_ALL, mcVersion, null)
            val snap = app.queueManager.snapshotFlow.value ?: app.queueManager.refreshSnapshot(mcVersion, false)
            return okJson(setupSnapshotToJson(snap))
        }
        if (rawPath == "/api/setup/cancel-all" && method == "POST") {
            startSetupService(SetupDownloadService.ACTION_CANCEL, null, null)
            app.queueManager.cancelQueue()
            val snap = app.queueManager.snapshotFlow.value ?: app.queueManager.refreshSnapshot("1.21.4", false)
            return okJson(setupSnapshotToJson(snap))
        }
        if (rawPath.startsWith("/api/setup/install/") && method == "POST") {
            val compId = decodeSeg(rawPath.removePrefix("/api/setup/install/"))
            val mcVersion = bodyJson().optString("mcVersion", "1.21.4")
            startSetupService(SetupDownloadService.ACTION_INSTALL_SINGLE, mcVersion, compId)
            val snap = app.queueManager.snapshotFlow.value ?: app.queueManager.refreshSnapshot(mcVersion, false)
            return okJson(setupSnapshotToJson(snap))
        }
        if (rawPath.startsWith("/api/setup/retry/") && method == "POST") {
            val compId = decodeSeg(rawPath.removePrefix("/api/setup/retry/"))
            val mcVersion = bodyJson().optString("mcVersion", "1.21.4")
            startSetupService(SetupDownloadService.ACTION_RETRY_COMPONENT, mcVersion, compId)
            val snap = app.queueManager.snapshotFlow.value ?: app.queueManager.refreshSnapshot(mcVersion, false)
            return okJson(setupSnapshotToJson(snap))
        }
        if (rawPath.startsWith("/api/setup/cancel/") && method == "POST") {
            val compId = decodeSeg(rawPath.removePrefix("/api/setup/cancel/"))
            app.queueManager.setupManager.cancelComponent(compId)
            val snap = app.queueManager.snapshotFlow.value ?: app.queueManager.refreshSnapshot("1.21.4", false)
            return okJson(setupSnapshotToJson(snap))
        }
        if (rawPath.startsWith("/api/setup/test/") && method == "POST") {
            val compId = decodeSeg(rawPath.removePrefix("/api/setup/test/"))
            val mcVersion = bodyJson().optString("mcVersion", query["mcVersion"] ?: "1.21.4")
            val testRes = runCatching {
                app.queueManager.setupManager.testRuntime(compId, mcVersion) { snap ->
                    broadcastSetupSnapshot(snap)
                }
            }.getOrElse { err ->
                JSONObject()
                    .put("ok", false)
                    .put("error", err.message ?: err.javaClass.simpleName)
            }
            val snap = app.queueManager.refreshSnapshot(mcVersion, false)
            return okJson(
                JSONObject()
                    .put("ok", testRes.optBoolean("ok", false))
                    .put("componentId", compId)
                    .put("test", testRes)
                    .put("note", testRes.optString("summary").ifBlank { testRes.optString("error") })
                    .put("snapshot", setupSnapshotToJson(snap))
            )
        }
        if (rawPath == "/api/setup/runtimes/matrix" && method == "GET") {
            val abi = JavaCoreEngine.targetAbi()
            val liveSnap = app.queueManager.snapshotFlow.value
            val liveById = liveSnap?.components?.associateBy { it.id }.orEmpty()
            val arr = JSONArray()
            for (spec in runtimeManager.listRuntimes(abi)) {
                val compId = "java${spec.majorVersion}"
                val live = liveById[compId]
                val statusStr = when {
                    live != null && live.status != RealSetupStatus.MISSING -> live.status.name.lowercase(Locale.US)
                    spec.status == RuntimeHealthStatus.READY && spec.isRunnable -> "installed"
                    spec.status == RuntimeHealthStatus.MISSING -> "missing"
                    else -> "failed"
                }
                val isReady = statusStr == "installed"
                val progressPct = when {
                    live != null && live.status != RealSetupStatus.MISSING -> live.progressPct
                    isReady -> 100
                    else -> 0
                }
                val dlSize = live?.totalBytes ?: 0L
                val dlBytes = live?.downloadedBytes ?: 0L
                val steps = JSONArray()
                    .put(JSONObject().put("key", "abi").put("label", "Target ABI").put("status", if (spec.abiValid) "pass" else "fail").put("detail", "${spec.targetAbi} (ELF${if (spec.elfClass == 2) 64 else if (spec.elfClass == 1) 32 else 0}, e_machine=${spec.elfMachine ?: 0})"))
                    .put(JSONObject().put("key", "libs").put("label", "Native Libraries").put("status", if (spec.missingNativeLibs.isEmpty() && spec.mismatchedNativeLibs.isEmpty() && spec.nativeLibsOk > 0) "pass" else if (spec.installed) "fail" else "pending").put("detail", "${spec.nativeLibsOk}/${spec.nativeLibsTotal} OK${if (spec.missingNativeLibs.isNotEmpty()) " · hilang: ${spec.missingNativeLibs.joinToString(",")}" else ""}"))
                    .put(JSONObject().put("key", "config").put("label", "runtime_config.json").put("status", if (spec.runtimeConfigValid) "pass" else if (spec.installed) "fail" else "pending").put("detail", if (spec.runtimeConfigValid) "Valid" else "Belum valid"))
                    .put(JSONObject().put("key", "jvm").put("label", "JVM Probe").put("status", if (spec.jvmVerified) "pass" else if (spec.installed) "fail" else "pending").put("detail", spec.testSummary ?: spec.errorReason ?: "Belum diuji"))
                arr.put(
                    JSONObject()
                        .put("id", compId)
                        .put("slotId", spec.id)
                        .put("majorVersion", spec.majorVersion)
                        .put("abi", spec.targetAbi)
                        .put("storageDir", spec.runtimeRootDir.absolutePath)
                        .put("status", statusStr)
                        .put("statusLabel", live?.status?.label ?: spec.status.label)
                        .put("version", spec.releaseVersion ?: live?.version ?: "Java ${spec.majorVersion}")
                        .put("releaseVersion", spec.releaseVersion ?: JSONObject.NULL)
                        .put("downloadSizeBytes", dlSize)
                        .put("downloadedBytes", dlBytes)
                        .put("progressPct", progressPct)
                        .put("speedBytesPerSec", live?.speedBytesPerSec ?: 0L)
                        .put("etaSeconds", live?.etaSeconds ?: JSONObject.NULL)
                        .put("attempt", live?.attempt ?: 0)
                        .put("maxAttempts", live?.maxAttempts ?: RealSetupManager.MAX_QUEUE_ATTEMPTS)
                        .put("retryCount", live?.attempt ?: 0)
                        .put("extractionPct", live?.extractionPct ?: if (isReady) 100 else 0)
                        .put("extractedFiles", live?.extractedFiles ?: 0)
                        .put("validationNote", live?.validationNote ?: JSONObject.NULL)
                        .put("checksumVerified", live?.checksumVerified ?: spec.runtimeConfigValid)
                        .put("elfValid", if (spec.installed) spec.abiValid else JSONObject.NULL)
                        .put("bionicValid", if (spec.installed) spec.jvmVerified else JSONObject.NULL)
                        .put("nativeLibsOk", spec.nativeLibsOk)
                        .put("nativeLibsTotal", spec.nativeLibsTotal)
                        .put("missingNativeLibs", JSONArray(spec.missingNativeLibs))
                        .put("testMode", "android-jvm")
                        .put("testPassed", if (spec.installed) spec.jvmVerified else JSONObject.NULL)
                        .put("validationSteps", steps)
                        .put("canDelete", spec.installed)
                        .put("error", live?.error ?: spec.errorReason ?: JSONObject.NULL)
                        .put("runtimeTestNote", spec.testSummary ?: live?.runtimeTestNote ?: JSONObject.NULL)
                        .put("updatedAt", JSONObject.NULL)
                )
            }
            return okJson(JSONObject().put("abi", abi).put("runtimes", arr))
        }
        if (rawPath == "/api/runtime-resolve" && method == "GET") {
            val mcVersion = query["mcVersion"] ?: query["version"] ?: "1.21.4"
            val req = LoaderCatalogClient.inferJavaReqForMc(mcVersion, app.storageManager.minecraftDir)
            val recId = when {
                req.major <= 8 -> "internal-8"
                req.major <= 17 -> "internal-17"
                req.major <= 21 -> "internal-21"
                else -> "internal-25"
            }
            val abi = JavaCoreEngine.targetAbi()
            val spec = runtimeManager.inspectRuntime(recId, abi)
            return okJson(
                JSONObject()
                    .put("minecraftVersion", mcVersion)
                    .put("recommendedRuntimeId", recId)
                    .put("requiredJavaMajor", req.major)
                    .put("reason", req.reason)
                    .put("deviceAbi", abi)
                    .put("abiSupported", true)
                    .put("supportedAbis", JSONArray(JavaCoreEngine.supportedAbis()))
                    .put("experimental", req.major == 25)
                    .put("javaHome", spec.javaHome.absolutePath)
                    .put("ldLibraryPath", spec.ldLibraryPath)
                    .put("heapMinMb", 512)
                    .put("heapMaxMb", getSettingsObject().optInt("defaultRamMb", 2048))
                    .put("heapCapMb", 4096)
                    .put("jvmArgs", JSONArray())
            )
        }

        // ---- Mojang Versions & Downloads ----
        if (rawPath == "/api/mojang-manifest" && method == "GET") {
            val force = query["refresh"] == "true" || query["force"] == "true"
            val typeFilter = (query["type"] ?: "all").lowercase(Locale.US)
            val searchQ = (query["query"] ?: query["q"] ?: "").trim().lowercase(Locale.US)
            val sortOrder = if ((query["sort"] ?: "newest").equals("oldest", ignoreCase = true)) "oldest" else "newest"
            val manifest = downloadEngine.fetchManifest(forceRefresh = force)
            val allVers = manifest.optJSONArray("versions") ?: JSONArray()
            val matchedList = mutableListOf<JSONObject>()
            var countRel = 0; var countSnap = 0; var countBeta = 0; var countAlpha = 0
            val installedIds = listInstalledVersionIds()
            for (i in 0 until allVers.length()) {
                val v = allVers.optJSONObject(i) ?: continue
                val id = v.optString("id", "")
                val t = v.optString("type", "")
                when (t) {
                    "release" -> countRel++
                    "snapshot" -> countSnap++
                    "old_beta" -> countBeta++
                    "old_alpha" -> countAlpha++
                }
                val matchType = typeFilter == "all" || typeFilter == t || (typeFilter == "installed" && installedIds.contains(id))
                val matchQuery = searchQ.isEmpty() || id.lowercase(Locale.US).contains(searchQ) || t.contains(searchQ)
                if (matchType && matchQuery) {
                    matchedList.add(v)
                }
            }
            val sortedList = if (sortOrder == "oldest") {
                matchedList.sortedBy { it.optString("releaseTime", "") }
            } else {
                matchedList.sortedByDescending { it.optString("releaseTime", "") }
            }
            val filtered = JSONArray().apply { sortedList.forEach { put(it) } }
            return okJson(
                JSONObject()
                    .put("source", "piston-meta.mojang.com")
                    .put("fetchedAt", nowIso())
                    .put("sort", sortOrder)
                    .put("latest", manifest.optJSONObject("latest") ?: JSONObject())
                    .put("counts", JSONObject()
                        .put("all", allVers.length())
                        .put("release", countRel)
                        .put("snapshot", countSnap)
                        .put("old_beta", countBeta)
                        .put("old_alpha", countAlpha)
                        .put("installed", installedIds.size))
                    .put("totalCount", filtered.length())
                    .put("versions", filtered)
                    .put("installedVersionIds", JSONArray(installedIds.toList()))
                    .put("installedVersions", listInstalledVersionsJson())
                    .put("activeVersionId", prefs.getString("activeVersionId", null) ?: JSONObject.NULL)
            )
        }
        if (rawPath == "/api/versions/installed" && method == "GET") {
            return okJson(
                JSONObject()
                    .put("versions", listInstalledVersionsJson())
                    .put("activeVersionId", prefs.getString("activeVersionId", null) ?: JSONObject.NULL)
            )
        }
        if (rawPath == "/api/versions/history" && method == "GET") {
            val history = JSONArray()
            val installedArr = listInstalledVersionsJson()
            for (i in 0 until installedArr.length()) {
                val rec = installedArr.optJSONObject(i) ?: continue
                history.put(
                    JSONObject()
                        .put("versionId", rec.optString("versionId"))
                        .put("type", rec.optString("type", "release"))
                        .put("integrityStatus", rec.optString("integrityStatus", "installed"))
                        .put("readyToLaunch", rec.optBoolean("readyToLaunch", false))
                        .put("lastVerifiedAt", rec.opt("lastVerifiedAt") ?: JSONObject.NULL)
                )
            }
            return okJson(JSONObject().put("history", history))
        }
        if (rawPath == "/api/versions/active" && method == "POST") {
            val verId = bodyJson().optString("versionId", "").trim()
            prefs.edit().putString("activeVersionId", verId).apply()
            return okJson(JSONObject().put("activeVersionId", verId))
        }
        if (rawPath == "/api/versions/jobs" && method == "GET") {
            return okJson(buildVersionJobsPayload())
        }
        if (rawPath == "/api/versions/download" && method == "POST") {
            val b = bodyJson()
            val versionId = b.optString("versionId", "").trim()
            val scopeStr = if (b.optString("assetScope", "full") == "core") "core" else "full"
            val forceReinstall = b.optBoolean("forceReinstall", false)
            val isRepair = b.optBoolean("isRepair", false)
            return startNativeVersionJob(versionId, scopeStr, isRepair, forceReinstall)
        }
        if (rawPath.startsWith("/api/versions/") && rawPath.endsWith("/repair") && method == "POST") {
            val verId = decodeSeg(rawPath.removePrefix("/api/versions/").removeSuffix("/repair"))
            val b = runCatching { bodyJson() }.getOrElse { JSONObject() }
            val forceReinstall = b.optBoolean("forceReinstall", false)
            return startNativeVersionJob(verId, "full", isRepair = true, forceReinstall = forceReinstall)
        }
        if (rawPath.startsWith("/api/versions/") && rawPath.endsWith("/reinstall") && method == "POST") {
            val verId = decodeSeg(rawPath.removePrefix("/api/versions/").removeSuffix("/reinstall"))
            return startNativeVersionJob(verId, "full", isRepair = false, forceReinstall = true)
        }
        if (rawPath.startsWith("/api/versions/jobs/") && rawPath.endsWith("/cancel") && method == "POST") {
            downloadEngine.cancelActiveDownload()
            val jobId = decodeSeg(rawPath.removePrefix("/api/versions/jobs/").removeSuffix("/cancel"))
            versionJobs[jobId]?.put("state", "cancelled")?.put("updatedAt", nowIso())
            broadcastVersionJobs()
            return okJson(JSONObject().put("ok", true))
        }
        if (rawPath.startsWith("/api/versions/jobs/") && rawPath.endsWith("/pause") && method == "POST") {
            downloadEngine.cancelActiveDownload()
            val jobId = decodeSeg(rawPath.removePrefix("/api/versions/jobs/").removeSuffix("/pause"))
            versionJobs[jobId]?.put("state", "paused")?.put("phase", "Dijeda (progress tersimpan)")?.put("updatedAt", nowIso())
            broadcastVersionJobs()
            return okJson(JSONObject().put("ok", true))
        }
        if (rawPath.startsWith("/api/versions/jobs/") && rawPath.endsWith("/resume") && method == "POST") {
            val jobId = decodeSeg(rawPath.removePrefix("/api/versions/jobs/").removeSuffix("/resume"))
            val existing = versionJobs[jobId] ?: return errJson(404, "Job unduhan tidak ditemukan.")
            return startNativeVersionJob(
                existing.optString("versionId"),
                existing.optString("assetScope", "full"),
                isRepair = existing.optBoolean("isRepair", false),
                forceReinstall = false
            )
        }
        if (rawPath.startsWith("/api/versions/") && rawPath.endsWith("/verify") && method == "POST") {
            val verId = decodeSeg(rawPath.removePrefix("/api/versions/").removeSuffix("/verify"))
            val res = downloadEngine.verifyVersion(verId, JavaCoreEngine.targetAbi())
            return okJson(res)
        }
        if (rawPath.startsWith("/api/versions/") && method == "DELETE") {
            val verId = decodeSeg(rawPath.removePrefix("/api/versions/"))
            val dir = MinecraftDownloadEngine.resolveInside(File(app.storageManager.minecraftDir, "versions"), verId)
            val removed = dir.exists() && dir.deleteRecursively()
            return okJson(JSONObject().put("removed", removed).put("versions", listInstalledVersionsJson()))
        }

        // ---- Modloaders (Fabric / Forge / NeoForge / Quilt / OptiFine / Vanilla) ----
        if (rawPath == "/api/loaders/availability" && method == "GET") {
            val mcVer = query["mcVersion"] ?: return errJson(400, "Parameter mcVersion wajib diisi.")
            val list = LoaderCatalogClient.fetchAllLoadersAvailability(mcVer)
            val javaReq = LoaderCatalogClient.inferJavaReqForMc(mcVer, app.storageManager.minecraftDir)
            val arr = JSONArray()
            for (item in list) {
                arr.put(
                    JSONObject()
                        .put("loader", item.loader)
                        .put("status", item.status)
                        .put("count", item.count)
                        .put("latestVersion", item.latestVersion ?: JSONObject.NULL)
                        .put("sourceUrl", item.sourceUrl)
                        .put("note", item.note ?: JSONObject.NULL)
                )
            }
            return okJson(
                JSONObject()
                    .put("mcVersion", mcVer)
                    .put("requiredJavaMajor", javaReq.major)
                    .put("javaReason", javaReq.reason)
                    .put("installed", listInstalledVersionIds().contains(mcVer))
                    .put("loaders", arr)
            )
        }
        if (rawPath == "/api/loaders/fabric-api" && method == "GET") {
            val mcVer = query["mcVersion"] ?: return errJson(400, "Parameter mcVersion wajib diisi.")
            val info = LoaderCatalogClient.fetchFabricApiDependency(mcVer)
            return okJson(
                JSONObject()
                    .put("available", info.available)
                    .put("versionId", info.versionId ?: JSONObject.NULL)
                    .put("versionNumber", info.versionNumber ?: JSONObject.NULL)
                    .put("fileName", info.fileName ?: JSONObject.NULL)
                    .put("downloadUrl", info.downloadUrl ?: JSONObject.NULL)
                    .put("sha1", info.sha1 ?: JSONObject.NULL)
                    .put("sizeBytes", info.sizeBytes)
                    .put("projectUrl", info.projectUrl)
            )
        }
        if (rawPath == "/api/mods/loaders" && method == "GET") {
            val loader = query["loader"] ?: "fabric"
            val mcVer = query["mcVersion"] ?: return errJson(400, "Parameter mcVersion wajib diisi.")
            val payload = LoaderCatalogClient.fetchOfficialLoaderVersions(loader, mcVer)
            val arr = JSONArray()
            for (v in payload.versions) {
                arr.put(
                    JSONObject()
                        .put("version", v.version)
                        .put("stable", v.stable)
                        .put("installerUrl", v.installerUrl ?: JSONObject.NULL)
                        .put("metadataUrl", v.metadataUrl)
                        .put("sourceHost", v.sourceHost)
                )
            }
            return okJson(
                JSONObject()
                    .put("loader", payload.loader)
                    .put("mcVersion", payload.mcVersion)
                    .put("source", payload.source)
                    .put("versions", arr)
                    .put("note", payload.note ?: JSONObject.NULL)
            )
        }
        if (rawPath.startsWith("/api/loaders/status/") && method == "GET") {
            val instId = decodeSeg(rawPath.removePrefix("/api/loaders/status/"))
            val inst = instanceManager.getInstance(instId) ?: return errJson(404, "Instance tidak ditemukan.")
            val status = LoaderCatalogClient.verifyLoaderStatus(
                gameDir = inst.gameDir,
                minecraftRoot = app.storageManager.minecraftDir,
                loader = inst.modLoader,
                loaderVersion = inst.modLoaderVersion
            )
            return okJson(status.put("instanceId", inst.id).put("versionId", inst.versionId))
        }
        if (rawPath.startsWith("/api/mods/instances/") && rawPath.endsWith("/loader") && method == "PUT") {
            val instId = decodeSeg(rawPath.removePrefix("/api/mods/instances/").removeSuffix("/loader"))
            val inst = instanceManager.getInstance(instId) ?: return errJson(404, "Instance tidak ditemukan.")
            val b = bodyJson()
            val loader = b.optString("loader", "vanilla").trim().lowercase(Locale.US)
            val loaderVer = b.optString("loaderVersion", "").trim().ifBlank { null }
            val updated = instanceManager.updateInstance(instId) { cur ->
                cur.copy(modLoader = loader, modLoaderVersion = if (loader == "vanilla") null else loaderVer)
            } ?: inst
            val result = if (loader != "vanilla" && loader != "optifine" && loaderVer != null) {
                val payload = runCatching { LoaderCatalogClient.fetchOfficialLoaderVersions(loader, updated.versionId) }.getOrNull()
                val entry = payload?.versions?.firstOrNull { it.version == loaderVer }
                if (entry != null) {
                    LoaderCatalogClient.installLoader(
                        loader = loader,
                        mcVersion = updated.versionId,
                        loaderVersion = entry.version,
                        installerUrl = entry.installerUrl ?: entry.metadataUrl,
                        gameDir = updated.gameDir,
                        minecraftRoot = app.storageManager.minecraftDir
                    )
                } else {
                    JSONObject().put("ok", false).put("status", "not_found").put("error", "Versi loader tidak ditemukan.")
                }
            } else {
                LoaderCatalogClient.installLoader(
                    loader = loader,
                    mcVersion = updated.versionId,
                    loaderVersion = loaderVer,
                    installerUrl = null,
                    gameDir = updated.gameDir,
                    minecraftRoot = app.storageManager.minecraftDir
                )
            }
            return okJson(JSONObject().put("instance", instanceToJson(updated)).put("loaderStatus", result))
        }

        // ---- Mods / Resource Packs / Shaders / Modrinth Search ----
        if (rawPath == "/api/content/providers" && method == "GET") {
            return okJson(
                JSONObject()
                    .put("modrinth", JSONObject().put("configured", true))
                    .put("curseforge", JSONObject().put("configured", false))
            )
        }
        if ((rawPath == "/api/mods/search" || rawPath == "/api/packs/search" || rawPath == "/api/shaders/search" || rawPath == "/api/modpacks/search") && method == "GET") {
            val projType = when {
                rawPath == "/api/shaders/search" -> "shader"
                rawPath.startsWith("/api/modpacks") -> "modpack"
                rawPath.startsWith("/api/packs") -> {
                    val requestedKind = (query["kind"] ?: query["type"] ?: "resourcepack").trim().lowercase(Locale.US)
                    if (requestedKind != "shader" && requestedKind != "resourcepack") {
                        return errJson(400, "Kategori '$requestedKind' tidak valid. Gunakan 'shader' atau 'resourcepack'.")
                    }
                    requestedKind
                }
                else -> "mod"
            }
            val requestedLoader = (query["loader"] ?: "").trim().lowercase(Locale.US)
            val result = if (projType == "shader") {
                ModrinthBrowseClient.searchShaders(
                    query = query["q"] ?: query["query"] ?: "",
                    gameVersion = query["mcVersion"] ?: query["version"] ?: "",
                    loader = requestedLoader,
                    category = query["category"] ?: "",
                    sortBy = query["sort"] ?: "downloads",
                    offset = query["offset"]?.toIntOrNull() ?: 0,
                    limit = query["limit"]?.toIntOrNull() ?: 12
                )
            } else {
                ModrinthBrowseClient.searchProjects(
                    projectType = projType,
                    query = query["q"] ?: query["query"] ?: "",
                    gameVersion = query["mcVersion"] ?: query["version"] ?: "",
                    loader = requestedLoader,
                    category = query["category"] ?: "",
                    sortBy = query["sort"] ?: "downloads",
                    offset = query["offset"]?.toIntOrNull() ?: 0,
                    limit = query["limit"]?.toIntOrNull() ?: 12
                )
            }
            val shaderLoaderTags = setOf("iris", "optifine", "oculus", "canvas", "vanilla")
            val hits = JSONArray()
            for (h in result.hits) {
                val catsLower = h.categories.map { it.lowercase(Locale.US) }
                val actualLoaders = if (projType == "shader") catsLower.filter { it in shaderLoaderTags } else listOf("vanilla")
                val cleanCats = catsLower.filter { it !in shaderLoaderTags }.take(6)
                hits.put(
                    JSONObject()
                        .put("projectId", h.projectId)
                        .put("slug", h.slug)
                        .put("kind", projType)
                        .put("name", h.title)
                        .put("title", h.title)
                        .put("developer", h.author)
                        .put("author", h.author)
                        .put("description", h.description)
                        .put("downloads", h.downloads)
                        .put("iconUrl", h.iconUrl)
                        .put("projectUrl", "https://modrinth.com/$projType/${h.slug}")
                        .put("categories", JSONArray(cleanCats))
                        .put("loaders", JSONArray(actualLoaders))
                        .put("gameVersions", JSONArray(h.versions))
                        .put("versions", JSONArray(h.versions))
                        .put("dateModified", h.dateModified)
                        .put("source", "modrinth")
                )
            }
            val resp = JSONObject()
                .put("configured", true)
                .put("source", "modrinth")
                .put("kind", projType)
                .put("items", hits)
                .put("hits", hits)
                .put("totalHits", result.totalHits)
                .put("offset", result.offset)
                .put("limit", result.limit)
            if (projType == "shader" && requestedLoader == "oculus") {
                resp.put("effectiveLoaderFilter", "iris")
                resp.put("loaderFilterNote", "Oculus memakai format shader yang sama dengan Iris; menampilkan shader kompatibel Iris/Oculus dari Modrinth.")
            }
            return okJson(resp)
        }
        if ((rawPath.startsWith("/api/content/modrinth/") || rawPath.startsWith("/api/shaders/modrinth/")) && method == "GET") {
            val isShaderOnly = rawPath.startsWith("/api/shaders/modrinth/")
            val rest = rawPath.removePrefix(if (isShaderOnly) "/api/shaders/modrinth/" else "/api/content/modrinth/")
            if (rest.endsWith("/versions")) {
                val pid = decodeSeg(rest.removeSuffix("/versions"))
                val mcVer = query["mcVersion"] ?: ""
                val loader = query["loader"] ?: ""
                val vers = if (isShaderOnly) {
                    ModrinthBrowseClient.getShaderVersions(pid, mcVer, loader)
                } else {
                    ModrinthBrowseClient.getProjectVersions(pid, mcVer, loader)
                }
                val arr = JSONArray()
                for (v in vers) {
                    arr.put(
                        JSONObject()
                            .put("versionId", v.id)
                            .put("name", v.name)
                            .put("versionNumber", v.versionNumber)
                            .put("versionType", v.versionType)
                            .put("gameVersions", JSONArray(v.gameVersions))
                            .put("loaders", JSONArray(v.loaders))
                            .put("fileName", v.fileName)
                            .put("downloadUrl", v.downloadUrl)
                            .put("sizeBytes", v.sizeBytes)
                            .put("sha1", v.sha1.ifBlank { JSONObject.NULL })
                            .put("sha512", v.sha512.ifBlank { JSONObject.NULL })
                            .put("datePublished", v.datePublished)
                            .put("changelog", v.changelog)
                    )
                }
                return okJson(JSONObject().put("versions", arr))
            } else {
                val pid = decodeSeg(rest)
                val d = ModrinthBrowseClient.getProjectDetail(pid, expectedType = if (isShaderOnly) "shader" else null)
                return okJson(
                    JSONObject().put(
                        "detail",
                        JSONObject()
                            .put("id", d.id)
                            .put("slug", d.slug)
                            .put("projectType", d.projectType)
                            .put("title", d.title)
                            .put("description", d.description)
                            .put("body", d.body)
                            .put("categories", JSONArray(d.categories))
                            .put("loaders", JSONArray(d.loaders))
                            .put("gameVersions", JSONArray(d.gameVersions))
                            .put("downloads", d.downloads)
                            .put("followers", d.followers)
                            .put("updated", d.updated)
                            .put("published", d.published)
                            .put("license", d.license.ifBlank { JSONObject.NULL })
                            .put("iconUrl", d.iconUrl.ifBlank { JSONObject.NULL })
                            .put("sourceUrl", d.sourceUrl.ifBlank { JSONObject.NULL })
                            .put("issuesUrl", d.issuesUrl.ifBlank { JSONObject.NULL })
                            .put("wikiUrl", d.wikiUrl.ifBlank { JSONObject.NULL })
                            .put("clientSide", d.clientSide.ifBlank { JSONObject.NULL })
                            .put("serverSide", d.serverSide.ifBlank { JSONObject.NULL })
                            .put("projectUrl", d.projectUrl)
                            .put("gallery", d.gallery)
                    )
                )
            }
        }
        if (rawPath.startsWith("/api/packs/modrinth/") && rawPath.endsWith("/versions") && method == "GET") {
            val pid = decodeSeg(rawPath.removePrefix("/api/packs/modrinth/").removeSuffix("/versions"))
            val vers = ModrinthBrowseClient.getProjectVersions(pid, query["mcVersion"] ?: "", query["loader"] ?: "")
            val arr = JSONArray()
            for (v in vers) {
                arr.put(
                    JSONObject()
                        .put("versionId", v.id)
                        .put("name", v.name)
                        .put("versionNumber", v.versionNumber)
                        .put("gameVersions", JSONArray(v.gameVersions))
                        .put("loaders", JSONArray(v.loaders))
                        .put("fileName", v.fileName)
                        .put("downloadUrl", v.downloadUrl)
                        .put("sizeBytes", v.sizeBytes)
                        .put("sha1", v.sha1.ifBlank { JSONObject.NULL })
                        .put("sha512", v.sha512.ifBlank { JSONObject.NULL })
                        .put("datePublished", v.datePublished)
                        .put("changelog", v.changelog)
                )
            }
            return okJson(JSONObject().put("versions", arr))
        }
        if (rawPath == "/api/shaders/sources" && method == "GET") {
            val sources = JSONArray()
                .put(JSONObject().put("id", "complementary").put("name", "Complementary Shaders").put("author", "EminGT").put("url", "https://www.complementary.dev/shaders/").put("host", "www.complementary.dev").put("note", "Tersedia juga di Modrinth resmi."))
                .put(JSONObject().put("id", "bsl").put("name", "BSL Shaders").put("author", "Capt Tatsu").put("url", "https://bitslablab.com/bslshaders/").put("host", "bitslablab.com").put("note", "Shader populer Iris/OptiFine."))
                .put(JSONObject().put("id", "iris").put("name", "Iris Shaders").put("author", "Iris Team").put("url", "https://www.irisshaders.dev/").put("host", "www.irisshaders.dev").put("note", "Loader shader modern open-source."))
                .put(JSONObject().put("id", "optifine").put("name", "OptiFine").put("author", "sp614x").put("url", "https://optifine.net/downloads").put("host", "optifine.net").put("note", "Tidak kompatibel dengan Iris/Sodium dalam satu instance."))
            return okJson(JSONObject().put("sources", sources))
        }
        if (rawPath == "/api/shaders/jobs" && method == "GET") {
            return okJson(JSONObject().put("jobs", JSONArray()))
        }
        if (rawPath.startsWith("/api/mods/instances/") && method == "GET") {
            val id = decodeSeg(rawPath.removePrefix("/api/mods/instances/"))
            val inst = instanceManager.getInstance(id) ?: return errJson(404, "Instance tidak ditemukan.")
            val mods = JSONObject(JavaContentManager.scanMods(inst.gameDir.absolutePath))
            return okJson(JSONObject().put("instance", instanceToJson(inst)).put("mods", mods.optJSONArray("mods") ?: JSONArray()))
        }
        if (rawPath.startsWith("/api/resourcepacks/instances/") && method == "GET") {
            val id = decodeSeg(rawPath.removePrefix("/api/resourcepacks/instances/"))
            val inst = instanceManager.getInstance(id) ?: return errJson(404, "Instance tidak ditemukan.")
            val packs = JSONObject(JavaContentManager.scanResourcePacks(inst.gameDir.absolutePath))
            return okJson(JSONObject().put("instance", instanceToJson(inst)).put("packs", packs.optJSONArray("resourcePacks") ?: packs.optJSONArray("packs") ?: JSONArray()).put("backups", JSONArray()))
        }
        if (rawPath.startsWith("/api/resourcepacks/instances/") && rawPath.endsWith("/install-url") && method == "POST") {
            val id = decodeSeg(rawPath.removePrefix("/api/resourcepacks/instances/").removeSuffix("/install-url"))
            val inst = instanceManager.getInstance(id) ?: return errJson(404, "Instance tidak ditemukan.")
            val b = bodyJson()
            val saved = ModrinthBrowseClient.downloadProjectFile(
                downloadUrl = b.optString("downloadUrl", ""),
                targetDir = inst.resourcepacksDir,
                rawFileName = b.optString("fileName", "resourcepack.zip"),
                expectedSha1 = b.optString("sha1", ""),
                expectedSha512 = b.optString("sha512", ""),
                expectedSizeBytes = b.optLong("sizeBytes", 0L)
            )
            return okJson(JSONObject().put("ok", true).put("installed", true).put("fileName", saved.name), status = 201)
        }
        if (rawPath.startsWith("/api/shaders/instances/") && method == "GET") {
            val id = decodeSeg(rawPath.removePrefix("/api/shaders/instances/"))
            val inst = instanceManager.getInstance(id) ?: return errJson(404, "Instance tidak ditemukan.")
            val scan = JSONObject(JavaContentManager.scanShaders(inst.gameDir.absolutePath))
            val loaderDet = JavaContentManager.detectShaderLoaders(inst.gameDir.absolutePath, inst.modLoader)
            val baseline = JSONObject()
                .put("status", if (loaderDet.optBoolean("canActivateShaders", false)) "limited" else "unsupported")
                .put("mcVersion", inst.versionId)
                .put("detectedLoader", loaderDet.optString("detectedLoader", "none"))
                .put("exactLoader", loaderDet.optString("exactLoader", "none"))
                .put("detectedLoaderLabel", loaderDet.optString("detectedLoaderLabel", "Belum ada shader loader"))
                .put("hasIris", loaderDet.optBoolean("hasIris", false))
                .put("hasOculus", loaderDet.optBoolean("hasOculus", false))
                .put("hasSodium", loaderDet.optBoolean("hasSodium", false))
                .put("hasEmbeddium", loaderDet.optBoolean("hasEmbeddium", false))
                .put("hasOptiFine", loaderDet.optBoolean("hasOptiFine", false))
                .put("canActivateShaders", loaderDet.optBoolean("canActivateShaders", false))
                .put("rendererId", query["renderer"] ?: inst.rendererId)
                .put("rendererLabel", query["renderer"] ?: inst.rendererId)
                .put("gpuProfileId", query["profile"] ?: "android")
                .put("gpuModel", "Android GPU")
                .put("glesVersion", "GLES 3.2")
                .put("vulkanSupported", true)
                .put("notes", JSONArray().apply {
                    if (!loaderDet.optBoolean("canActivateShaders", false)) {
                        put("Belum ada shader loader kompatibel (Iris/Oculus/OptiFine) pada instance ini.")
                    }
                })
                .put("disclaimer", "Kompatibilitas shader bergantung pada versi Minecraft, loader, renderer, dan driver GPU perangkat Android.")
            val shadersArr = scan.optJSONArray("shaders") ?: JSONArray()
            for (i in 0 until shadersArr.length()) {
                shadersArr.optJSONObject(i)?.put("compatibility", baseline)
            }
            return okJson(
                JSONObject()
                    .put("instance", instanceToJson(inst))
                    .put("shaders", shadersArr)
                    .put("config", scan.optJSONObject("config") ?: JSONObject())
                    .put("baselineCompatibility", baseline)
                    .put("officialSources", JSONArray())
                    .put("curseForgeConfigured", false)
            )
        }
        if (rawPath.startsWith("/api/shaders/instances/") && (rawPath.endsWith("/install-url") || rawPath.endsWith("/download")) && method == "POST") {
            val isJobEndpoint = rawPath.endsWith("/download")
            val id = decodeSeg(rawPath.removePrefix("/api/shaders/instances/").removeSuffix(if (isJobEndpoint) "/download" else "/install-url"))
            val inst = instanceManager.getInstance(id) ?: return errJson(404, "Instance tidak ditemukan.")
            val b = bodyJson()
            val rawName = b.optString("fileName", "shader.zip")
            if (!rawName.lowercase(Locale.US).endsWith(".zip")) {
                return errJson(400, "File shader harus berekstensi .zip.")
            }
            val saved = ModrinthBrowseClient.downloadProjectFile(
                downloadUrl = b.optString("downloadUrl", ""),
                targetDir = inst.shaderpacksDir,
                rawFileName = rawName,
                expectedSha1 = b.optString("sha1", ""),
                expectedSha512 = b.optString("sha512", ""),
                expectedSizeBytes = b.optLong("sizeBytes", 0L)
            )
            val validation = JavaContentManager.validateShaderZip(saved)
            if (!validation.optBoolean("valid", false)) {
                saved.delete()
                return errJson(400, validation.optString("reason", "Struktur arsip shader .zip tidak valid."))
            }
            if (isJobEndpoint) {
                val job = JSONObject()
                    .put("id", "sh_${System.currentTimeMillis()}")
                    .put("instanceId", inst.id)
                    .put("instanceName", inst.name)
                    .put("fileName", saved.name)
                    .put("title", b.optString("title", saved.name))
                    .put("progress", 100)
                    .put("bytesDone", saved.length())
                    .put("bytesTotal", saved.length())
                    .put("speedBytesPerSec", 0)
                    .put("status", "completed")
                    .put("supportsResume", true)
                    .put("checksumVerified", b.optString("sha512", "").isNotBlank() || b.optString("sha1", "").isNotBlank())
                    .put("savedPath", saved.absolutePath)
                return okJson(JSONObject().put("job", job), status = 201)
            }
            return okJson(JSONObject().put("ok", true).put("installed", true).put("fileName", saved.name), status = 201)
        }
        if (rawPath.startsWith("/api/shaders/instances/") && rawPath.endsWith("/import") && method == "POST") {
            val id = decodeSeg(rawPath.removePrefix("/api/shaders/instances/").removeSuffix("/import"))
            val inst = instanceManager.getInstance(id) ?: return errJson(404, "Instance tidak ditemukan.")
            val encoding = headers.optString("x-nexora-body-encoding", "")
            val fileName = sanitizeSimpleName(decodeSeg(headers.optString("x-file-name", query["name"] ?: "imported-shader.zip")))
            if (!fileName.endsWith(".zip", ignoreCase = true)) return errJson(400, "File shader harus berekstensi .zip.")
            val bytes = if (encoding == "base64") Base64.decode(bodyText, Base64.DEFAULT) else bodyText.toByteArray(Charsets.UTF_8)
            val tmpFile = File(app.storageManager.cacheDir, "tmp_shader_${System.currentTimeMillis()}.zip")
            return try {
                tmpFile.writeBytes(bytes)
                val res = JavaContentManager.importShaderZip(tmpFile.absolutePath, inst.shaderpacksDir, fileName)
                okRaw(201, res)
            } catch (e: Throwable) {
                errJson(400, e.message ?: "File .zip bukan shader pack Minecraft Java yang valid.")
            } finally {
                tmpFile.delete()
            }
        }
        if (rawPath.startsWith("/api/shaders/instances/") && rawPath.endsWith("/activate") && method == "POST") {
            val id = decodeSeg(rawPath.removePrefix("/api/shaders/instances/").removeSuffix("/activate"))
            val inst = instanceManager.getInstance(id) ?: return errJson(404, "Instance tidak ditemukan.")
            val b = bodyJson()
            val fileName = b.optString("fileName", "")
            val enabled = b.optBoolean("enabled", false)
            JavaContentManager.applyShaderConfig(
                inst.gameDir.absolutePath,
                fileName,
                enabled,
                b.optJSONObject("irisOverrides")?.toString() ?: "{}",
                b.optJSONObject("optifineOverrides")?.toString() ?: "{}"
            )
            val scan = JSONObject(JavaContentManager.scanShaders(inst.gameDir.absolutePath))
            return okJson(scan)
        }
        if (rawPath.startsWith("/api/shaders/instances/") && rawPath.endsWith("/install-loader") && method == "POST") {
            val id = decodeSeg(rawPath.removePrefix("/api/shaders/instances/").removeSuffix("/install-loader"))
            val inst = instanceManager.getInstance(id) ?: return errJson(404, "Instance tidak ditemukan.")
            val b = bodyJson()
            val reqLoader = if (b.optString("loader", "iris").equals("oculus", true)) "oculus" else "iris"
            val det = JavaContentManager.detectShaderLoaders(inst.gameDir.absolutePath, inst.modLoader)
            if (det.optBoolean("hasOptiFine", false)) {
                return errJson(400, "Instance menggunakan OptiFine; tidak dapat memasang $reqLoader bersamaan.")
            }
            val projectId = if (reqLoader == "iris") "YL57xq9U" else "GchcoXML"
            val vers = ModrinthBrowseClient.getProjectVersions(projectId, inst.versionId, inst.modLoader)
            val first = vers.firstOrNull() ?: return errJson(400, "Tidak ditemukan rilis $reqLoader untuk ${inst.modLoader} MC ${inst.versionId}.")
            val saved = ModrinthBrowseClient.downloadProjectFile(
                downloadUrl = first.downloadUrl,
                targetDir = inst.modsDir,
                rawFileName = first.fileName,
                expectedSha1 = first.sha1,
                expectedSha512 = first.sha512,
                expectedSizeBytes = first.sizeBytes
            )
            return okJson(
                JSONObject()
                    .put("ok", true)
                    .put("installed", JSONObject().put("fileName", saved.name).put("loader", reqLoader).put("versionNumber", first.versionNumber)),
                status = 201
            )
        }
        if (rawPath.startsWith("/api/shaders/instances/") && method == "DELETE") {
            val rest = rawPath.removePrefix("/api/shaders/instances/")
            val parts = rest.split("/", limit = 2)
            if (parts.size == 2) {
                val inst = instanceManager.getInstance(decodeSeg(parts[0])) ?: return errJson(404, "Instance tidak ditemukan.")
                val ok = JavaContentManager.removeFromDir(inst.shaderpacksDir, decodeSeg(parts[1]))
                return okJson(JSONObject().put("removed", ok))
            }
        }
        if (rawPath.startsWith("/api/mods/instances/") && rawPath.endsWith("/toggle") && method == "PATCH") {
            val id = decodeSeg(rawPath.removePrefix("/api/mods/instances/").removeSuffix("/toggle"))
            val inst = instanceManager.getInstance(id) ?: return errJson(404, "Instance tidak ditemukan.")
            val b = bodyJson()
            val res = JavaContentManager.setModEnabled(inst.gameDir.absolutePath, b.optString("fileName", ""), b.optBoolean("enabled", true))
            return okRaw(200, res)
        }
        if (rawPath.startsWith("/api/mods/instances/") && rawPath.endsWith("/install-url") && method == "POST") {
            val id = decodeSeg(rawPath.removePrefix("/api/mods/instances/").removeSuffix("/install-url"))
            val inst = instanceManager.getInstance(id) ?: return errJson(404, "Instance tidak ditemukan.")
            val b = bodyJson()
            val saved = ModrinthBrowseClient.downloadProjectFile(
                downloadUrl = b.optString("downloadUrl", ""),
                targetDir = inst.modsDir,
                rawFileName = b.optString("fileName", "mod.jar"),
                expectedSha1 = b.optString("sha1", ""),
                expectedSha512 = b.optString("sha512", ""),
                expectedSizeBytes = b.optLong("sizeBytes", 0L)
            )
            return okJson(JSONObject().put("ok", true).put("fileName", saved.name))
        }
        if (rawPath.startsWith("/api/mods/instances/") && rawPath.endsWith("/import") && method == "POST") {
            val id = decodeSeg(rawPath.removePrefix("/api/mods/instances/").removeSuffix("/import"))
            val inst = instanceManager.getInstance(id) ?: return errJson(404, "Instance tidak ditemukan.")
            val encoding = headers.optString("x-nexora-body-encoding", "")
            val fileName = sanitizeSimpleName(headers.optString("x-file-name", query["name"] ?: "imported.jar"))
            if (!fileName.endsWith(".jar", ignoreCase = true)) return errJson(400, "File mod harus berekstensi .jar.")
            val bytes = if (encoding == "base64") Base64.decode(bodyText, Base64.DEFAULT) else bodyText.toByteArray(Charsets.UTF_8)
            inst.modsDir.mkdirs()
            val out = File(inst.modsDir, fileName)
            out.writeBytes(bytes)
            return okJson(JSONObject().put("ok", true).put("fileName", out.name), status = 201)
        }
        if (rawPath == "/api/modpacks/instances" && method == "GET") {
            return okJson(JSONObject().put("instances", listInstancesJson()))
        }

        // ---- Unified Controls v2 (single store via ControlLayoutManager) ----
        if ((rawPath == "/api/controls/layouts" || rawPath == "/api/controls/presets") && method == "GET") {
            val store = ControlLayoutManager.loadAll(app.storageManager.controlLayoutsDir)
            val arr = JSONArray()
            var activeId = "layout_0"
            store.layouts.forEachIndexed { idx, layout ->
                val lid = layout.id.ifBlank { "layout_$idx" }
                if (idx == store.safeActiveIndex) activeId = lid
                arr.put(
                    layout.toJson()
                        .put("id", lid)
                        .put("name", layout.n)
                        .put("active", idx == store.safeActiveIndex)
                )
            }
            return okJson(
                JSONObject()
                    .put("layouts", arr)
                    .put("presets", arr)
                    .put("activeLayoutId", activeId)
            )
        }
        if ((rawPath == "/api/controls/layouts" ||
                rawPath == "/api/controls/layouts/import" ||
                rawPath == "/api/controls/presets" ||
                rawPath == "/api/controls/presets/import") && method == "POST"
        ) {
            val payload = runCatching {
                val parsed = JSONObject(bodyText)
                if (parsed.has("layout") && parsed.optJSONObject("layout") != null) {
                    parsed.getJSONObject("layout").toString()
                } else {
                    bodyText
                }
            }.getOrDefault(bodyText)
            val imported = ControlLayoutManager.importLayoutJson(app.storageManager.controlLayoutsDir, payload)
            if (imported.isFailure) return errJson(400, imported.exceptionOrNull()?.message ?: "Layout kontrol tidak valid.")
            val store = imported.getOrThrow()
            val arr = JSONArray()
            var activeId = "layout_0"
            store.layouts.forEachIndexed { idx, layout ->
                val lid = layout.id.ifBlank { "layout_$idx" }
                if (idx == store.safeActiveIndex) activeId = lid
                arr.put(layout.toJson().put("id", lid).put("name", layout.n))
            }
            return okJson(
                JSONObject()
                    .put("layouts", arr)
                    .put("presets", arr)
                    .put("activeLayoutId", activeId),
                status = 201
            )
        }
        if (rawPath == "/api/controls/layouts/active" && method == "PUT") {
            val requestedId = runCatching { JSONObject(bodyText).optString("id", "") }.getOrDefault("")
            val store = ControlLayoutManager.loadAll(app.storageManager.controlLayoutsDir)
            val foundIdx = store.layouts.indexOfFirst { (it.id.ifBlank { "" }) == requestedId }
                .takeIf { it >= 0 }
                ?: requestedId.removePrefix("layout_").toIntOrNull()?.takeIf { it in store.layouts.indices }
            if (foundIdx == null) return errJson(404, "Layout tidak ditemukan.")
            val next = ControlLayoutManager.setActiveIndex(app.storageManager.controlLayoutsDir, foundIdx)
            val arr = JSONArray()
            next.layouts.forEachIndexed { idx, layout ->
                arr.put(layout.toJson().put("id", layout.id.ifBlank { "layout_$idx" }).put("name", layout.n))
            }
            return okJson(
                JSONObject()
                    .put("activeLayoutId", next.activeLayout.id.ifBlank { "layout_${next.safeActiveIndex}" })
                    .put("layouts", arr)
                    .put("presets", arr)
            )
        }
        if (rawPath.startsWith("/api/controls/layouts/") && method == "DELETE") {
            val targetId = decodeSeg(rawPath.removePrefix("/api/controls/layouts/"))
            val store = ControlLayoutManager.loadAll(app.storageManager.controlLayoutsDir)
            val foundIdx = store.layouts.indexOfFirst { (it.id.ifBlank { "" }) == targetId }
                .takeIf { it >= 0 }
                ?: targetId.removePrefix("layout_").toIntOrNull()?.takeIf { it in store.layouts.indices }
                ?: return errJson(404, "Layout tidak ditemukan.")
            val next = ControlLayoutManager.deleteLayout(app.storageManager.controlLayoutsDir, foundIdx)
            val arr = JSONArray()
            next.layouts.forEachIndexed { idx, layout ->
                arr.put(layout.toJson().put("id", layout.id.ifBlank { "layout_$idx" }).put("name", layout.n))
            }
            return okJson(
                JSONObject()
                    .put("removed", true)
                    .put("layouts", arr)
                    .put("presets", arr)
                    .put("activeLayoutId", next.activeLayout.id.ifBlank { "layout_${next.safeActiveIndex}" })
            )
        }

        // ---- Downloads Queue ----
        if (rawPath == "/api/downloads" && method == "GET") {
            val q = runCatching { JSONObject(JavaCoreEngine.getDownloadQueue()) }.getOrDefault(JSONObject())
            return okJson(JSONObject().put("downloads", q.optJSONArray("tasks") ?: q.optJSONArray("downloads") ?: JSONArray()))
        }
        if (rawPath == "/api/downloads/completed" && method == "DELETE") {
            val removed = JavaCoreEngine.clearFinishedDownloads()
            return okJson(JSONObject().put("removed", removed).put("downloads", JSONArray()))
        }
        if (rawPath.startsWith("/api/downloads/") && method == "DELETE") {
            val id = decodeSeg(rawPath.removePrefix("/api/downloads/"))
            val ok = JavaCoreEngine.removeDownload(id)
            return okJson(JSONObject().put("removed", ok))
        }

        // ---- Logs & Storage ----
        if (rawPath == "/api/logs" && method == "GET") {
            val rawLogs = runCatching { JSONObject(JavaCoreEngine.getRecentLogs(MAX_LOG_ENTRIES)) }.getOrDefault(JSONObject())
            val lines = rawLogs.optJSONArray("lines") ?: JSONArray()
            val logs = JSONArray()
            for (i in 0 until lines.length()) {
                val msg = lines.optString(i, "")
                logs.put(
                    JSONObject()
                        .put("id", "log_$i")
                        .put("timestamp", nowIso())
                        .put("level", if (msg.contains("error", true) || msg.contains("fail", true)) "error" else "info")
                        .put("source", "android-engine")
                        .put("message", msg)
                )
            }
            return okJson(
                JSONObject()
                    .put("logs", logs)
                    .put("crashes", JSONArray())
                    .put("process", JSONObject(NativeBridge.safeGetProcessStatus()))
            )
        }
        if (rawPath == "/api/logs" && method == "DELETE") {
            JavaCoreEngine.clearLogs()
            return okJson(JSONObject().put("cleared", true).put("logs", JSONArray()))
        }
        if (rawPath == "/api/storage-info" && method == "GET") {
            val stat = runCatching { StatFs(app.storageManager.baseDir.absolutePath) }.getOrNull()
            val freeBytes = stat?.availableBytes ?: 0L
            val totalBytes = stat?.totalBytes ?: 0L
            val dirs = listOf(
                Triple("minecraft", "Core .minecraft", app.storageManager.minecraftDir),
                Triple("runtime", "Java Runtimes", app.storageManager.runtimeRootDir),
                Triple("instances", "Instances", File(app.storageManager.internalDataDir, "instances")),
                Triple("controls", "Control Layouts", app.storageManager.controlLayoutsDir),
                Triple("logs", "Logs", app.storageManager.logsDir)
            )
            val buckets = JSONArray()
            var totalUsed = 0L
            for ((id, label, dir) in dirs) {
                val sz = directorySize(dir)
                totalUsed += sz
                buckets.put(
                    JSONObject()
                        .put("id", id)
                        .put("label", label)
                        .put("pathLabel", dir.name)
                        .put("bytes", sz)
                )
            }
            return okJson(
                JSONObject()
                    .put("totalUsedBytes", totalUsed)
                    .put("freeDiskBytes", freeBytes)
                    .put("totalDiskBytes", totalBytes)
                    .put("buckets", buckets)
            )
        }
        if (rawPath == "/api/storage-clear-cache" && method == "POST") {
            val cache = app.storageManager.cacheDir
            val freed = directorySize(cache)
            runCatching { cache.listFiles()?.forEach { it.deleteRecursively() } }
            return okJson(JSONObject().put("ok", true).put("freedBytes", freed))
        }

        // ---- File Manager (strictly sandboxed inside .minecraft or instance dir) ----
        if (rawPath == "/api/mc-files/list" && method == "GET") {
            val baseDir = resolveFileBase(query["scope"], query["instanceId"])
            val rel = (query["path"] ?: "").trim('/')
            val target = resolveSafeFile(baseDir, rel)
            val entries = JSONArray()
            val children = target.listFiles()?.sortedWith(compareBy({ !it.isDirectory }, { it.name.lowercase(Locale.US) })).orEmpty()
            for (f in children) {
                entries.put(
                    JSONObject()
                        .put("name", f.name)
                        .put("path", if (rel.isEmpty()) f.name else "$rel/${f.name}")
                        .put("isDirectory", f.isDirectory)
                        .put("sizeBytes", if (f.isFile) f.length() else 0L)
                        .put("modifiedAt", SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss'Z'", Locale.US).format(Date(f.lastModified())))
                )
            }
            return okJson(JSONObject().put("path", rel).put("entries", entries))
        }
        if (rawPath == "/api/mc-files/read" && method == "GET") {
            val baseDir = resolveFileBase(query["scope"], query["instanceId"])
            val rel = (query["path"] ?: "").trim('/')
            val target = resolveSafeFile(baseDir, rel)
            if (!target.isFile) return errJson(404, "File tidak ditemukan.")
            if (target.length() > 2 * 1024 * 1024) return errJson(413, "File terlalu besar untuk dibuka di editor teks.")
            return okJson(JSONObject().put("path", rel).put("content", target.readText(Charsets.UTF_8)))
        }
        if (rawPath == "/api/mc-files/save" && (method == "PUT" || method == "POST")) {
            val b = bodyJson()
            val baseDir = resolveFileBase(b.optString("scope", query["scope"]), b.optString("instanceId", query["instanceId"]))
            val rel = b.optString("path", query["path"] ?: "").trim('/')
            val target = resolveSafeFile(baseDir, rel)
            target.parentFile?.mkdirs()
            target.writeText(b.optString("content", ""), Charsets.UTF_8)
            return okJson(JSONObject().put("ok", true).put("path", rel))
        }
        if (rawPath == "/api/mc-files/mkdir" && method == "POST") {
            val b = bodyJson()
            val baseDir = resolveFileBase(b.optString("scope", query["scope"]), b.optString("instanceId", query["instanceId"]))
            val target = resolveSafeFile(baseDir, b.optString("path", "").trim('/'))
            target.mkdirs()
            return okJson(JSONObject().put("ok", true))
        }
        if (rawPath == "/api/mc-files/item" && method == "DELETE") {
            val baseDir = resolveFileBase(query["scope"], query["instanceId"])
            val target = resolveSafeFile(baseDir, (query["path"] ?: "").trim('/'))
            if (target.canonicalFile == baseDir.canonicalFile) return errJson(400, "Tidak dapat menghapus root.")
            val ok = target.deleteRecursively()
            return okJson(JSONObject().put("removed", ok))
        }

        // ---- Environment / Verify ----
        if (rawPath == "/api/env-check" && method == "GET") {
            return okJson(
                JSONObject()
                    .put("platform", "android")
                    .put("arch", JavaCoreEngine.targetAbi())
                    .put("androidHome", JSONObject.NULL)
                    .put("androidNdkHome", JSONObject.NULL)
                    .put("canCompileDebugApkHere", false)
                    .put("tools", JSONArray())
            )
        }
        if (rawPath == "/api/files" && method == "GET") {
            return okJson(
                JSONObject()
                    .put("projectName", "Nexora Launcher")
                    .put("packageName", context.packageName)
                    .put("stage", "Android APK Runtime")
                    .put("targetAbis", JSONArray(listOf("armeabi-v7a", "arm64-v8a")))
                    .put("files", JSONArray())
            )
        }

        return errJson(404, "Endpoint native Android belum didukung: $method $rawPath")
    }

    // ---- Helpers ----

    private fun startSetupService(action: String, mcVersion: String?, componentId: String?) {
        val intent = Intent(context, SetupDownloadService::class.java).apply {
            this.action = action
            if (!mcVersion.isNullOrBlank()) putExtra(SetupDownloadService.EXTRA_MC_VERSION, mcVersion)
            if (!componentId.isNullOrBlank()) putExtra(SetupDownloadService.EXTRA_COMPONENT_ID, componentId)
        }
        if (action == SetupDownloadService.ACTION_CANCEL) {
            context.startService(intent)
        } else {
            ContextCompat.startForegroundService(context, intent)
        }
    }

    private fun getSettingsObject(): JSONObject {
        val raw = prefs.getString("settings_json", null)
        if (!raw.isNullOrBlank()) {
            runCatching { return JSONObject(raw) }
        }
        return JSONObject()
            .put("defaultRamMb", 2048)
            .put("resolutionWidth", 1280)
            .put("resolutionHeight", 720)
            .put("fullscreenOnLaunch", true)
            .put("defaultRuntimeId", "internal-21")
            .put("defaultRendererId", "mobileglues")
            .put("gpuProfileId", "adreno-740")
            .put("deviceAbi", JavaCoreEngine.targetAbi())
            .put("extraJvmArgs", "-XX:+UseG1GC -XX:+UnlockExperimentalVMOptions")
            .put("keepProcessAliveOnReturn", true)
            .put("hideLauncherDuringGame", true)
            .put("showTouchOverlayDefault", true)
            .put("overlayOpacityDefault", 0.72)
            .put("showWelcomeOnStartup", false)
            .put("downloadConcurrency", 4)
            .put("glowIntensity", "subtle")
            .put("allowExperimentalJava25", false)
            .put("language", "id")
            .put("updatedAt", nowIso())
    }

    private fun saveSettingsObject(patch: JSONObject): JSONObject {
        val current = getSettingsObject()
        val keys = patch.keys()
        while (keys.hasNext()) {
            val k = keys.next()
            current.put(k, patch.get(k))
        }
        current.put("deviceAbi", JavaCoreEngine.targetAbi())
        current.put("updatedAt", nowIso())
        prefs.edit().putString("settings_json", current.toString()).apply()
        runCatching { JavaCoreEngine.updateConfig(current.toString()) }
        return current
    }

    private fun buildAccountsSnapshot(): JSONObject {
        val offline = runCatching { JSONArray(JavaCoreEngine.listOfflineAccounts()) }.getOrDefault(JSONArray())
        val microsoft = runCatching { JSONArray(JavaCoreEngine.listMicrosoftAccounts()) }.getOrDefault(JSONArray())
        val all = runCatching { JSONArray(JavaCoreEngine.listAllAccounts()) }.getOrDefault(JSONArray())
        val activeObj = runCatching { JSONObject(JavaCoreEngine.getActiveAccount()) }.getOrNull()
        val activeAccount = if (activeObj != null && activeObj.has("uuid")) activeObj else null
        return JSONObject()
            .put("accounts", all)
            .put("offlineAccounts", offline)
            .put("microsoftAccounts", microsoft)
            .put("activeAccount", activeAccount ?: JSONObject.NULL)
            .put("activeUuid", activeAccount?.optString("uuid") ?: JSONObject.NULL)
            .put("microsoftOAuthConfigured", false)
            .put("storage", JSONObject().put("engine", "android-keystore"))
    }

    private fun listInstancesJson(): JSONArray {
        val arr = JSONArray()
        for (inst in instanceManager.listInstances()) {
            arr.put(instanceToJson(inst))
        }
        return arr
    }

    private fun instanceToJson(inst: JavaInstance): JSONObject = JSONObject()
        .put("id", inst.id)
        .put("name", inst.name)
        .put("versionId", inst.versionId)
        .put("modLoader", inst.modLoader)
        .put("modLoaderVersion", inst.modLoaderVersion ?: JSONObject.NULL)
        .put("runtimeId", inst.runtimeId)
        .put("rendererId", inst.rendererId)
        .put("maxMemoryMb", inst.maxMemoryMb)
        .put("width", inst.width)
        .put("height", inst.height)
        .put("extraJvmArgs", inst.extraJvmArgs)
        .put("gameDir", inst.gameDir.absolutePath)

    private fun buildRenderersSnapshot(profileId: String, mcVersion: String): JSONObject {
        val abi = JavaCoreEngine.targetAbi()
        val activeRenderer = getSettingsObject().optString("defaultRendererId", "mobileglues")
        val catalog = runCatching { JSONObject(JavaCoreEngine.listRendererCatalog()).optJSONArray("renderers") }.getOrNull() ?: JSONArray()
        val byId = mutableMapOf<String, JSONObject>()
        for (i in 0 until catalog.length()) {
            val item = catalog.optJSONObject(i) ?: continue
            byId[item.optString("id")] = item
        }
        val evaluations = JSONArray()
        for ((id, name, abis) in rendererSpecs) {
            val row = byId[id]
            val abiOk = abis.contains(abi)
            val installed = row?.optBoolean("installed", false) ?: false
            evaluations.put(
                JSONObject()
                    .put("spec", JSONObject()
                        .put("id", id)
                        .put("name", name)
                        .put("supportedAbis", JSONArray(abis))
                        .put("description", "Backend grafis Android ($name)")
                        .put("backendType", "opengl-es"))
                    .put("installed", installed)
                    .put("selected", id == activeRenderer)
                    .put("compatible", abiOk)
                    .put("status", if (!abiOk) "incompatible" else if (installed) "ready" else "missing")
                    .put("reason", if (!abiOk) "Tidak mendukung ABI $abi" else if (installed) "Siap digunakan" else "Library native belum terpasang")
            )
        }
        return JSONObject()
            .put("activeRendererId", activeRenderer)
            .put("selectedRendererId", activeRenderer)
            .put("profile", JSONObject().put("id", profileId).put("abi", abi).put("mcVersion", mcVersion))
            .put("evaluations", evaluations)
    }

    private fun listInstalledVersionIds(): Set<String> {
        val dir = File(app.storageManager.minecraftDir, "versions")
        if (!dir.exists()) return emptySet()
        return dir.listFiles { f ->
            f.isDirectory && File(f, "${f.name}.json").exists() && File(f, "${f.name}.jar").exists()
        }.orEmpty().map { it.name }.toSet()
    }

    private fun startNativeVersionJob(
        versionId: String,
        scopeStr: String,
        isRepair: Boolean,
        forceReinstall: Boolean
    ): JSONObject {
        val abi = JavaCoreEngine.targetAbi()
        if (versionId.isBlank()) return errJson(400, "versionId wajib diisi.")
        if (versionJobRunning.get()) return errJson(409, "Unduhan versi lain sedang berjalan.")
        val jobId = "job_${UUID.randomUUID().toString().replace("-", "").take(10)}"
        val job = JSONObject()
            .put("id", jobId)
            .put("versionId", versionId)
            .put("type", "release")
            .put("abi", abi)
            .put("assetScope", scopeStr)
            .put("state", "downloading")
            .put("phase", if (forceReinstall) "Memulai instalasi ulang" else if (isRepair) "Memperbaiki file rusak" else "Menyiapkan metadata Mojang")
            .put("currentFile", "")
            .put("progress", 0)
            .put("bytesDone", 0)
            .put("bytesTotal", 0)
            .put("filesDone", 0)
            .put("filesTotal", 0)
            .put("startedAt", nowIso())
            .put("updatedAt", nowIso())
            .put("isRepair", isRepair)
            .put("forceReinstall", forceReinstall)
            .put("failedFiles", JSONArray())
            .put("recentEvents", JSONArray())
        versionJobs[jobId] = job
        versionJobRunning.set(true)
        broadcastVersionJobs()

        scope.launch(Dispatchers.IO) {
            try {
                val res = downloadEngine.installVersion(versionId, abi, scopeStr, forceReinstall) { snap ->
                    job.put("state", snap.state)
                        .put("phase", snap.phase)
                        .put("currentFile", snap.currentFile)
                        .put("progress", snap.progressPercent)
                        .put("bytesDone", snap.bytesDone)
                        .put("bytesTotal", snap.bytesTotal)
                        .put("filesDone", snap.filesDone)
                        .put("filesTotal", snap.filesTotal)
                        .put("verifiedCount", snap.verified)
                        .put("skippedVerifiedCount", snap.skippedVerified)
                        .put("repairedCount", snap.repaired)
                        .put("failedCount", snap.failed)
                        .put("speedBytesPerSec", snap.speedBytesPerSec)
                        .put("etaSeconds", snap.etaSeconds ?: JSONObject.NULL)
                        .put("error", snap.error ?: JSONObject.NULL)
                        .put("updatedAt", nowIso())
                    broadcastVersionJobs()
                }
                val ok = res.optBoolean("ok", false)
                val status = res.optString("status", if (ok) "installed" else "failed")
                if (status == "cancelled") {
                    job.put("state", "cancelled").put("finishedAt", nowIso())
                } else if (ok && res.optInt("failed", 0) == 0) {
                    job.put("state", "completed").put("progress", 100).put("finishedAt", nowIso())
                    prefs.edit().putString("activeVersionId", versionId).apply()
                } else {
                    job.put("state", "failed")
                        .put("error", res.optString("error", "Sebagian file gagal diunduh/diverifikasi."))
                        .put("failedFiles", res.optJSONArray("corruptedFiles") ?: JSONArray())
                        .put("finishedAt", nowIso())
                }
            } catch (err: Throwable) {
                job.put("state", "failed")
                    .put("error", err.message ?: "Gagal mengunduh versi Minecraft.")
                    .put("finishedAt", nowIso())
            } finally {
                versionJobRunning.set(false)
                broadcastVersionJobs()
            }
        }
        return okJson(JSONObject().put("job", job).put("jobs", buildVersionJobsPayload().optJSONArray("jobs")), status = 202)
    }

    private fun listInstalledVersionsJson(): JSONArray {
        val arr = JSONArray()
        val abi = JavaCoreEngine.targetAbi()
        val versionsDir = File(app.storageManager.minecraftDir, "versions")
        val candidates = versionsDir.listFiles { f -> f.isDirectory }.orEmpty().sortedBy { it.name }
        for (verDir in candidates) {
            val id = verDir.name
            val jsonFile = File(verDir, "$id.json")
            val jar = File(verDir, "$id.jar")
            val manifestFile = File(verDir, "install-manifest.json")
            if (!jsonFile.exists() && !jar.exists() && !manifestFile.exists()) continue

            val rec = if (manifestFile.exists()) {
                runCatching { JSONObject(manifestFile.readText(Charsets.UTF_8)) }.getOrNull()
            } else null
            val javaReq = LoaderCatalogClient.inferJavaReqForMc(id, app.storageManager.minecraftDir)
            val expectedSize = rec?.optLong("clientJarSize", 0L) ?: 0L
            val jarOk = jar.exists() && jar.length() > 0L && (expectedSize <= 0L || jar.length() == expectedSize)
            val corrupted = rec?.optJSONArray("corruptedFiles") ?: JSONArray()
            val status = when {
                !jsonFile.exists() && !jar.exists() -> "missing"
                !jsonFile.exists() || !jarOk -> "corrupted"
                rec == null -> "partial"
                corrupted.length() > 0 -> "corrupted"
                rec.optString("assetScope") == "core" -> "partial"
                else -> rec.optString("integrityStatus", "partial")
            }
            val ready = status == "installed" && corrupted.length() == 0
            val reqJavaMajor = rec?.optInt("requiredJavaMajor", 0)?.takeIf { it >= 8 } ?: javaReq.major
            arr.put(
                JSONObject()
                    .put("versionId", id)
                    .put("type", rec?.optString("type", "release") ?: "release")
                    .put("releaseTime", rec?.optString("releaseTime", "") ?: "")
                    .put("manifestSha1", rec?.optString("manifestSha1", "") ?: "")
                    .put("mainClass", rec?.optString("mainClass", "net.minecraft.client.main.Main") ?: "net.minecraft.client.main.Main")
                    .put("requiredJavaMajor", reqJavaMajor)
                    .put("recommendedRuntimeId", if (reqJavaMajor <= 8) "internal-8" else if (reqJavaMajor <= 17) "internal-17" else "internal-21")
                    .put("deviceAbi", rec?.optString("deviceAbi", abi) ?: abi)
                    .put("assetScope", rec?.optString("assetScope", "full") ?: "full")
                    .put("assetIndexId", rec?.optString("assetIndexId", "") ?: "")
                    .put("clientJarSize", if (jar.exists()) jar.length() else 0L)
                    .put("clientJarSha1", rec?.optString("clientJarSha1", "") ?: "")
                    .put("librariesCount", rec?.optInt("librariesCount", 0) ?: 0)
                    .put("librariesBytes", rec?.optLong("librariesBytes", 0L) ?: 0L)
                    .put("nativesCount", rec?.optInt("nativesCount", 0) ?: 0)
                    .put("nativesExtracted", rec?.optJSONArray("nativesExtracted") ?: JSONArray())
                    .put("assetsTotalInIndex", rec?.optInt("assetsTotalInIndex", 0) ?: 0)
                    .put("assetsDownloaded", rec?.optInt("assetsDownloaded", 0) ?: 0)
                    .put("assetsBytes", rec?.optLong("assetsBytes", 0L) ?: 0L)
                    .put("totalBytesOnDisk", directorySize(verDir))
                    .put("integrityStatus", status)
                    .put("corruptedFiles", corrupted)
                    .put("lastVerifiedAt", rec?.opt("lastVerifiedAt") ?: JSONObject.NULL)
                    .put("installedAt", rec?.opt("installedAt") ?: nowIso())
                    .put("updatedAt", nowIso())
                    .put("minecraftArgumentsPreview", "")
                    .put("lwjglGeneration", if (reqJavaMajor <= 8) 2 else 3)
                    .put("readyToLaunch", ready)
            )
        }
        return arr
    }

    private fun buildVersionJobsPayload(): JSONObject {
        val arr = JSONArray()
        versionJobs.values.forEach { arr.put(it) }
        return JSONObject().put("jobs", arr).put("updatedAt", nowIso())
    }

    private fun setupSnapshotToJson(snap: RealSetupSnapshot): JSONObject {
        val comps = JSONArray()
        for (c in snap.components) {
            comps.put(
                JSONObject()
                    .put("id", c.id)
                    .put("name", c.name)
                    .put("description", c.description)
                    .put("version", c.version)
                    .put("installedVersion", c.installedVersion ?: JSONObject.NULL)
                    .put("required", c.required)
                    .put("status", c.status.name.lowercase(Locale.US))
                    .put("statusLabel", c.status.label)
                    .put("compatible", c.compatible)
                    .put("incompatibilityReason", c.incompatibilityReason ?: JSONObject.NULL)
                    .put("totalBytes", c.totalBytes)
                    .put("downloadedBytes", c.downloadedBytes)
                    .put("progressPct", c.progressPct)
                    .put("speedBytesPerSec", c.speedBytesPerSec)
                    .put("etaSeconds", c.etaSeconds ?: JSONObject.NULL)
                    .put("sourceLabel", c.sourceLabel)
                    .put("fileCount", c.fileCount)
                    .put("checksumVerified", c.checksumVerified)
                    .put("runtimeTestNote", c.runtimeTestNote ?: JSONObject.NULL)
                    .put("error", c.error ?: JSONObject.NULL)
                    .put("attempt", c.attempt)
                    .put("maxAttempts", c.maxAttempts)
                    .put("retryCount", c.attempt)
                    .put("queueIndex", c.queueIndex)
                    .put("retryable", c.retryable)
                    .put("extractionPct", c.extractionPct)
                    .put("extractedFiles", c.extractedFiles)
                    .put("validationNote", c.validationNote ?: JSONObject.NULL)
            )
        }
        val compat = snap.compatibility
        return JSONObject()
            .put("components", comps)
            .put("compatibility", JSONObject()
                .put("selectedAbi", compat.selectedAbi)
                .put("androidVersion", compat.androidVersion)
                .put("sdkInt", compat.sdkInt)
                .put("cpuArch", compat.cpuArch)
                .put("mcVersion", compat.mcVersion)
                .put("requiredJavaMajor", compat.requiredJavaMajor)
                .put("freeStorageBytes", compat.freeStorageBytes)
                .put("totalStorageBytes", compat.totalStorageBytes)
                .put("internetConnected", compat.internetConnected)
                .put("enoughStorage", compat.enoughStorage)
                .put("catalogError", compat.catalogError ?: JSONObject.NULL))
            .put("totalRequiredCount", snap.totalRequiredCount)
            .put("installedRequiredCount", snap.installedRequiredCount)
            .put("allRequiredInstalled", snap.allRequiredInstalled)
            .put("totalBytesExpected", snap.totalBytesExpected)
            .put("totalBytesDownloaded", snap.totalBytesDownloaded)
            .put("overallProgressPct", snap.overallProgressPct)
            .put("isInstallingAny", snap.isInstallingAny)
            .put("queueActive", snap.queueActive)
            .put("pausedOffline", snap.pausedOffline)
            .put("activeComponentId", snap.activeComponentId ?: JSONObject.NULL)
            .put("activeComponentName", snap.activeComponentName ?: JSONObject.NULL)
            .put("activePhaseLabel", snap.activePhaseLabel ?: JSONObject.NULL)
            .put("completedCount", snap.completedCount)
            .put("remainingCount", snap.remainingCount)
            .put("failedCount", snap.failedCount)
            .put("queuedCount", snap.queuedCount)
            .put("totalQueueCount", snap.totalQueueCount)
            .put("setupComplete", snap.setupComplete)
    }

    private fun resolveFileBase(scopeName: String?, instanceId: String?): File {
        if (scopeName == "instance" && !instanceId.isNullOrBlank()) {
            val inst = instanceManager.getInstance(instanceId)
                ?: throw IllegalArgumentException("Instance tidak ditemukan.")
            inst.ensureDirectories()
            return inst.gameDir
        }
        return app.storageManager.minecraftDir
    }

    private fun resolveSafeFile(baseDir: File, relPath: String): File {
        val clean = relPath.replace('\\', '/').trimStart('/')
        if (clean.contains("..") || clean.contains('\u0000')) {
            throw SecurityException("Akses path tidak diizinkan.")
        }
        val baseCanon = baseDir.canonicalFile
        val target = if (clean.isEmpty()) baseCanon else File(baseCanon, clean).canonicalFile
        if (target.path != baseCanon.path && !target.path.startsWith(baseCanon.path + File.separator)) {
            throw SecurityException("Akses path di luar direktori Minecraft ditolak.")
        }
        return target
    }

    private fun sanitizeSimpleName(name: String): String =
        name.substringAfterLast('/').substringAfterLast('\\')
            .replace(Regex("[^a-zA-Z0-9._-]"), "_")
            .take(128)
            .ifBlank { "file.bin" }

    private fun directorySize(dir: File): Long {
        if (!dir.exists()) return 0L
        var total = 0L
        dir.walkTopDown().maxDepth(6).forEach { f ->
            if (f.isFile) total += f.length()
        }
        return total
    }

    private fun parseQuery(qs: String): Map<String, String> {
        if (qs.isBlank()) return emptyMap()
        val map = LinkedHashMap<String, String>()
        for (pair in qs.split('&')) {
            if (pair.isBlank()) continue
            val idx = pair.indexOf('=')
            val k = if (idx >= 0) pair.substring(0, idx) else pair
            val v = if (idx >= 0) pair.substring(idx + 1) else ""
            map[decodeSeg(k)] = decodeSeg(v)
        }
        return map
    }

    private fun queryParam(pathWithQuery: String, key: String): String =
        parseQuery(pathWithQuery.substringAfter('?', ""))[key].orEmpty()

    private fun decodeSeg(raw: String): String =
        runCatching { URLDecoder.decode(raw, "UTF-8") }.getOrDefault(raw)

    private fun nowIso(): String =
        SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss'Z'", Locale.US).format(Date())

    private fun okJson(body: JSONObject, status: Int = 200): JSONObject =
        JSONObject()
            .put("status", status)
            .put("contentType", "application/json; charset=utf-8")
            .put("body", body.toString())

    private fun okRaw(status: Int, rawBody: String): JSONObject =
        JSONObject()
            .put("status", status)
            .put("contentType", "application/json; charset=utf-8")
            .put("body", rawBody)

    private fun errJson(status: Int, message: String): JSONObject =
        JSONObject()
            .put("status", status)
            .put("contentType", "application/json; charset=utf-8")
            .put("body", JSONObject().put("error", message).toString())

    private fun sendApiResponse(requestId: String, payload: JSONObject) {
        val idLit = JSONObject.quote(requestId)
        val payloadLit = JSONObject.quote(payload.toString())
        onSendJs("window.__nexoraOnApiResponse && window.__nexoraOnApiResponse($idLit, $payloadLit);")
    }

    private fun sendApiError(requestId: String, status: Int, message: String) {
        sendApiResponse(requestId, errJson(status, message))
    }

    private fun pushStreamEvent(streamId: String, eventJson: String) {
        val idLit = JSONObject.quote(streamId)
        val jsonLit = JSONObject.quote(eventJson)
        onSendJs("window.__nexoraOnStreamEvent && window.__nexoraOnStreamEvent($idLit, $jsonLit);")
    }
}
