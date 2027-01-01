package com.nexora.launcher

import android.annotation.SuppressLint
import android.content.Intent
import android.content.pm.ActivityInfo
import android.content.res.Configuration
import android.graphics.Color
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.view.View
import android.view.WindowManager
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AppCompatActivity
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import androidx.lifecycle.lifecycleScope
import com.nexora.launcher.bridge.NexoraWebBridge
import com.nexora.launcher.databinding.ActivityMainBinding
import com.nexora.launcher.permissions.LauncherPermissions
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.launch
import org.json.JSONObject
import java.io.ByteArrayInputStream
import java.io.InputStream
import java.util.Locale

/**
 * Unified Android WebView Host Activity for Nexora Launcher.
 *
 * The React/TypeScript UI bundled into `assets/www/` is the SINGLE source of truth
 * shared identically between Web Preview and the Android APK (no duplicate native XML UI).
 * All backend work (Minecraft Java Engine, OpenJDK runtimes, downloads, modloaders,
 * accounts, renderers, file manager, and isolated `:game` launch) executes natively
 * in Kotlin/JNI through [NexoraWebBridge].
 */
class MainActivity : AppCompatActivity() {

    private lateinit var binding: ActivityMainBinding
    private lateinit var webBridge: NexoraWebBridge
    private var filePathCallback: ValueCallback<Array<Uri>>? = null
    private var webUiReady = false

    private val gameActivityLauncher = registerForActivityResult(
        ActivityResultContracts.StartActivityForResult()
    ) { result ->
        if (result.resultCode == GameActivity.RESULT_RETRY) {
            val data = result.data ?: return@registerForActivityResult
            val instanceId = data.getStringExtra(GameActivity.EXTRA_INSTANCE_ID).orEmpty()
            if (instanceId.isBlank()) return@registerForActivityResult
            launchGameProcess(
                instanceId = instanceId,
                accountUuid = data.getStringExtra(GameActivity.EXTRA_ACCOUNT_UUID),
                runtimeId = data.getStringExtra(GameActivity.EXTRA_RUNTIME_ID),
                rendererId = data.getStringExtra(GameActivity.EXTRA_RENDERER_ID),
                requiresOfficialEntitlement = data.getBooleanExtra(GameActivity.EXTRA_REQUIRE_OFFICIAL, false),
                allowExperimentalJava25 = data.getBooleanExtra(GameActivity.EXTRA_ALLOW_JAVA25, false),
                respawnCount = data.getIntExtra(GameActivity.EXTRA_RESPAWN_COUNT, 0),
                knownOldPid = data.getIntExtra(GameActivity.EXTRA_PREVIOUS_PID, -1)
            )
        } else {
            val payload = JSONObject()
                .put("event", "game_activity_returned")
                .put("resultCode", result.resultCode)
                .toString()
            evalJs("window.__nexoraOnGameProcessEvent && window.__nexoraOnGameProcessEvent(${JSONObject.quote(payload)});")
        }
    }

    private val webFileChooserLauncher = registerForActivityResult(
        ActivityResultContracts.StartActivityForResult()
    ) { result ->
        val cb = filePathCallback ?: return@registerForActivityResult
        filePathCallback = null
        if (result.resultCode != RESULT_OK || result.data == null) {
            cb.onReceiveValue(null)
            return@registerForActivityResult
        }
        val data = result.data!!
        val uris = mutableListOf<Uri>()
        data.clipData?.let { clip ->
            for (i in 0 until clip.itemCount) {
                clip.getItemAt(i)?.uri?.let { uris.add(it) }
            }
        }
        data.data?.let { if (uris.isEmpty()) uris.add(it) }
        cb.onReceiveValue(if (uris.isEmpty()) null else uris.toTypedArray())
    }

    private val permissionsLauncher = registerForActivityResult(
        ActivityResultContracts.RequestMultiplePermissions()
    ) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R && !LauncherPermissions.hasAllFilesAccess()) {
            runCatching {
                allFilesLauncher.launch(LauncherPermissions.buildAllFilesAccessIntent(this))
            }
        }
    }

    private val allFilesLauncher = registerForActivityResult(
        ActivityResultContracts.StartActivityForResult()
    ) { /* Permissions refreshed dynamically when queried via NativeBridge */ }

    override fun onCreate(savedInstanceState: Bundle?) {
        requestedOrientation = ActivityInfo.SCREEN_ORIENTATION_LANDSCAPE
        super.onCreate(savedInstanceState)
        enableImmersiveFullscreen()

        binding = ActivityMainBinding.inflate(layoutInflater)
        setContentView(binding.root)

        val app = application as NexoraApplication
        webBridge = NexoraWebBridge(
            context = this,
            app = app,
            scope = lifecycleScope,
            onSendJs = { js -> evalJs(js) },
            onOpenExternalUrl = { url -> openExternalHttps(url) },
            onRequestPermissions = { runOnUiThread { requestLauncherPermissions() } },
            onLaunchGameActivity = { instId, accUuid, rtId, renId, reqOfficial, allowJ25 ->
                runOnUiThread {
                    launchGameProcess(
                        instanceId = instId,
                        accountUuid = accUuid,
                        runtimeId = rtId,
                        rendererId = renId,
                        requiresOfficialEntitlement = reqOfficial,
                        allowExperimentalJava25 = allowJ25
                    )
                }
            },
            onUiReady = {
                webUiReady = true
                pushCutoutSafeInsets()
            }
        )

        configureWebView(binding.nexoraWebView)
        setupCutoutInsetListener()
        observeSetupQueue(app)

        if (savedInstanceState == null) {
            binding.nexoraWebView.loadUrl(NexoraWebBridge.START_URL)
        } else {
            binding.nexoraWebView.restoreState(savedInstanceState)
        }
    }

    override fun onSaveInstanceState(outState: Bundle) {
        super.onSaveInstanceState(outState)
        binding.nexoraWebView.saveState(outState)
    }

    @SuppressLint("SetJavaScriptEnabled")
    private fun configureWebView(webView: WebView) {
        webView.setBackgroundColor(Color.parseColor("#131318"))
        webView.overScrollMode = View.OVER_SCROLL_NEVER
        webView.isVerticalScrollBarEnabled = false
        webView.isHorizontalScrollBarEnabled = false
        webView.isLongClickable = false
        webView.setOnLongClickListener { true }

        val settings = webView.settings
        settings.javaScriptEnabled = true
        settings.domStorageEnabled = true
        settings.databaseEnabled = true
        settings.mediaPlaybackRequiresUserGesture = false
        settings.useWideViewPort = true
        settings.loadWithOverviewMode = false
        settings.setSupportZoom(false)
        settings.builtInZoomControls = false
        settings.displayZoomControls = false
        // Lock textZoom to 100 so Android system font scaling never distorts React layout vs Preview
        settings.textZoom = 100
        // Harden local asset security — never expose file:// or universal access
        settings.allowFileAccess = false
        settings.allowContentAccess = false
        @Suppress("DEPRECATION")
        settings.allowFileAccessFromFileURLs = false
        @Suppress("DEPRECATION")
        settings.allowUniversalAccessFromFileURLs = false
        settings.mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
        settings.cacheMode = WebSettings.LOAD_DEFAULT

        if (BuildConfig.NEXORA_DEBUG) {
            WebView.setWebContentsDebuggingEnabled(true)
        }

        // Expose bridge strictly for our offline local asset origin
        webView.addJavascriptInterface(webBridge, "NexoraAndroid")

        webView.webViewClient = object : WebViewClient() {
            override fun shouldInterceptRequest(
                view: WebView?,
                request: WebResourceRequest?
            ): WebResourceResponse? {
                val uri = request?.url ?: return null
                if (!uri.scheme.equals("https", ignoreCase = true) ||
                    !uri.host.equals(NexoraWebBridge.ASSET_HOST, ignoreCase = true)
                ) {
                    return null
                }
                return serveBundledAsset(uri.path ?: "/")
            }

            override fun shouldOverrideUrlLoading(
                view: WebView?,
                request: WebResourceRequest?
            ): Boolean {
                val uri = request?.url ?: return true
                // Keep navigation strictly inside our offline React UI origin
                if (uri.scheme.equals("https", ignoreCase = true) &&
                    uri.host.equals(NexoraWebBridge.ASSET_HOST, ignoreCase = true)
                ) {
                    return false
                }
                // External links open safely in the system browser instead of inside the privileged WebView
                if (uri.scheme.equals("https", ignoreCase = true)) {
                    openExternalHttps(uri.toString())
                }
                return true
            }

            override fun onPageFinished(view: WebView?, url: String?) {
                super.onPageFinished(view, url)
                pushCutoutSafeInsets()
            }
        }

        webView.webChromeClient = object : WebChromeClient() {
            override fun onShowFileChooser(
                webView: WebView?,
                filePathCallback: ValueCallback<Array<Uri>>?,
                fileChooserParams: FileChooserParams?
            ): Boolean {
                this@MainActivity.filePathCallback?.onReceiveValue(null)
                this@MainActivity.filePathCallback = filePathCallback
                val intent = runCatching { fileChooserParams?.createIntent() }.getOrNull()
                    ?: Intent(Intent.ACTION_OPEN_DOCUMENT).apply {
                        addCategory(Intent.CATEGORY_OPENABLE)
                        type = "*/*"
                    }
                return try {
                    webFileChooserLauncher.launch(intent)
                    true
                } catch (_: Throwable) {
                    this@MainActivity.filePathCallback = null
                    false
                }
            }
        }
    }

    /**
     * Serves built Vite output strictly from `assets/www/` with path-traversal protection
     * and accurate MIME types (ES modules, CSS, images, fonts, SVG, JSON, WASM).
     */
    private fun serveBundledAsset(rawPath: String): WebResourceResponse {
        val cleaned = rawPath
            .substringBefore('?')
            .substringBefore('#')
            .replace('\\', '/')
            .trimStart('/')

        if (cleaned.contains("..") || cleaned.contains('\u0000')) {
            return plainErrorResponse(403, "Forbidden")
        }

        val candidates = if (cleaned.isEmpty() || cleaned == "/") {
            listOf("www/index.html")
        } else {
            val base = "www/$cleaned"
            // SPA fallback only for extensionless navigation routes
            if (!cleaned.substringAfterLast('/').contains('.')) {
                listOf(base, "www/index.html")
            } else {
                listOf(base)
            }
        }

        for (assetPath in candidates) {
            val stream: InputStream? = runCatching { assets.open(assetPath) }.getOrNull()
            if (stream != null) {
                val mime = guessMimeType(assetPath)
                val headers = mapOf(
                    "Access-Control-Allow-Origin" to NexoraWebBridge.ASSET_ORIGIN,
                    "X-Content-Type-Options" to "nosniff",
                    "Cache-Control" to "no-cache"
                )
                return WebResourceResponse(mime, if (isTextMime(mime)) "UTF-8" else null, 200, "OK", headers, stream)
            }
        }

        return plainErrorResponse(404, "Asset not found: $cleaned")
    }

    private fun plainErrorResponse(status: Int, message: String): WebResourceResponse =
        WebResourceResponse(
            "text/plain",
            "UTF-8",
            status,
            if (status == 403) "Forbidden" else "Not Found",
            emptyMap(),
            ByteArrayInputStream(message.toByteArray(Charsets.UTF_8))
        )

    private fun guessMimeType(path: String): String =
        when (path.substringAfterLast('.', "").lowercase(Locale.US)) {
            "html", "htm" -> "text/html"
            "js", "mjs", "cjs" -> "application/javascript"
            "css" -> "text/css"
            "json", "map" -> "application/json"
            "png" -> "image/png"
            "jpg", "jpeg" -> "image/jpeg"
            "webp" -> "image/webp"
            "gif" -> "image/gif"
            "svg" -> "image/svg+xml"
            "ico" -> "image/x-icon"
            "woff2" -> "font/woff2"
            "woff" -> "font/woff"
            "ttf" -> "font/ttf"
            "otf" -> "font/otf"
            "wasm" -> "application/wasm"
            else -> "application/octet-stream"
        }

    private fun isTextMime(mime: String): Boolean =
        mime.startsWith("text/") || mime == "application/javascript" || mime == "application/json" || mime == "image/svg+xml"

    private fun observeSetupQueue(app: NexoraApplication) {
        lifecycleScope.launch {
            app.queueManager.snapshotFlow.collectLatest { snap ->
                if (snap != null) {
                    webBridge.broadcastSetupSnapshot(snap)
                }
            }
        }
    }

    private fun setupCutoutInsetListener() {
        ViewCompat.setOnApplyWindowInsetsListener(binding.rootContainer) { _, insets ->
            val cutout = insets.getInsets(WindowInsetsCompat.Type.displayCutout())
            val d = resources.displayMetrics.density.coerceAtLeast(1f)
            pushSafeInsetsToJs(
                topPx = cutout.top / d,
                rightPx = cutout.right / d,
                bottomPx = cutout.bottom / d,
                leftPx = cutout.left / d
            )
            insets
        }
        ViewCompat.requestApplyInsets(binding.rootContainer)
    }

    private fun pushCutoutSafeInsets() {
        val insets = ViewCompat.getRootWindowInsets(binding.rootContainer) ?: return
        val cutout = insets.getInsets(WindowInsetsCompat.Type.displayCutout())
        val d = resources.displayMetrics.density.coerceAtLeast(1f)
        pushSafeInsetsToJs(
            topPx = cutout.top / d,
            rightPx = cutout.right / d,
            bottomPx = cutout.bottom / d,
            leftPx = cutout.left / d
        )
    }

    private fun pushSafeInsetsToJs(topPx: Float, rightPx: Float, bottomPx: Float, leftPx: Float) {
        evalJs("window.__nexoraApplySafeInsets && window.__nexoraApplySafeInsets($topPx, $rightPx, $bottomPx, $leftPx);")
    }

    private fun openExternalHttps(url: String): Boolean = runCatching {
        val intent = Intent(Intent.ACTION_VIEW, Uri.parse(url)).apply {
            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        }
        startActivity(intent)
        true
    }.getOrDefault(false)

    private fun requestLauncherPermissions() {
        val needed = LauncherPermissions.runtimePermissionsToRequest(this, includeNotifications = true)
        if (needed.isNotEmpty()) {
            permissionsLauncher.launch(needed)
        } else if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R && !LauncherPermissions.hasAllFilesAccess()) {
            runCatching {
                allFilesLauncher.launch(LauncherPermissions.buildAllFilesAccessIntent(this))
            }
        }
    }

    private fun launchGameProcess(
        instanceId: String,
        accountUuid: String?,
        runtimeId: String?,
        rendererId: String?,
        requiresOfficialEntitlement: Boolean,
        allowExperimentalJava25: Boolean,
        respawnCount: Int = 0,
        knownOldPid: Int = -1
    ) {
        val intent = GameActivity.createIntent(
            context = this,
            instanceId = instanceId,
            accountUuid = accountUuid,
            runtimeId = runtimeId,
            rendererId = rendererId,
            requiresOfficialEntitlement = requiresOfficialEntitlement,
            allowExperimentalJava25 = allowExperimentalJava25,
            respawnCount = respawnCount
        ).apply {
            if (knownOldPid > 0) {
                putExtra(GameActivity.EXTRA_PREVIOUS_PID, knownOldPid)
            }
        }
        gameActivityLauncher.launch(intent)
    }

    private fun evalJs(script: String) {
        runOnUiThread {
            if (!isDestroyed && !isFinishing) {
                binding.nexoraWebView.evaluateJavascript(script, null)
            }
        }
    }

    override fun onResume() {
        super.onResume()
        if (requestedOrientation != ActivityInfo.SCREEN_ORIENTATION_LANDSCAPE) {
            requestedOrientation = ActivityInfo.SCREEN_ORIENTATION_LANDSCAPE
        }
        enableImmersiveFullscreen()
        binding.nexoraWebView.onResume()
    }

    override fun onPause() {
        binding.nexoraWebView.onPause()
        super.onPause()
    }

    override fun onConfigurationChanged(newConfig: Configuration) {
        super.onConfigurationChanged(newConfig)
        if (requestedOrientation != ActivityInfo.SCREEN_ORIENTATION_LANDSCAPE) {
            requestedOrientation = ActivityInfo.SCREEN_ORIENTATION_LANDSCAPE
        }
        enableImmersiveFullscreen()
        pushCutoutSafeInsets()
    }

    override fun onWindowFocusChanged(hasFocus: Boolean) {
        super.onWindowFocusChanged(hasFocus)
        if (hasFocus) {
            enableImmersiveFullscreen()
        }
    }

    @Deprecated("Deprecated in Java")
    override fun onBackPressed() {
        if (!webUiReady) {
            super.onBackPressed()
            return
        }
        binding.nexoraWebView.evaluateJavascript(
            "(function(){return window.__nexoraOnBackPressed ? !!window.__nexoraOnBackPressed() : false;})()"
        ) { result ->
            if (result != "true") {
                if (binding.nexoraWebView.canGoBack()) {
                    binding.nexoraWebView.goBack()
                } else {
                    super.onBackPressed()
                }
            }
        }
    }

    override fun onDestroy() {
        filePathCallback?.onReceiveValue(null)
        filePathCallback = null
        binding.nexoraWebView.apply {
            removeJavascriptInterface("NexoraAndroid")
            stopLoading()
            destroy()
        }
        super.onDestroy()
    }

    private fun enableImmersiveFullscreen() {
        WindowCompat.setDecorFitsSystemWindows(window, false)
        window.statusBarColor = Color.TRANSPARENT
        window.navigationBarColor = Color.TRANSPARENT
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            window.isNavigationBarContrastEnforced = false
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            window.attributes = window.attributes.apply {
                layoutInDisplayCutoutMode = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                    WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_ALWAYS
                } else {
                    WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES
                }
            }
        }
        val controller = WindowInsetsControllerCompat(window, window.decorView)
        controller.systemBarsBehavior =
            WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
        controller.hide(WindowInsetsCompat.Type.systemBars())
    }
}
