package com.nexora.launcher

import android.animation.Animator
import android.animation.AnimatorListenerAdapter
import android.animation.ValueAnimator
import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.content.pm.ActivityInfo
import android.content.res.Configuration
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Color
import android.graphics.Outline
import android.graphics.RenderEffect
import android.graphics.Shader
import android.graphics.Typeface
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.StatFs
import android.provider.Settings
import android.text.Editable
import android.text.TextWatcher
import android.view.Gravity
import android.view.View
import android.view.ViewOutlineProvider
import android.view.animation.PathInterpolator
import android.widget.AdapterView
import android.widget.ArrayAdapter
import android.widget.Button
import android.widget.CheckBox
import android.widget.EditText
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.ProgressBar
import android.widget.ScrollView
import android.widget.SeekBar
import android.widget.Spinner
import android.widget.TextView
import android.graphics.drawable.GradientDrawable
import androidx.activity.result.contract.ActivityResultContracts
import androidx.activity.viewModels
import androidx.appcompat.app.AlertDialog
import androidx.appcompat.app.AppCompatActivity
import androidx.core.content.ContextCompat
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import androidx.core.widget.CompoundButtonCompat
import androidx.lifecycle.lifecycleScope
import com.nexora.launcher.bridge.NativeBridge
import com.nexora.launcher.databinding.ActivityMainBinding
import com.nexora.launcher.input.ControlLayout
import com.nexora.launcher.input.ControlLayoutEditorDialog
import com.nexora.launcher.input.ControlLayoutManager
import com.nexora.launcher.input.ControlLayoutStore
import com.nexora.launcher.javaengine.DownloadFirstQueueManager
import com.nexora.launcher.javaengine.JavaContentManager
import com.nexora.launcher.javaengine.JavaCoreEngine
import com.nexora.launcher.javaengine.JavaInstance
import com.nexora.launcher.javaengine.JavaInstanceManager
import com.nexora.launcher.javaengine.JavaRuntimeManager
import com.nexora.launcher.javaengine.RealSetupManager
import com.nexora.launcher.javaengine.RealSetupSnapshot
import com.nexora.launcher.javaengine.RealSetupStatus
import com.nexora.launcher.javaengine.SetupComponentState
import com.nexora.launcher.javaengine.SetupDownloadService
import com.nexora.launcher.permissions.LauncherPermissions
import com.nexora.launcher.runtime.RuntimeManager
import com.nexora.launcher.storage.ContentTarget
import com.nexora.launcher.ui.LauncherSection
import com.nexora.launcher.ui.LauncherViewModel
import com.nexora.launcher.ui.VersionDownloadState
import com.nexora.launcher.version.VersionManager
import android.text.TextUtils
import android.widget.ImageView
import com.nexora.launcher.javaengine.FabricApiInfo
import com.nexora.launcher.javaengine.LoaderAvailabilityItem
import com.nexora.launcher.javaengine.LoaderCatalogClient
import com.nexora.launcher.javaengine.LoaderVersionEntry
import com.nexora.launcher.javaengine.ModrinthBrowseClient
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.text.SimpleDateFormat
import java.util.Calendar
import java.util.Locale

class MainActivity : AppCompatActivity() {

    private enum class StageState { HOME, SET, VER, DASH, ACC }
    private enum class AccSubView { MENU, CHAR, TASK }
    private enum class DashTab { DASHBOARD, GAME_OPTIONS, ACCOUNTS, CONTENT, DISPLAY, WORKBENCH, MANAGER }
    private enum class ManagerMode { MODS, RESOURCE_PACKS, SHADERS, MODPACKS, DOWNLOADS, VERSIONS, RUNTIMES, RENDERERS, LOGS }

    private data class RectSpec(
        val left: Float,
        val top: Float,
        val width: Float,
        val height: Float,
        val alpha: Float = 1f,
        val radiusPx: Float = 0f,
        val gearRotation: Float = 0f,
        val dashTx: Float = 0f
    )

    private data class MojangReleaseItem(
        val id: String,
        val releaseTime: String
    )

    private lateinit var binding: ActivityMainBinding
    private val viewModel: LauncherViewModel by viewModels()

    private val prefs by lazy { getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE) }
    private val morphInterpolator = PathInterpolator(0.7f, 0f, 0.2f, 1f)
    private var activeAnimator: ValueAnimator? = null

    private var stageState: StageState = StageState.HOME
    private var accSubView: AccSubView = AccSubView.MENU
    private var activeTab: DashTab = DashTab.DASHBOARD
    private var activeGoptTab: String = "renderer"
    private var activeManagerMode: ManagerMode = ManagerMode.MODS
    private var previousTabBeforeManager: DashTab = DashTab.CONTENT
    private var pendingSafTarget: ContentTarget = ContentTarget.MOD
    private var selectedVersionId: String = ""
    private var installedInstances: List<JavaInstance> = emptyList()
    private var installedVersionIds: Set<String> = emptySet()
    private var selectedInstance: JavaInstance? = null
    private var mojangReleases: List<MojangReleaseItem> = emptyList()
    private var activeVersionFilter: String = "release"
    private var verSearchQuery: String = ""
    private var mgrSearchQuery: String = ""
    private var mgrVersionFilter: String = "release"
    private var mgrLogFilter: String = "all"
    private var mgrShowAllVersions: Boolean = false
    private var browseManageMode: Boolean = false
    private var browseQuery: String = ""
    private var browsePageIdx: Int = 0
    private var browseTotalHits: Int = 0
    private var browseVersionFilter: String = "Semua"
    private var browseSortBy: String = "downloads"
    private var browseLoaderFilter: String = "Semua"
    private var browseCategoryFilter: String = "Semua"
    private var suppressBrowseSpinnerCallbacks: Boolean = false
    private var browseSearchJob: Job? = null
    private var browseDebounceJob: Job? = null
    private var browseInitialized: Boolean = false
    private var currentLanguage: String = "id"
    private var currentResolutionW: Int = 1280
    private var currentResolutionH: Int = 720
    private var currentRamMb: Int = 2048
    private var padMode: String = "game"
    private var accentColorHex: String = "#E85D00"
    private var blurPxValue: Int = 16
    private var animSpeedValue: String = "normal"
    private var bannerIdValue: String = "default"
    private var kontrolInitialized: Boolean = false
    private var bannerCornerRadiusPx: Float = 0f
    private var rendererIds: List<String> = listOf("gl4es", "mobileglues", "kopper_zink", "krypton", "virglrenderer", "freedreno", "panfrost")
    private val runtimeIds = listOf("internal-8", "internal-17", "internal-21", "internal-25")
    private var suppressSpinnerCallbacks = true
    private var vlMcVersion: String = ""
    private var vlMcType: String = "release"
    private var vlMcReleaseTime: String = ""
    private var vlStep: String = "loader"
    private var vlSelectedLoader: String = "vanilla"
    private var vlSelectedLoaderVersion: String = ""
    private var vlAvailability: Map<String, LoaderAvailabilityItem> = emptyMap()
    private var vlVersions: List<LoaderVersionEntry> = emptyList()
    private var vlFabricApi: FabricApiInfo? = null
    private var vlManualOptiFineUrl: String? = null
    private var vlInstalling: Boolean = false
    private var vlLoadJob: Job? = null
    private var vlVersionsJob: Job? = null
    private var toastHideRunnable: Runnable? = null
    private var dlBarHideRunnable: Runnable? = null
    private var lastDownloadState: VersionDownloadState = VersionDownloadState()
    private var keepDlBarVisibleAfterDone = false
    private var lastNotifiedCompletedVersion: String? = null
    private var lastNotifiedFailedVersion: String? = null
    private lateinit var realSetupManager: RealSetupManager
    private lateinit var queueManager: DownloadFirstQueueManager
    private var latestSetupSnapshot: RealSetupSnapshot? = null
    private var setupReady = false
    private var pendingExternalProvider: String = "Microsoft"

    private var pendingAllFilesPromptAfterRuntimePerms = false
    private var startupPermissionPromptChecked = false

    @Volatile private var isLaunchingGame = false

    private val gameActivityLauncher = registerForActivityResult(
        ActivityResultContracts.StartActivityForResult()
    ) { result ->
        if (result.resultCode == GameActivity.RESULT_RETRY) {
            val data = result.data ?: return@registerForActivityResult
            val instanceId = data.getStringExtra(GameActivity.EXTRA_INSTANCE_ID).orEmpty()
            if (instanceId.isBlank()) return@registerForActivityResult
            val prevPid = data.getIntExtra(GameActivity.EXTRA_PREVIOUS_PID, -1)
            val respawnCount = data.getIntExtra(GameActivity.EXTRA_RESPAWN_COUNT, 0)
            isLaunchingGame = false
            launchFreshGameProcess(
                instanceId = instanceId,
                accountUuid = data.getStringExtra(GameActivity.EXTRA_ACCOUNT_UUID),
                runtimeId = data.getStringExtra(GameActivity.EXTRA_RUNTIME_ID),
                rendererId = data.getStringExtra(GameActivity.EXTRA_RENDERER_ID),
                requiresOfficialEntitlement = data.getBooleanExtra(GameActivity.EXTRA_REQUIRE_OFFICIAL, false),
                allowExperimentalJava25 = data.getBooleanExtra(GameActivity.EXTRA_ALLOW_JAVA25, false),
                respawnCount = respawnCount,
                knownOldPid = prevPid
            )
        }
    }

    private val notifPermissionLauncher = registerForActivityResult(
        ActivityResultContracts.RequestPermission()
    ) { /* Optional notification permission; foreground download continues either way */ }

    private val allFilesAccessLauncher = registerForActivityResult(
        ActivityResultContracts.StartActivityForResult()
    ) {
        updatePermissionsSummaryUi()
        val ok = LauncherPermissions.hasStoragePermission(this)
        showToast(
            if (ok) "Izin penyimpanan diizinkan"
            else "Izin penyimpanan ditolak"
        )
    }

    private val corePermissionsLauncher = registerForActivityResult(
        ActivityResultContracts.RequestMultiplePermissions()
    ) { results ->
        updatePermissionsSummaryUi()
        val micGranted = results[android.Manifest.permission.RECORD_AUDIO]
            ?: LauncherPermissions.hasMicrophonePermission(this)
        val shouldAskAllFiles = pendingAllFilesPromptAfterRuntimePerms
        pendingAllFilesPromptAfterRuntimePerms = false
        if (shouldAskAllFiles && Build.VERSION.SDK_INT >= Build.VERSION_CODES.R && !LauncherPermissions.hasAllFilesAccess()) {
            showAllFilesAccessDialog()
        } else if (LauncherPermissions.hasAllCorePermissions(this)) {
            showToast("Izin mikrofon & penyimpanan diizinkan")
        } else if (!micGranted) {
            showToast("Izin mikrofon ditolak")
        } else if (!LauncherPermissions.hasStoragePermission(this)) {
            showToast("Izin penyimpanan ditolak")
        }
    }

    private val importControlLayoutLauncher = registerForActivityResult(
        ActivityResultContracts.OpenDocument()
    ) { uri: Uri? ->
        if (uri == null) return@registerForActivityResult
        val app: NexoraApplication = application as NexoraApplication
        lifecycleScope.launch {
            val result: Result<ControlLayoutStore> = withContext<Result<ControlLayoutStore>>(Dispatchers.IO) {
                runCatching {
                    val raw = contentResolver.openInputStream(uri)?.bufferedReader(Charsets.UTF_8)?.use { it.readText() }
                        ?: throw IllegalStateException("Tidak dapat membaca file layout.")
                    ControlLayoutManager.importLayoutJson(app.storageManager.controlLayoutsDir, raw).getOrThrow()
                }
            }
            if (isFinishing || isDestroyed) return@launch
            result.onSuccess { store ->
                showToast("Layout '${store.activeLayout.n}' berhasil diimpor")
                populateKontrolSettings()
            }.onFailure { err ->
                showToast("Gagal impor layout: ${err.message ?: "File tidak valid"}")
            }
        }
    }

    private val openDocumentLauncher = registerForActivityResult(
        ActivityResultContracts.OpenDocument()
    ) { uri ->
        if (uri != null) {
            val app = application as NexoraApplication
            val target = pendingSafTarget
            val returnToManager = activeTab == DashTab.MANAGER
            lifecycleScope.launch {
                val res = withContext(Dispatchers.IO) {
                    runCatching { app.storageManager.importDocument(uri, target) }
                }
                res.onSuccess { imported ->
                    showToast("Berhasil diimpor: ${imported.targetFile.name} (${formatBytesCompact(imported.sizeBytes)})")
                    updateContentTabCounts()
                    if (returnToManager) {
                        refreshActiveManager(showNotice = "Berhasil mengimpor ${imported.targetFile.name}")
                    } else {
                        viewModel.scanContent(
                            when (target) {
                                ContentTarget.MOD -> "mods"
                                ContentTarget.RESOURCE_PACK -> "resourcepacks"
                                ContentTarget.SHADER_PACK -> "shaderpacks"
                                ContentTarget.MODPACK -> "modpacks"
                                ContentTarget.JAVA_RUNTIME -> "runtimes"
                            }
                        )
                        openWorkbench("File Import (SAF)")
                    }
                }.onFailure { err ->
                    val msg = err.message ?: "Gagal mengimpor file"
                    showToast(msg)
                    if (returnToManager) {
                        showManagerNotice(msg)
                    } else {
                        binding.dashContent.tvStatus.text = "Import failed"
                        binding.dashContent.tvOutput.text = msg
                        openWorkbench("File Import (SAF)")
                    }
                }
            }
        }
    }

    private val pickSkinLauncher = registerForActivityResult(
        ActivityResultContracts.OpenDocument()
    ) { uri ->
        if (uri != null) {
            val app = application as NexoraApplication
            lifecycleScope.launch {
                val result: Pair<Bitmap?, String?> = withContext(Dispatchers.IO) {
                    runCatching<Pair<Bitmap?, String?>> {
                        val bytes = contentResolver.openInputStream(uri)?.use { stream -> stream.readBytes() }
                            ?: return@runCatching Pair<Bitmap?, String?>(null, "File skin tidak bisa dibaca, pilih PNG lain")
                        val opts = BitmapFactory.Options().apply {
                            inScaled = false
                            inPreferredConfig = Bitmap.Config.ARGB_8888
                        }
                        val bmp = BitmapFactory.decodeByteArray(bytes, 0, bytes.size, opts)
                            ?: return@runCatching Pair<Bitmap?, String?>(null, "Format file harus gambar PNG yang valid")
                        val validRatio = bmp.width >= 64 && (bmp.height == bmp.width || bmp.height * 2 == bmp.width)
                        if (!validRatio) {
                            return@runCatching Pair<Bitmap?, String?>(null, "Ukuran PNG tidak sesuai (gunakan 64×64 atau 64×32)")
                        }
                        val outFile = File(app.storageManager.internalDataDir, "accounts/custom_skin.png")
                        outFile.parentFile?.mkdirs()
                        outFile.writeBytes(bytes)
                        Pair<Bitmap?, String?>(bmp, null)
                    }.getOrElse {
                        Pair<Bitmap?, String?>(null, "File skin tidak bisa dibaca, pilih PNG lain")
                    }
                }
                val (bmp, err) = result
                if (bmp != null) {
                    binding.accDrawer.xoraSkinPreview.setSkinBitmap(bmp)
                    binding.accDrawer.btnAccResetSkin.visibility = View.VISIBLE
                    showToast("Skin PNG (${bmp.width}×${bmp.height}) diterapkan")
                } else {
                    showToast(err ?: "File skin tidak bisa dibaca, pilih PNG lain")
                }
            }
        }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        requestedOrientation = ActivityInfo.SCREEN_ORIENTATION_LANDSCAPE
        super.onCreate(savedInstanceState)
        enableImmersiveFullscreen()

        binding = ActivityMainBinding.inflate(layoutInflater)
        setContentView(binding.root)
        applyDisplayCutoutSafeArea()

        val app = application as NexoraApplication
        viewModel.bootstrap(app.engineInitResponse)
        queueManager = app.queueManager
        realSetupManager = queueManager.setupManager

        setupBannerClippingAndBlur()
        loadLocalPreferences()
        setupSpinners()
        bindControls(app)
        clearSwitchTints()
        loadSavedCustomSkin(app)
        observeState()
        observeDownloadFirstQueue()

        binding.mcStage.addOnLayoutChangeListener { _, left, top, right, bottom, oldLeft, oldTop, oldRight, oldBottom ->
            val sizeChanged = (right - left) != (oldRight - oldLeft) || (bottom - top) != (oldBottom - oldTop)
            if (sizeChanged && (right - left) > 0 && (bottom - top) > 0) {
                binding.mcStage.post { applyStageLayout(stageState, animate = false) }
            }
        }

        binding.mcStage.post {
            applyStageLayout(StageState.HOME, animate = false)
            updateCapsuleTexts()
            updateMenuTabStyles()
            updateDashboardMetrics()
            runLoadingSequence(app)
        }
    }

    private fun applyDisplayCutoutSafeArea() {
        ViewCompat.setOnApplyWindowInsetsListener(binding.rootContainer) { view, insets ->
            val cutout = insets.getInsets(WindowInsetsCompat.Type.displayCutout())
            view.setPadding(cutout.left, cutout.top, cutout.right, cutout.bottom)
            insets
        }
        ViewCompat.requestApplyInsets(binding.rootContainer)
    }

    private fun clearSwitchTints() {
        val switches = listOf(
            binding.dashContent.cbFullscreenLaunch,
            binding.dashContent.cbHideLauncherOnPlay,
            binding.dashContent.cbKeepJvmAlive,
            binding.dashContent.cbAllowJava25,
            binding.dashContent.cbLauncherTouchOverlay,
            binding.dashContent.cbLauncherWelcome,
            binding.dashContent.cbTouchOverlay,
            binding.dashContent.cbShowWelcome
        )
        switches.forEach { cb ->
            CompoundButtonCompat.setButtonTintList(cb, null)
            cb.setPadding(0, 0, 0, 0)
        }
    }

    override fun onResume() {
        super.onResume()
        if (requestedOrientation != ActivityInfo.SCREEN_ORIENTATION_LANDSCAPE) {
            requestedOrientation = ActivityInfo.SCREEN_ORIENTATION_LANDSCAPE
        }
        enableImmersiveFullscreen()
        updatePermissionsSummaryUi()
    }

    override fun onConfigurationChanged(newConfig: Configuration) {
        super.onConfigurationChanged(newConfig)
        if (requestedOrientation != ActivityInfo.SCREEN_ORIENTATION_LANDSCAPE) {
            requestedOrientation = ActivityInfo.SCREEN_ORIENTATION_LANDSCAPE
        }
        enableImmersiveFullscreen()
        binding.mcStage.post { applyStageLayout(stageState, animate = false) }
    }

    override fun onDestroy() {
        activeAnimator?.cancel()
        toastHideRunnable?.let { binding.tvToast.removeCallbacks(it) }
        super.onDestroy()
    }

    override fun onWindowFocusChanged(hasFocus: Boolean) {
        super.onWindowFocusChanged(hasFocus)
        if (hasFocus) {
            if (requestedOrientation != ActivityInfo.SCREEN_ORIENTATION_LANDSCAPE) {
                requestedOrientation = ActivityInfo.SCREEN_ORIENTATION_LANDSCAPE
            }
            enableImmersiveFullscreen()
        }
    }

    @Deprecated("Deprecated in Java")
    override fun onBackPressed() {
        when {
            binding.versionLoaderModal.root.visibility == View.VISIBLE -> {
                if (!vlInstalling) {
                    if (vlStep == "version" && vlManualOptiFineUrl == null) showVlLoaderStep()
                    else closeVersionLoaderModal()
                }
            }
            binding.xoraModalOverlay.visibility == View.VISIBLE -> {
                binding.xoraModalOverlay.visibility = View.GONE
            }
            binding.setupOverlay.root.visibility == View.VISIBLE -> Unit
            binding.welcomeOverlay.root.visibility == View.VISIBLE -> super.onBackPressed()
            stageState == StageState.ACC -> {
                if (accSubView != AccSubView.MENU) setAccSubView(AccSubView.MENU)
                else setStageState(StageState.HOME)
            }
            stageState == StageState.VER -> setStageState(StageState.SET)
            stageState == StageState.DASH -> setStageState(StageState.SET)
            stageState == StageState.SET -> setStageState(StageState.HOME)
            else -> super.onBackPressed()
        }
    }

    private fun setupBannerClippingAndBlur() {
        val dp = resources.displayMetrics.density
        bannerCornerRadiusPx = 28f * dp
        binding.mcBanner.outlineProvider = object : ViewOutlineProvider() {
            override fun getOutline(view: View, outline: Outline) {
                outline.setRoundRect(0, 0, view.width, view.height, bannerCornerRadiusPx)
            }
        }
        binding.mcBanner.clipToOutline = true

        setupSidebarIcons()

        // Cross-API blurred frosted backdrop (works on Android 8–15, including Android 10 API 29 where RenderEffect is absent)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            binding.xoraBlurBg.setRenderEffect(
                RenderEffect.createBlurEffect(32f, 32f, Shader.TileMode.CLAMP)
            )
        } else {
            lifecycleScope.launch {
                val blurred = withContext(Dispatchers.IO) {
                    runCatching { createBlurredBannerBitmap(R.drawable.xora_banner, radius = 14) }.getOrNull()
                }
                if (blurred != null && !isDestroyed && !isFinishing) {
                    binding.xoraBlurBg.setImageBitmap(blurred)
                }
            }
        }
    }

    private fun setupSidebarIcons() {
        val sizePx = (19f * resources.displayMetrics.density).toInt()
        val items = listOf(
            binding.tabBtnDashboard to R.drawable.ic_tab_dashboard,
            binding.tabBtnGameOptions to R.drawable.ic_tab_game,
            binding.tabBtnAccounts to R.drawable.ic_tab_account,
            binding.tabBtnContent to R.drawable.ic_tab_mods,
            binding.tabBtnDisplay to R.drawable.ic_tab_display
        )
        items.forEach { (btn, resId) ->
            val icon = ContextCompat.getDrawable(this, resId)?.mutate()
            icon?.setBounds(0, 0, sizePx, sizePx)
            btn.setCompoundDrawablesRelative(icon, null, null, null)
            btn.compoundDrawablePadding = (10f * resources.displayMetrics.density).toInt()
        }
    }

    private fun createBlurredBannerBitmap(resId: Int, radius: Int): Bitmap? {
        val opts = BitmapFactory.Options().apply { inSampleSize = 4 }
        val src = BitmapFactory.decodeResource(resources, resId, opts) ?: return null
        val targetW = 192
        val targetH = ((src.height.toFloat() / src.width.coerceAtLeast(1)) * targetW).toInt().coerceAtLeast(64)
        val scaled = Bitmap.createScaledBitmap(src, targetW, targetH, true)
        if (scaled != src) src.recycle()
        return fastBoxBlur(scaled, radius.coerceIn(4, 24), passes = 3)
    }

    private fun fastBoxBlur(source: Bitmap, radius: Int, passes: Int): Bitmap {
        val w = source.width
        val h = source.height
        val pix = IntArray(w * h)
        source.getPixels(pix, 0, w, 0, 0, w, h)
        val tmp = IntArray(w * h)
        val div = radius * 2 + 1
        repeat(passes) {
            // Horizontal pass
            for (y in 0 until h) {
                var rSum = 0
                var gSum = 0
                var bSum = 0
                val rowOff = y * w
                for (dx in -radius..radius) {
                    val c = pix[rowOff + dx.coerceIn(0, w - 1)]
                    rSum += (c ushr 16) and 0xFF
                    gSum += (c ushr 8) and 0xFF
                    bSum += c and 0xFF
                }
                for (x in 0 until w) {
                    tmp[rowOff + x] = (0xFF shl 24) or ((rSum / div) shl 16) or ((gSum / div) shl 8) or (bSum / div)
                    val outIdx = (x - radius).coerceIn(0, w - 1)
                    val inIdx = (x + radius + 1).coerceIn(0, w - 1)
                    val cOut = pix[rowOff + outIdx]
                    val cIn = pix[rowOff + inIdx]
                    rSum += ((cIn ushr 16) and 0xFF) - ((cOut ushr 16) and 0xFF)
                    gSum += ((cIn ushr 8) and 0xFF) - ((cOut ushr 8) and 0xFF)
                    bSum += (cIn and 0xFF) - (cOut and 0xFF)
                }
            }
            // Vertical pass
            for (x in 0 until w) {
                var rSum = 0
                var gSum = 0
                var bSum = 0
                for (dy in -radius..radius) {
                    val c = tmp[dy.coerceIn(0, h - 1) * w + x]
                    rSum += (c ushr 16) and 0xFF
                    gSum += (cOutChannel(c, 8))
                    bSum += c and 0xFF
                }
                for (y in 0 until h) {
                    pix[y * w + x] = (0xFF shl 24) or ((rSum / div) shl 16) or ((gSum / div) shl 8) or (bSum / div)
                    val outY = (y - radius).coerceIn(0, h - 1)
                    val inY = (y + radius + 1).coerceIn(0, h - 1)
                    val cOut = tmp[outY * w + x]
                    val cIn = tmp[inY * w + x]
                    rSum += ((cIn ushr 16) and 0xFF) - ((cOut ushr 16) and 0xFF)
                    gSum += ((cIn ushr 8) and 0xFF) - ((cOut ushr 8) and 0xFF)
                    bSum += (cIn and 0xFF) - (cOut and 0xFF)
                }
            }
        }
        val out = Bitmap.createBitmap(w, h, Bitmap.Config.ARGB_8888)
        out.setPixels(pix, 0, w, 0, 0, w, h)
        if (out != source) source.recycle()
        return out
    }

    private fun cOutChannel(color: Int, shift: Int): Int = (color ushr shift) and 0xFF

    private fun formatBytesCompact(bytes: Long): String {
        if (bytes <= 0L) return "0 B"
        return when {
            bytes < 1024L -> "$bytes B"
            bytes < 1024L * 1024L -> String.format(Locale.US, "%.1f KB", bytes / 1024.0)
            bytes < 1024L * 1024L * 1024L -> String.format(Locale.US, "%.1f MB", bytes / (1024.0 * 1024.0))
            else -> String.format(Locale.US, "%.2f GB", bytes / (1024.0 * 1024.0 * 1024.0))
        }
    }

    private fun observeDownloadFirstQueue() {
        lifecycleScope.launch {
            queueManager.snapshotFlow.collectLatest { snap ->
                if (snap != null) {
                    renderSetupSnapshot(snap)
                }
            }
        }
    }

    private fun refreshRealSetup(forceRefresh: Boolean) {
        if (queueManager.isRunning()) {
            binding.setupOverlay.btnSetupRecheck.isEnabled = false
            showToast("Antrean sedang berjalan; menunggu selesai sebelum periksa ulang penuh.")
            lifecycleScope.launch {
                val snap = withContext(Dispatchers.IO) {
                    queueManager.refreshSnapshot(mcVersion = selectedVersionId, forceRefreshCatalog = false)
                }
                binding.setupOverlay.btnSetupRecheck.isEnabled = true
                renderSetupSnapshot(snap)
            }
            return
        }
        binding.setupOverlay.btnSetupRecheck.isEnabled = false
        binding.setupOverlay.tvSetupHeaderSummary.text = "Memeriksa file dan metadata resmi…"
        lifecycleScope.launch {
            val snap = runCatching {
                withContext(Dispatchers.IO) {
                    queueManager.refreshSnapshot(mcVersion = selectedVersionId, forceRefreshCatalog = forceRefresh)
                }
            }.getOrNull()
            binding.setupOverlay.btnSetupRecheck.isEnabled = true
            if (snap != null) {
                renderSetupSnapshot(snap)
            } else {
                binding.setupOverlay.tvSetupErrorBanner.visibility = View.VISIBLE
                binding.setupOverlay.tvSetupErrorBanner.text = "Gagal memeriksa metadata resmi. Periksa koneksi internet."
            }
        }
    }

    private fun renderSetupSnapshot(snapshot: RealSetupSnapshot) {
        latestSetupSnapshot = snapshot
        setupReady = snapshot.setupComplete
        val compat = snapshot.compatibility
        val dp = resources.displayMetrics.density
        val queueBusy = snapshot.queueActive || snapshot.isInstallingAny

        binding.setupOverlay.tvSetupHeaderSummary.text = when {
            snapshot.setupComplete -> "Setup selesai · ${snapshot.completedCount}/${snapshot.totalRequiredCount} wajib tervalidasi · Java ${compat.requiredJavaMajor}"
            snapshot.pausedOffline -> "Ditunda (Menunggu koneksi) · ${snapshot.completedCount}/${snapshot.totalRequiredCount} selesai · ${snapshot.remainingCount} tersisa"
            queueBusy -> "Memproses antrean · Selesai: ${snapshot.completedCount} · Tersisa: ${snapshot.remainingCount} · Gagal: ${snapshot.failedCount}"
            else -> "${snapshot.completedCount}/${snapshot.totalRequiredCount} wajib terpasang · Tersisa: ${snapshot.remainingCount} · Java ${compat.requiredJavaMajor}"
        }

        val onlineText = if (compat.internetConnected) "Terhubung" else "Offline"
        binding.setupOverlay.tvSetupCompatInfo.text =
            "ABI: ${compat.selectedAbi} · Android ${compat.androidVersion} (API ${compat.sdkInt})\n" +
            "CPU: ${compat.cpuArch} · Bebas: ${formatBytesCompact(compat.freeStorageBytes)}\n" +
            "Koneksi: $onlineText"

        val anyFailedCount = snapshot.components.count { it.status == RealSetupStatus.FAILED }
        if (!compat.catalogError.isNullOrBlank()) {
            binding.setupOverlay.tvSetupErrorBanner.visibility = View.VISIBLE
            binding.setupOverlay.tvSetupErrorBanner.text = compat.catalogError
        } else if (!compat.enoughStorage) {
            binding.setupOverlay.tvSetupErrorBanner.visibility = View.VISIBLE
            binding.setupOverlay.tvSetupErrorBanner.text = "Ruang penyimpanan hampir penuh untuk komponen wajib."
        } else if (snapshot.failedCount > 0 && !queueBusy) {
            binding.setupOverlay.tvSetupErrorBanner.visibility = View.VISIBLE
            binding.setupOverlay.tvSetupErrorBanner.text = "${snapshot.failedCount} komponen wajib gagal atau tidak kompatibel. Tekan Coba lagi pada komponen gagal."
        } else if (anyFailedCount > 0 && !queueBusy) {
            binding.setupOverlay.tvSetupErrorBanner.visibility = View.VISIBLE
            binding.setupOverlay.tvSetupErrorBanner.text = "$anyFailedCount komponen gagal dipasang. Lihat pesan error pada kartu komponen lalu tekan Coba lagi."
        } else {
            binding.setupOverlay.tvSetupErrorBanner.visibility = View.GONE
        }

        val queueStatusTv = binding.setupOverlay.tvSetupQueueStatus
        if (queueBusy && !snapshot.activeComponentName.isNullOrBlank()) {
            queueStatusTv.visibility = View.VISIBLE
            val phase = snapshot.activePhaseLabel ?: "Memproses"
            queueStatusTv.text = "${snapshot.activeComponentName} · $phase"
            queueStatusTv.setTextColor(Color.parseColor("#FFB000"))
        } else if (snapshot.pausedOffline) {
            queueStatusTv.visibility = View.VISIBLE
            queueStatusTv.text = "Koneksi terputus — otomatis dilanjutkan saat online"
            queueStatusTv.setTextColor(Color.parseColor("#FFD27A"))
        } else if (snapshot.setupComplete) {
            queueStatusTv.visibility = View.VISIBLE
            queueStatusTv.text = "Setup selesai — seluruh komponen wajib tervalidasi"
            queueStatusTv.setTextColor(Color.parseColor("#8EF29B"))
        } else {
            queueStatusTv.visibility = View.GONE
        }

        binding.setupOverlay.pbSetupTotal.progress = snapshot.overallProgressPct
        binding.setupOverlay.tvSetupTotalLabel.text = when {
            snapshot.setupComplete -> "100% · Selesai ${snapshot.completedCount}/${snapshot.totalRequiredCount} wajib"
            queueBusy -> "${snapshot.overallProgressPct}% · ${formatBytesCompact(snapshot.totalBytesDownloaded)} / ${formatBytesCompact(snapshot.totalBytesExpected)} · Selesai ${snapshot.completedCount}/${snapshot.totalRequiredCount}"
            snapshot.pausedOffline -> "Ditunda · Selesai ${snapshot.completedCount} · Tersisa ${snapshot.remainingCount}"
            else -> "Selesai: ${snapshot.completedCount} · Tersisa: ${snapshot.remainingCount} · Gagal: ${snapshot.failedCount}"
        }

        // Disable Instal semua while queue runs to prevent duplicate launches.
        binding.setupOverlay.btnSetupInstallRequired.text = when {
            queueBusy -> "Memproses…"
            snapshot.pausedOffline -> "Lanjutkan"
            snapshot.failedCount > 0 -> "Instal / Coba lagi"
            else -> "Instal semua"
        }
        binding.setupOverlay.btnSetupInstallRequired.isEnabled = !queueBusy && !snapshot.setupComplete
        binding.setupOverlay.btnSetupInstallRequired.alpha = if (!queueBusy && !snapshot.setupComplete) 1f else 0.55f

        binding.setupOverlay.btnSetupCancelQueue.visibility = if (queueBusy || snapshot.pausedOffline) View.VISIBLE else View.GONE
        binding.setupOverlay.btnSetupRecheck.isEnabled = !queueBusy

        binding.setupOverlay.btnSetupInstallAll.isEnabled = snapshot.setupComplete
        binding.setupOverlay.btnSetupInstallAll.alpha = if (snapshot.setupComplete) 1f else 0.45f
        binding.setupOverlay.btnSetupInstallAll.text = getString(R.string.xora_setup_enter)

        val container = binding.setupOverlay.setupPartsContainer
        container.removeAllViews()
        var rowIdx = 0
        while (rowIdx < snapshot.components.size) {
            val row = LinearLayout(this).apply {
                orientation = LinearLayout.HORIZONTAL
                layoutParams = LinearLayout.LayoutParams(
                    LinearLayout.LayoutParams.MATCH_PARENT,
                    LinearLayout.LayoutParams.WRAP_CONTENT
                ).apply {
                    if (rowIdx > 0) topMargin = (8f * dp).toInt()
                }
            }
            for (col in 0..1) {
                val idx = rowIdx + col
                if (idx >= snapshot.components.size) {
                    val spacer = View(this).apply {
                        layoutParams = LinearLayout.LayoutParams(0, 1, 1f).apply {
                            marginStart = (4f * dp).toInt()
                        }
                    }
                    row.addView(spacer)
                    break
                }
                val comp = snapshot.components[idx]
                row.addView(buildRealSetupCard(comp, col, dp))
            }
            container.addView(row)
            rowIdx += 2
        }
    }

    private fun buildRealSetupCard(comp: SetupComponentState, col: Int, dp: Float): LinearLayout {
        val isOk = comp.status == RealSetupStatus.INSTALLED
        val isFailed = comp.status == RealSetupStatus.FAILED
        val isIncompatible = comp.status == RealSetupStatus.INCOMPATIBLE
        val isQueued = comp.status == RealSetupStatus.QUEUED
        val isPausedOffline = comp.status == RealSetupStatus.PAUSED_OFFLINE
        val isActive = comp.status in setOf(
            RealSetupStatus.DOWNLOADING,
            RealSetupStatus.RETRYING,
            RealSetupStatus.DOWNLOAD_COMPLETE,
            RealSetupStatus.VERIFYING,
            RealSetupStatus.EXTRACTING,
            RealSetupStatus.VALIDATING_RUNTIME,
            RealSetupStatus.TESTING_JVM,
            RealSetupStatus.INSTALLING
        )

        val card = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setBackgroundResource(if (isOk) R.drawable.bg_xora_part_ok else R.drawable.bg_xora_part)
            layoutParams = LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f).apply {
                if (col == 0) marginEnd = (4f * dp).toInt() else marginStart = (4f * dp).toInt()
            }
        }

        val body = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding((10f * dp).toInt(), (8f * dp).toInt(), (10f * dp).toInt(), (6f * dp).toInt())
        }

        val headerRow = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
        }

        val titleCol = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            layoutParams = LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f)
        }

        val reqTag = if (comp.required) " · WAJIB" else " · OPSIONAL"
        val title = TextView(this).apply {
            text = "${comp.name}${if (isOk) " ✓" else ""}"
            setTextColor(Color.WHITE)
            textSize = 12f
            setTypeface(null, Typeface.BOLD)
            maxLines = 1
        }
        val sub = TextView(this).apply {
            text = "${comp.version}$reqTag"
            setTextColor(Color.parseColor("#B8FFFFFF"))
            textSize = 9.5f
            maxLines = 1
        }
        titleCol.addView(title)
        titleCol.addView(sub)
        headerRow.addView(titleCol)

        val isJavaCard = comp.id in setOf("java8", "java17", "java21", "java25")
        if (!isOk && !isIncompatible) {
            val actionBtn = Button(this).apply {
                text = when {
                    isActive -> "Batal"
                    isQueued -> "Menunggu"
                    isPausedOffline -> "Tunggu"
                    isFailed -> "Coba lagi"
                    comp.status == RealSetupStatus.UPDATE_AVAILABLE -> "Perbarui"
                    else -> "Instal"
                }
                textSize = 9.5f
                isAllCaps = false
                setTextColor(Color.WHITE)
                setBackgroundResource(if (isActive || isFailed || isQueued || isPausedOffline) R.drawable.bg_xora_part else R.drawable.bg_mc_play_btn)
                isEnabled = isActive || (!isQueued && !isPausedOffline && comp.compatible)
                setPadding((8f * dp).toInt(), 0, (8f * dp).toInt(), 0)
                minWidth = 0
                minimumWidth = 0
                layoutParams = LinearLayout.LayoutParams(
                    LinearLayout.LayoutParams.WRAP_CONTENT,
                    (28f * dp).toInt()
                )
                setOnClickListener {
                    when {
                        isActive -> realSetupManager.cancelComponent(comp.id)
                        isFailed -> startRetrySingleComponent(comp.id)
                        else -> startInstallSingleComponent(comp.id)
                    }
                }
            }
            headerRow.addView(actionBtn)
        } else if (isIncompatible) {
            val badge = TextView(this).apply {
                text = "N/A"
                setTextColor(Color.parseColor("#FFB4B4"))
                textSize = 9f
                setTypeface(null, Typeface.BOLD)
            }
            headerRow.addView(badge)
        } else if (isJavaCard) {
            val testBtn = Button(this).apply {
                text = "Tes"
                textSize = 9f
                isAllCaps = false
                setTextColor(Color.WHITE)
                setBackgroundResource(R.drawable.bg_xora_part)
                setPadding((8f * dp).toInt(), 0, (8f * dp).toInt(), 0)
                minWidth = 0
                minimumWidth = 0
                layoutParams = LinearLayout.LayoutParams(
                    LinearLayout.LayoutParams.WRAP_CONTENT,
                    (26f * dp).toInt()
                )
                setOnClickListener { startTestJavaRuntime(comp.id) }
            }
            headerRow.addView(testBtn)
        }

        body.addView(headerRow)

        val sizeLabel = if (comp.totalBytes > 0L) formatBytesCompact(comp.totalBytes) else "Otomatis"
        val attemptTag = if (comp.attempt > 1) " (${comp.attempt}/${comp.maxAttempts})" else ""
        val progressDetail = when {
            comp.status == RealSetupStatus.DOWNLOADING || comp.status == RealSetupStatus.RETRYING -> {
                val spd = if (comp.speedBytesPerSec > 0L) " · ${formatBytesCompact(comp.speedBytesPerSec)}/d" else ""
                val eta = comp.etaSeconds?.let { " · ±${it}d" } ?: ""
                "${comp.status.label}$attemptTag ${comp.progressPct}% (${formatBytesCompact(comp.downloadedBytes)}/$sizeLabel)$spd$eta"
            }
            comp.status == RealSetupStatus.DOWNLOAD_COMPLETE -> {
                "Download selesai · $sizeLabel · Mempersiapkan validasi"
            }
            comp.status == RealSetupStatus.EXTRACTING -> {
                val filesTag = if (comp.extractedFiles > 0) " · ${comp.extractedFiles} file" else ""
                "Mengekstrak ${comp.extractionPct}%$filesTag"
            }
            comp.status == RealSetupStatus.VALIDATING_RUNTIME -> {
                comp.validationNote?.takeIf { it.isNotBlank() } ?: "Memvalidasi runtime…"
            }
            comp.status == RealSetupStatus.TESTING_JVM -> {
                comp.validationNote?.takeIf { it.isNotBlank() } ?: "Menguji JVM…"
            }
            isActive -> comp.validationNote?.takeIf { it.isNotBlank() } ?: "${comp.status.label}$attemptTag…"
            isQueued -> if (comp.queueIndex >= 0) "Menunggu (#${comp.queueIndex + 1})" else "Menunggu"
            isPausedOffline -> "Menunggu koneksi"
            isOk -> "Terpasang · $sizeLabel${if (comp.checksumVerified) " · Verifikasi OK" else ""}"
            isIncompatible -> "Tidak kompatibel"
            else -> "${comp.status.label} · $sizeLabel"
        }

        val statusTv = TextView(this).apply {
            text = progressDetail
            setTextColor(
                when {
                    isOk -> Color.parseColor("#8EF29B")
                    isFailed || isIncompatible -> Color.parseColor("#FF9E9E")
                    isActive -> Color.parseColor("#FFB000")
                    isQueued || isPausedOffline -> Color.parseColor("#FFD27A")
                    else -> Color.parseColor("#CCFFFFFF")
                }
            )
            textSize = 9.5f
            maxLines = 2
            setPadding(0, (3f * dp).toInt(), 0, 0)
        }
        body.addView(statusTv)

        if (isJavaCard && (comp.status == RealSetupStatus.EXTRACTING || comp.status == RealSetupStatus.VALIDATING_RUNTIME || comp.status == RealSetupStatus.TESTING_JVM)) {
            val extractLabel = TextView(this).apply {
                text = when (comp.status) {
                    RealSetupStatus.EXTRACTING -> "Unduhan: 100% ($sizeLabel) · Ekstraksi: ${comp.extractionPct}%"
                    RealSetupStatus.VALIDATING_RUNTIME -> "Unduhan: 100% · Ekstraksi: 100% (${comp.extractedFiles} file) · Validasi"
                    else -> "Unduhan: 100% · Ekstraksi: 100% · Uji JVM"
                }
                setTextColor(Color.parseColor("#B8FFFFFF"))
                textSize = 8.5f
                maxLines = 1
                setPadding(0, (2f * dp).toInt(), 0, 0)
            }
            body.addView(extractLabel)
        }

        if (!comp.error.isNullOrBlank()) {
            val errTv = TextView(this).apply {
                text = comp.error
                setTextColor(Color.parseColor("#FFB4B4"))
                textSize = 9f
                maxLines = 5
            }
            body.addView(errTv)
        } else if (isOk && !comp.runtimeTestNote.isNullOrBlank()) {
            val noteTv = TextView(this).apply {
                text = comp.runtimeTestNote
                setTextColor(Color.parseColor("#99FFFFFF"))
                textSize = 8.5f
                maxLines = 2
            }
            body.addView(noteTv)
        }

        val showExtractionProgress = isJavaCard && comp.status == RealSetupStatus.EXTRACTING
        val bar = ProgressBar(this, null, android.R.attr.progressBarStyleHorizontal).apply {
            max = 100
            progress = if (showExtractionProgress) comp.extractionPct else comp.progressPct
            isIndeterminate = comp.status in setOf(
                RealSetupStatus.VERIFYING,
                RealSetupStatus.VALIDATING_RUNTIME,
                RealSetupStatus.TESTING_JVM,
                RealSetupStatus.INSTALLING
            )
            progressDrawable = getDrawable(R.drawable.bg_progress_amber)
            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                (4f * dp).toInt()
            )
        }

        card.addView(body)
        card.addView(bar)
        return card
    }

    private fun maybeRequestPostNotifications() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            runCatching {
                notifPermissionLauncher.launch(android.Manifest.permission.POST_NOTIFICATIONS)
            }
        }
    }

    private fun startInstallSingleComponent(componentId: String) {
        maybeRequestPostNotifications()
        SetupDownloadService.startInstallSingle(this, componentId, selectedVersionId)
        showToast("Ditambahkan ke antrean instalasi…")
    }

    private fun startRetrySingleComponent(componentId: String) {
        maybeRequestPostNotifications()
        SetupDownloadService.startRetryComponent(this, componentId, selectedVersionId)
        showToast("Mengulang instalasi komponen…")
    }

    private fun startTestJavaRuntime(componentId: String) {
        lifecycleScope.launch(Dispatchers.IO) {
            runCatching {
                realSetupManager.testRuntime(componentId, selectedVersionId) { snap ->
                    runOnUiThread { renderSetupSnapshot(snap) }
                }
            }.onSuccess { result ->
                runOnUiThread {
                    val msg = if (result.optBoolean("ok", false)) {
                        result.optString("summary").ifBlank { "Runtime OK" }
                    } else {
                        result.optString("error").ifBlank { "Pengujian JVM gagal" }
                    }
                    showToast(msg)
                }
            }.onFailure { err ->
                runOnUiThread {
                    showToast(err.message ?: "Gagal menguji runtime Java.")
                }
            }
        }
    }

    private fun startInstallAllRequired() {
        if (queueManager.isRunning()) {
            showToast("Antrean sedang berjalan.")
            return
        }
        maybeRequestPostNotifications()
        if (latestSetupSnapshot?.compatibility?.internetConnected == false) {
            showToast("Koneksi belum tersedia — antrean disimpan & otomatis berjalan saat online.")
        } else {
            showToast("Memulai antrean instalasi seluruh komponen wajib…")
        }
        SetupDownloadService.startInstallAll(this, selectedVersionId)
    }

    private fun cancelSetupQueue() {
        SetupDownloadService.cancelAll(this)
        showToast("Antrean instalasi dibatalkan.")
    }

    private fun enterLauncherFromSetup() {
        if (!setupReady || latestSetupSnapshot?.isInstallingAny == true) {
            showToast("Pasang seluruh komponen wajib terlebih dahulu.")
            return
        }
        binding.setupOverlay.root.animate()
            .alpha(0f)
            .scaleX(1.04f)
            .scaleY(1.04f)
            .setDuration(if (isReducedMotion()) 0L else 360L)
            .withEndAction {
                binding.setupOverlay.root.visibility = View.GONE
                binding.setupOverlay.root.scaleX = 1f
                binding.setupOverlay.root.scaleY = 1f
                binding.setupOverlay.root.alpha = 1f
                playHomeIntroAnimation()
                maybePromptInitialPermissions()
            }
            .start()
    }

    private fun updatePermissionsSummaryUi() {
        binding.dashContent.tvPermissionsSummary.text = LauncherPermissions.statusSummary(this)
    }

    private fun maybePromptInitialPermissions() {
        if (startupPermissionPromptChecked) return
        startupPermissionPromptChecked = true
        if (LauncherPermissions.hasAllCorePermissions(this)) return
        requestStorageAndMicPermissions(forceAllFilesPrompt = true)
    }

    private fun requestStorageAndMicPermissions(forceAllFilesPrompt: Boolean) {
        val needed = LauncherPermissions.runtimePermissionsToRequest(this, includeNotifications = true)
        val needAllFiles = Build.VERSION.SDK_INT >= Build.VERSION_CODES.R && !LauncherPermissions.hasAllFilesAccess()
        if (needed.isNotEmpty()) {
            pendingAllFilesPromptAfterRuntimePerms = forceAllFilesPrompt && needAllFiles
            runCatching { corePermissionsLauncher.launch(needed) }
                .onFailure {
                    if (needAllFiles) showAllFilesAccessDialog()
                }
        } else if (needAllFiles) {
            showAllFilesAccessDialog()
        } else {
            updatePermissionsSummaryUi()
            showToast("Semua izin mikrofon & penyimpanan sudah aktif")
        }
    }

    private fun showAllFilesAccessDialog() {
        if (isFinishing || isDestroyed) return
        AlertDialog.Builder(this)
            .setTitle("Izin Akses Penyimpanan")
            .setMessage(
                "Nexora Launcher memerlukan izin penyimpanan untuk mengelola folder .minecraft, " +
                    "control_layouts, logs, mod, resourcepack, serta file mod voice chat."
            )
            .setCancelable(false)
            .setPositiveButton("Izinkan") { _, _ ->
                runCatching {
                    allFilesAccessLauncher.launch(LauncherPermissions.buildAllFilesAccessIntent(this))
                }.recoverCatching {
                    allFilesAccessLauncher.launch(LauncherPermissions.buildAllFilesAccessFallbackIntent())
                }.onFailure {
                    runCatching {
                        startActivity(LauncherPermissions.buildAppDetailsIntent(this))
                    }
                }
            }
            .setNegativeButton("Tolak") { _, _ ->
                updatePermissionsSummaryUi()
                showToast("Izin penyimpanan ditolak")
            }
            .show()
    }

    private fun isReducedMotion(): Boolean {
        return runCatching {
            Settings.Global.getFloat(
                contentResolver,
                Settings.Global.ANIMATOR_DURATION_SCALE,
                1f
            ) == 0f
        }.getOrDefault(false)
    }

    private fun playHomeIntroAnimation() {
        if (isReducedMotion()) return
        val dp = resources.displayMetrics.density
        binding.ivBannerArt.scaleX = 1.08f
        binding.ivBannerArt.scaleY = 1.08f
        binding.ivBannerArt.animate()
            .scaleX(1f)
            .scaleY(1f)
            .setDuration(1100L)
            .setInterpolator(PathInterpolator(0.2f, 0.7f, 0.2f, 1f))
            .start()

        val targets = listOf(
            binding.xoraBrandHeader to 120L,
            binding.chipAccount to 240L,
            binding.btnGear to 310L,
            binding.mcCapsule to 400L,
            binding.tagXoraVersion to 520L,
            binding.tagMcVersion to 520L
        )
        targets.forEach { (view, delayMs) ->
            view.alpha = 0f
            view.translationY = 22f * dp
            view.animate()
                .alpha(1f)
                .translationY(0f)
                .setStartDelay(delayMs)
                .setDuration(680L)
                .setInterpolator(PathInterpolator(0.16f, 1f, 0.3f, 1f))
                .start()
        }
    }

    private fun animateMenuButtonsStaggered() {
        if (isReducedMotion()) return
        val dp = resources.displayMetrics.density
        val container = binding.panelMenuButtons
        var idx = 0
        for (i in 0 until container.childCount) {
            val child = container.getChildAt(i)
            if (child is Button || child.id == R.id.btnPanelPlay) {
                child.alpha = 0f
                child.translationX = 24f * dp
                child.scaleX = 0.94f
                child.scaleY = 0.94f
                child.animate()
                    .alpha(1f)
                    .translationX(0f)
                    .scaleX(1f)
                    .scaleY(1f)
                    .setStartDelay(120L + minOf(idx, 6) * 55L)
                    .setDuration(420L)
                    .setInterpolator(PathInterpolator(0.2f, 0.9f, 0.25f, 1.15f))
                    .start()
                idx++
            }
        }
    }

    private fun animateAccDrawerItems() {
        if (isReducedMotion()) return
        val dp = resources.displayMetrics.density
        val container = when (accSubView) {
            AccSubView.MENU -> binding.accDrawer.accMenuContainer
            AccSubView.CHAR -> binding.accDrawer.accViewChar
            AccSubView.TASK -> binding.accDrawer.accTasksContainer
        }
        for (i in 0 until minOf(container.childCount, 6)) {
            val child = container.getChildAt(i)
            child.alpha = 0f
            child.translationX = -26f * dp
            child.animate()
                .alpha(1f)
                .translationX(0f)
                .setStartDelay(80L + i * 55L)
                .setDuration(400L)
                .setInterpolator(PathInterpolator(0.2f, 0.9f, 0.25f, 1.12f))
                .start()
        }
    }

    private fun enableImmersiveFullscreen() {
        WindowCompat.setDecorFitsSystemWindows(window, false)
        val controller = WindowInsetsControllerCompat(window, window.decorView)
        controller.systemBarsBehavior =
            WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
        controller.hide(WindowInsetsCompat.Type.systemBars())
    }

    private fun loadLocalPreferences() {
        val abi = JavaCoreEngine.targetAbi()
        val defaultRam = if (abi == "armeabi-v7a") 1024 else 2048
        val defaultRuntime = if (abi == "armeabi-v7a") "internal-17" else "internal-21"
        currentRamMb = prefs.getInt(KEY_RAM_MB, defaultRam)
        currentResolutionW = prefs.getInt(KEY_RES_W, 1280)
        currentResolutionH = prefs.getInt(KEY_RES_H, 720)
        selectedVersionId = prefs.getString(KEY_SELECTED_VERSION, "") ?: ""

        val savedRuntime = prefs.getString(KEY_RUNTIME_ID, defaultRuntime) ?: defaultRuntime
        viewModel.selectRuntime(savedRuntime)

        val showWelcome = prefs.getBoolean(KEY_SHOW_WELCOME, true)
        binding.welcomeOverlay.cbSkipWelcome.isChecked = !showWelcome
        binding.dashContent.cbShowWelcome.isChecked = showWelcome
        binding.dashContent.cbLauncherWelcome.isChecked = showWelcome
        val touchOverlay = prefs.getBoolean(KEY_TOUCH_OVERLAY, true)
        binding.dashContent.cbTouchOverlay.isChecked = touchOverlay
        binding.dashContent.cbLauncherTouchOverlay.isChecked = touchOverlay
        binding.dashContent.cbAllowJava25.isChecked = prefs.getBoolean("allow_experimental_java25", false)
        binding.dashContent.cbFullscreenLaunch.isChecked = prefs.getBoolean(KEY_FULLSCREEN, true)
        binding.dashContent.cbHideLauncherOnPlay.isChecked = prefs.getBoolean("hide_launcher_on_play", true)
        binding.dashContent.cbKeepJvmAlive.isChecked = prefs.getBoolean("keep_jvm_alive", true)
        binding.dashContent.etJvmArgs.setText(prefs.getString(KEY_JVM_ARGS, "") ?: "")
        currentLanguage = prefs.getString(KEY_LANGUAGE, "id") ?: "id"
        syncLanguageButtonsUi()
        accentColorHex = prefs.getString("ui_accent_color", "#E85D00") ?: "#E85D00"
        blurPxValue = prefs.getInt("ui_blur_px", 16).coerceIn(0, 36)
        animSpeedValue = prefs.getString("ui_anim_speed", "normal") ?: "normal"
        bannerIdValue = prefs.getString("ui_banner_id", "default") ?: "default"
        syncBlurUi(blurPxValue)
        binding.dashContent.tvStatAbi.text = abi
        val aboutText = "Xora UI v2 · Engine ${JavaCoreEngine.ENGINE_VERSION} · $abi · com.nexora.launcher"
        binding.dashContent.tvAboutMeta.text = aboutText
        binding.dashContent.tvGoptAboutMeta.text = "Package ID: com.nexora.launcher · ABI: $abi · Engine ${JavaCoreEngine.ENGINE_VERSION}"
        binding.welcomeOverlay.tvWelcomeAbiFooter.text = "${abi.uppercase(Locale.US)} · Xora v1.0"

        val maxRamMb = if (abi == "armeabi-v7a") 1536 else 8192
        val maxSteps = ((maxRamMb - 256) / 128).coerceAtLeast(1)
        binding.dashContent.seekRamMb.max = maxSteps
        val progress = ((currentRamMb.coerceIn(256, maxRamMb) - 256) / 128).coerceIn(0, maxSteps)
        binding.dashContent.seekRamMb.progress = progress
        syncRamLabels(abi, maxRamMb)
        syncRuntimeHintLabel(savedRuntime)
        updateResolutionStyles()
        syncAccountPrefButtons()
        populateAccentSwatches()
        populateBannerChoices()
        populateJavaRuntimeCards()
        populateGamepadMappings()
        if (!kontrolInitialized) {
            kontrolInitialized = true
            populateKontrolSettings()
        }

        val savedChipName = prefs.getString(KEY_CHIP_USERNAME, "Player") ?: "Player"
        updateChipUsername(savedChipName)
        refreshStorageSummary()
        updatePermissionsSummaryUi()
    }

    private fun refreshStorageSummary() {
        val app = application as NexoraApplication
        lifecycleScope.launch {
            val (baseBytes, cacheBytes) = withContext(Dispatchers.IO) {
                Pair(computeDirSize(app.storageManager.baseDir), computeDirSize(app.storageManager.cacheDir))
            }
            binding.dashContent.tvStorageSummary.text =
                "Data: ${formatBytesCompact(baseBytes)} · Cache: ${formatBytesCompact(cacheBytes)}"
        }
    }

    private fun computeDirSize(dir: File): Long = computeDirSizeSafe(dir, maxDepth = 5, currentDepth = 0)

    private fun computeDirSizeSafe(dir: File, maxDepth: Int, currentDepth: Int): Long {
        if (currentDepth > maxDepth) return 0L
        return try {
            if (!dir.exists()) return 0L
            if (dir.isFile) return dir.length()
            val children: Array<File> = dir.listFiles() ?: return 0L
            var total = 0L
            for (child: File in children) {
                total += try {
                    if (child.isFile) child.length()
                    else if (child.isDirectory) computeDirSizeSafe(child, maxDepth, currentDepth + 1)
                    else 0L
                } catch (_: SecurityException) {
                    0L
                } catch (_: java.io.IOException) {
                    0L
                }
            }
            total
        } catch (_: SecurityException) {
            0L
        } catch (_: java.io.IOException) {
            0L
        }
    }

    private fun loadSavedCustomSkin(app: NexoraApplication) {
        lifecycleScope.launch {
            val bmp: Bitmap? = withContext(Dispatchers.IO) {
                val savedFile = File(app.storageManager.internalDataDir, "accounts/custom_skin.png")
                if (!savedFile.exists()) return@withContext null
                runCatching<Bitmap?> {
                    val opts = BitmapFactory.Options().apply {
                        inScaled = false
                        inPreferredConfig = Bitmap.Config.ARGB_8888
                    }
                    BitmapFactory.decodeFile(savedFile.absolutePath, opts)
                }.getOrNull()
            }
            if (bmp != null) {
                binding.accDrawer.xoraSkinPreview.setSkinBitmap(bmp)
                binding.accDrawer.btnAccResetSkin.visibility = View.VISIBLE
            } else {
                binding.accDrawer.btnAccResetSkin.visibility = View.GONE
            }
        }
    }

    private fun updateChipUsername(name: String) {
        val clean = name.trim().ifBlank { "Player" }
        binding.tvChipUsername.text = clean
        binding.tvChipAvatar.text = clean.first().uppercaseChar().toString()
        binding.accDrawer.etAccUsername.setText(clean)
    }

    private fun runLoadingSequence(app: NexoraApplication) {
        lifecycleScope.launch {
            updateLoading(18, "Memuat pengaturan launcher...")
            delay(160)

            val (instances, activeAcct, rendererNames) = withContext(Dispatchers.IO) {
                val instMgr = JavaInstanceManager(File(app.storageManager.internalDataDir, "instances"))
                val insts = runCatching { instMgr.listInstances() }.getOrDefault(emptyList())
                val acct = runCatching {
                    val raw = JavaCoreEngine.getActiveAccount()
                    if (raw == "null") null else JSONObject(raw)
                }.getOrNull()
                val renderers = runCatching {
                    val arr = JSONObject(JavaCoreEngine.listRendererCatalog()).optJSONArray("renderers") ?: JSONArray()
                    (0 until arr.length()).map { i ->
                        val o = arr.getJSONObject(i)
                        Pair(o.optString("id"), "${o.optString("name")}${if (o.optBoolean("installed")) " · Installed" else ""}")
                    }
                }.getOrDefault(emptyList())
                Triple(insts, acct, renderers)
            }

            updateLoading(52, "Memeriksa akun Microsoft & Offline...")
            installedInstances = instances
            installedVersionIds = withContext(Dispatchers.IO) {
                runCatching {
                    val arr = JSONObject(VersionManager().listInstalledVersions()).optJSONArray("installed") ?: JSONArray()
                    (0 until arr.length()).mapNotNull { idx ->
                        arr.optJSONObject(idx)?.optString("versionId")?.takeIf { it.isNotBlank() }
                    }.toSet()
                }.getOrDefault(emptySet())
            }
            selectedInstance = instances.firstOrNull { it.versionId == selectedVersionId } ?: instances.firstOrNull()
            if (selectedInstance != null) {
                selectedVersionId = selectedInstance!!.versionId
            }
            updateContentTabCounts()

            if (rendererNames.isNotEmpty()) {
                rendererIds = rendererNames.map { it.first }
                val labels = rendererNames.map { it.second }
                suppressSpinnerCallbacks = true
                val adapter = object : ArrayAdapter<String>(this@MainActivity, android.R.layout.simple_spinner_item, labels) {
                    override fun getDropDownView(position: Int, convertView: View?, parent: android.view.ViewGroup): View {
                        val v = super.getDropDownView(position, convertView, parent)
                        (v as? TextView)?.setTextColor(Color.WHITE)
                        v.setBackgroundColor(Color.parseColor("#18151C"))
                        return v
                    }
                }
                adapter.setDropDownViewResource(android.R.layout.simple_spinner_dropdown_item)
                binding.dashContent.spinnerRenderer.adapter = adapter
                val savedRenderer = prefs.getString(KEY_RENDERER_ID, "gl4es") ?: "gl4es"
                val idx = rendererIds.indexOf(savedRenderer).coerceAtLeast(0)
                binding.dashContent.spinnerRenderer.setSelection(idx)
                binding.dashContent.tvSelectedRendererHint.text = "Dipilih: ${labels.getOrElse(idx) { savedRenderer }}"
            }
            suppressSpinnerCallbacks = false

            delay(180)
            updateLoading(78, "Memindai instance & backend grafis...")
            updateAccountSummaryViews(activeAcct)
            if (activeAcct != null) {
                val uname = activeAcct.optString("username").takeIf { it.isNotBlank() }
                if (uname != null) updateChipUsername(uname)
            }
            updateCapsuleTexts()
            updateDashboardMetrics()
            refreshWelcomeMeta(activeAcct)

            delay(200)
            updateLoading(100, "Siap.")
            delay(220)

            val setupSnapshot = runCatching {
                withContext(Dispatchers.IO) {
                    queueManager.refreshSnapshot(mcVersion = selectedVersionId, forceRefreshCatalog = false)
                }
            }.getOrNull()

            if (queueManager.hasPendingPersistedQueue() && !queueManager.isRunning()) {
                SetupDownloadService.resumePendingIfAny(this@MainActivity)
            }

            if (setupSnapshot == null || !setupSnapshot.setupComplete) {
                binding.setupOverlay.root.alpha = 1f
                binding.setupOverlay.root.visibility = View.VISIBLE
                if (setupSnapshot != null) {
                    renderSetupSnapshot(setupSnapshot)
                } else {
                    refreshRealSetup(forceRefresh = true)
                }
            } else {
                setupReady = true
                latestSetupSnapshot = setupSnapshot
                val showWelcome = prefs.getBoolean(KEY_SHOW_WELCOME, false)
                if (showWelcome) {
                    binding.welcomeOverlay.root.alpha = 0f
                    binding.welcomeOverlay.root.visibility = View.VISIBLE
                    binding.welcomeOverlay.root.animate().alpha(1f).setDuration(240).start()
                }
            }

            maybePromptInitialPermissions()

            binding.loadingOverlay.root.animate()
                .alpha(0f)
                .setDuration(280)
                .withEndAction {
                    binding.loadingOverlay.root.visibility = View.GONE
                }
                .start()

            loadMojangReleasesInBackground()
        }
    }

    private fun updateLoading(pct: Int, status: String) {
        binding.loadingOverlay.loadingProgressBar.progress = pct
        binding.loadingOverlay.tvLoadingPercent.text = "$pct%"
        binding.loadingOverlay.tvLoadingStatusText.text = status
    }

    private fun refreshWelcomeMeta(activeAcct: JSONObject?) {
        val acctName = activeAcct?.optString("username")?.takeIf { it.isNotBlank() } ?: "Belum login"
        binding.welcomeOverlay.tvWelcomeMeta.text = "${installedInstances.size} instance · $acctName"
    }

    private fun setupSpinners() {
        val runtimeLabels = listOf(
            "Java 8 (internal-8) · MC ≤1.16.5",
            "Java 17 (internal-17) · MC 1.17–1.20.4",
            "Java 21 (internal-21) · MC 1.20.5–1.21.4",
            "Java 25 (internal-25) · Eksperimental"
        )
        val rtAdapter = object : ArrayAdapter<String>(this, android.R.layout.simple_spinner_item, runtimeLabels) {
            override fun getDropDownView(position: Int, convertView: View?, parent: android.view.ViewGroup): View {
                val v = super.getDropDownView(position, convertView, parent)
                (v as? TextView)?.setTextColor(Color.WHITE)
                v.setBackgroundColor(Color.parseColor("#18151C"))
                return v
            }
        }
        rtAdapter.setDropDownViewResource(android.R.layout.simple_spinner_dropdown_item)
        binding.dashContent.spinnerRuntime.adapter = rtAdapter

        val savedRt = prefs.getString(KEY_RUNTIME_ID, "internal-21") ?: "internal-21"
        binding.dashContent.spinnerRuntime.setSelection(runtimeIds.indexOf(savedRt).coerceAtLeast(2))

        binding.dashContent.spinnerRuntime.onItemSelectedListener = object : AdapterView.OnItemSelectedListener {
            override fun onItemSelected(parent: AdapterView<*>?, view: View?, position: Int, id: Long) {
                (view as? TextView)?.setTextColor(Color.WHITE)
                if (suppressSpinnerCallbacks) return
                val selectedId = runtimeIds.getOrElse(position) { "internal-21" }
                viewModel.selectRuntime(selectedId)
                prefs.edit().putString(KEY_RUNTIME_ID, selectedId).apply()
                syncRuntimeHintLabel(selectedId)
                populateJavaRuntimeCards()
                runCatching {
                    JavaCoreEngine.updateConfig(JSONObject().put("defaultRuntimeId", selectedId).toString())
                }
                showToast("Java Runtime diubah ke $selectedId")
            }

            override fun onNothingSelected(parent: AdapterView<*>?) = Unit
        }

        // Download concurrency spinner
        val concValues = listOf(1, 2, 4, 6, 8)
        val concLabels = concValues.map { "${it}x" }
        val concAdapter = makeDarkSpinnerAdapter(concLabels)
        binding.dashContent.spinnerDownloadConcurrency.adapter = concAdapter
        val savedConc = prefs.getInt("download_concurrency", 4)
        binding.dashContent.spinnerDownloadConcurrency.setSelection(concValues.indexOf(savedConc).coerceAtLeast(2))
        binding.dashContent.spinnerDownloadConcurrency.onItemSelectedListener = object : AdapterView.OnItemSelectedListener {
            override fun onItemSelected(parent: AdapterView<*>?, view: View?, position: Int, id: Long) {
                (view as? TextView)?.setTextColor(Color.WHITE)
                if (suppressSpinnerCallbacks) return
                val v = concValues.getOrElse(position) { 4 }
                prefs.edit().putInt("download_concurrency", v).apply()
                showToast("Unduhan paralel: ${v}x")
            }
            override fun onNothingSelected(parent: AdapterView<*>?) = Unit
        }

        // Launcher language spinner
        val langValues = listOf("id", "en")
        val langLabels = listOf("Bahasa Indonesia", "English")
        binding.dashContent.spinnerLauncherLang.adapter = makeDarkSpinnerAdapter(langLabels)
        binding.dashContent.spinnerLauncherLang.setSelection(if (currentLanguage == "en") 1 else 0)
        binding.dashContent.spinnerLauncherLang.onItemSelectedListener = object : AdapterView.OnItemSelectedListener {
            override fun onItemSelected(parent: AdapterView<*>?, view: View?, position: Int, id: Long) {
                (view as? TextView)?.setTextColor(Color.WHITE)
                if (suppressSpinnerCallbacks) return
                val next = langValues.getOrElse(position) { "id" }
                if (next != currentLanguage) applyLanguageSetting(next)
            }
            override fun onNothingSelected(parent: AdapterView<*>?) = Unit
        }

        // Animation speed spinners (Launcher & Display synced)
        val animKeys = listOf("fast", "normal", "calm", "off")
        val animLabels = listOf("Cepat", "Normal", "Halus", "Mati")
        val animIdx = animKeys.indexOf(animSpeedValue).coerceAtLeast(1)
        binding.dashContent.spinnerLauncherAnim.adapter = makeDarkSpinnerAdapter(animLabels)
        binding.dashContent.spinnerLauncherAnim.setSelection(animIdx)
        binding.dashContent.spinnerDisplayAnim.adapter = makeDarkSpinnerAdapter(animLabels)
        binding.dashContent.spinnerDisplayAnim.setSelection(animIdx)
        val animListener = object : AdapterView.OnItemSelectedListener {
            override fun onItemSelected(parent: AdapterView<*>?, view: View?, position: Int, id: Long) {
                (view as? TextView)?.setTextColor(Color.WHITE)
                if (suppressSpinnerCallbacks) return
                val next = animKeys.getOrElse(position) { "normal" }
                if (next != animSpeedValue) {
                    animSpeedValue = next
                    prefs.edit().putString("ui_anim_speed", next).apply()
                    suppressSpinnerCallbacks = true
                    binding.dashContent.spinnerLauncherAnim.setSelection(position)
                    binding.dashContent.spinnerDisplayAnim.setSelection(position)
                    suppressSpinnerCallbacks = false
                    showToast("Kecepatan animasi: ${animLabels.getOrElse(position) { "Normal" }}")
                }
            }
            override fun onNothingSelected(parent: AdapterView<*>?) = Unit
        }
        binding.dashContent.spinnerLauncherAnim.onItemSelectedListener = animListener
        binding.dashContent.spinnerDisplayAnim.onItemSelectedListener = animListener

        binding.dashContent.spinnerRenderer.onItemSelectedListener = object : AdapterView.OnItemSelectedListener {
            override fun onItemSelected(parent: AdapterView<*>?, view: View?, position: Int, id: Long) {
                (view as? TextView)?.setTextColor(Color.WHITE)
                if (suppressSpinnerCallbacks) return
                val selectedId = rendererIds.getOrElse(position) { "gl4es" }
                prefs.edit().putString(KEY_RENDERER_ID, selectedId).apply()
                runCatching {
                    JavaCoreEngine.updateConfig(JSONObject().put("defaultRendererId", selectedId).toString())
                }
                val selectedLabel = parent?.getItemAtPosition(position)?.toString().orEmpty().ifBlank { selectedId }
                binding.dashContent.tvSelectedRendererHint.text = "Dipilih: $selectedLabel"
                showToast("Renderer diubah ke $selectedLabel")
            }

            override fun onNothingSelected(parent: AdapterView<*>?) = Unit
        }

        binding.dashContent.seekRamMb.setOnSeekBarChangeListener(object : SeekBar.OnSeekBarChangeListener {
            override fun onProgressChanged(seekBar: SeekBar?, progress: Int, fromUser: Boolean) {
                val abi = JavaCoreEngine.targetAbi()
                val maxRamMb = if (abi == "armeabi-v7a") 1536 else 8192
                currentRamMb = (256 + progress * 128).coerceIn(256, maxRamMb)
                syncRamLabels(abi, maxRamMb)
            }

            override fun onStartTrackingTouch(seekBar: SeekBar?) = Unit

            override fun onStopTrackingTouch(seekBar: SeekBar?) {
                prefs.edit().putInt(KEY_RAM_MB, currentRamMb).apply()
                runCatching {
                    JavaCoreEngine.updateConfig(JSONObject().put("maxMemoryMb", currentRamMb).toString())
                }
                showToast("Alokasi RAM disimpan: $currentRamMb MB")
            }
        })

        // Blur sliders (Launcher 0-25, Display 6-36)
        binding.dashContent.seekLauncherBlur.setOnSeekBarChangeListener(object : SeekBar.OnSeekBarChangeListener {
            override fun onProgressChanged(seekBar: SeekBar?, progress: Int, fromUser: Boolean) {
                if (!fromUser) return
                blurPxValue = progress.coerceIn(0, 25)
                syncBlurUi(blurPxValue)
            }
            override fun onStartTrackingTouch(seekBar: SeekBar?) = Unit
            override fun onStopTrackingTouch(seekBar: SeekBar?) {
                prefs.edit().putInt("ui_blur_px", blurPxValue).apply()
            }
        })
        binding.dashContent.seekDisplayBlur.setOnSeekBarChangeListener(object : SeekBar.OnSeekBarChangeListener {
            override fun onProgressChanged(seekBar: SeekBar?, progress: Int, fromUser: Boolean) {
                if (!fromUser) return
                blurPxValue = (6 + progress).coerceIn(6, 36)
                syncBlurUi(blurPxValue)
            }
            override fun onStartTrackingTouch(seekBar: SeekBar?) = Unit
            override fun onStopTrackingTouch(seekBar: SeekBar?) {
                prefs.edit().putInt("ui_blur_px", blurPxValue).apply()
            }
        })
    }

    private fun bindControls(app: NexoraApplication) {
        // Real Siapkan Xora setup overlay controls
        binding.setupOverlay.btnSetupRecheck.setOnClickListener {
            refreshRealSetup(forceRefresh = true)
        }
        binding.setupOverlay.btnSetupInstallRequired.setOnClickListener {
            startInstallAllRequired()
        }
        binding.setupOverlay.btnSetupCancelQueue.setOnClickListener {
            cancelSetupQueue()
        }
        binding.setupOverlay.btnSetupInstallAll.setOnClickListener {
            enterLauncherFromSetup()
        }

        // Welcome Screen
        binding.welcomeOverlay.btnWelcomeMicrosoft.setOnClickListener {
            dismissWelcomeToDash(DashTab.ACCOUNTS)
        }
        binding.welcomeOverlay.btnWelcomeOffline.setOnClickListener {
            dismissWelcomeToDash(DashTab.ACCOUNTS)
        }
        binding.welcomeOverlay.btnWelcomeEnterHome.setOnClickListener {
            dismissWelcomeToHome()
        }
        binding.welcomeOverlay.cbSkipWelcome.setOnCheckedChangeListener { _, isChecked ->
            val showWelcome = !isChecked
            prefs.edit().putBoolean(KEY_SHOW_WELCOME, showWelcome).apply()
            binding.dashContent.cbShowWelcome.isChecked = showWelcome
        }

        // Account Chip & Slide-in Drawer
        binding.chipAccount.setOnClickListener {
            if (stageState == StageState.ACC) {
                setStageState(StageState.HOME)
            } else {
                setAccSubView(AccSubView.MENU)
                setStageState(StageState.ACC)
            }
        }
        binding.accDrawer.btnAccBack.setOnClickListener {
            if (accSubView == AccSubView.MENU) setStageState(StageState.HOME)
            else setAccSubView(AccSubView.MENU)
        }
        binding.accDrawer.btnAccGoChar.setOnClickListener { setAccSubView(AccSubView.CHAR) }
        binding.accDrawer.btnAccGoTask.setOnClickListener {
            refreshDrawerTasks()
            setAccSubView(AccSubView.TASK)
        }
        binding.accDrawer.btnAccOpenFiles.setOnClickListener {
            openMinecraftFileManagerDialog()
        }
        binding.accDrawer.btnAccOpenMultiplayer.setOnClickListener {
            openMultiplayerInfoDialog()
        }
        binding.accDrawer.btnAccOpenVersions.setOnClickListener {
            populateVersionPicker()
            if (mojangReleases.isEmpty()) loadMojangReleasesInBackground(activeVersionFilter)
            setStageState(StageState.VER)
        }
        binding.accDrawer.btnAccImportSkin.setOnClickListener {
            pickSkinLauncher.launch(arrayOf("image/png"))
        }
        binding.accDrawer.btnAccResetSkin.setOnClickListener {
            val savedFile = File(app.storageManager.internalDataDir, "accounts/custom_skin.png")
            if (savedFile.exists()) savedFile.delete()
            binding.accDrawer.xoraSkinPreview.setSkinBitmap(null)
            binding.accDrawer.btnAccResetSkin.visibility = View.GONE
            showToast("Skin dikembalikan ke Steve resmi")
        }
        binding.accDrawer.btnAccApply.setOnClickListener {
            val newName = binding.accDrawer.etAccUsername.text?.toString()?.trim().orEmpty().ifBlank { "Player" }
            prefs.edit().putString(KEY_CHIP_USERNAME, newName).apply()
            updateChipUsername(newName)
            showToast("Akun diterapkan")
            setStageState(StageState.HOME)
        }
        binding.accDrawer.btnAccAddAccount.setOnClickListener {
            openAccountModalChoose()
        }

        // Modal controls
        binding.btnModalMicrosoft.setOnClickListener {
            openAccountModalExternal("Microsoft")
        }
        binding.btnModalEly.setOnClickListener {
            openAccountModalExternal("Ely.by")
        }
        binding.btnModalOffline.setOnClickListener {
            binding.tvModalTitle.text = "Akun offline"
            binding.modalChooseGroup.visibility = View.GONE
            binding.modalExternalGroup.visibility = View.GONE
            binding.modalOfflineGroup.visibility = View.VISIBLE
        }
        binding.btnModalOfflineOk.setOnClickListener {
            val uname = binding.etModalOfflineName.text?.toString()?.trim().orEmpty()
            if (!uname.matches(Regex("^\\w{3,16}$"))) {
                showToast("Pakai 3–16 huruf, angka, atau _")
                return@setOnClickListener
            }
            lifecycleScope.launch {
                val res = withContext(Dispatchers.IO) {
                    runCatching { JavaCoreEngine.addOfflineAccount(uname) }
                }
                res.onSuccess {
                    prefs.edit().putString(KEY_CHIP_USERNAME, uname).apply()
                    updateChipUsername(uname)
                    binding.etModalOfflineName.text?.clear()
                    binding.xoraModalOverlay.visibility = View.GONE
                    showToast("Akun offline $uname ditambahkan")
                    refreshAccountsUI()
                }.onFailure { err ->
                    showToast(err.message ?: "Gagal menambahkan akun offline")
                }
            }
        }
        binding.btnModalExternalOk.setOnClickListener {
            binding.xoraModalOverlay.visibility = View.GONE
            if (pendingExternalProvider == "Microsoft") {
                viewModel.startMicrosoftLogin(clientId = "")
                selectDashTab(DashTab.ACCOUNTS)
                showToast("Memulai Microsoft OAuth2 resmi...")
            } else {
                selectDashTab(DashTab.ACCOUNTS)
                showToast("Buka tab Akun untuk konfigurasi Ely.by")
            }
        }
        binding.btnModalCancel.setOnClickListener {
            binding.xoraModalOverlay.visibility = View.GONE
        }

        // Home / Morph Controls
        binding.btnGear.setOnClickListener {
            when (stageState) {
                StageState.HOME, StageState.ACC -> setStageState(StageState.SET)
                else -> setStageState(StageState.HOME)
            }
        }

        binding.mcCapsule.setOnClickListener {
            when (stageState) {
                StageState.HOME, StageState.ACC -> setStageState(StageState.SET)
                StageState.SET -> {
                    populateVersionPicker()
                    setStageState(StageState.VER)
                }
                StageState.VER -> setStageState(StageState.SET)
                StageState.DASH -> Unit
            }
        }

        binding.btnPlayCapsule.setOnClickListener { handlePlayOrInstallClick() }
        binding.btnPanelPlay.setOnClickListener { handlePlayOrInstallClick() }

        binding.btnPanelAllVersions.setOnClickListener {
            populateVersionPicker()
            setStageState(StageState.VER)
        }

        binding.btnVerBack.setOnClickListener {
            setStageState(StageState.SET)
        }
        binding.btnVerPickerCancelDl.setOnClickListener {
            viewModel.cancelActiveVersionDownload()
            showToast("Membatalkan unduhan…")
        }
        binding.btnVerOpenLoaderModal.setOnClickListener {
            val targetVer = selectedVersionId.ifBlank {
                mojangReleases.firstOrNull()?.id ?: "1.21.4"
            }
            val relDate = mojangReleases.firstOrNull { it.id == targetVer }?.releaseTime.orEmpty()
            openVersionLoaderModal(targetVer, activeVersionFilter, relDate)
        }
        binding.btnVerOpenFullManager.setOnClickListener {
            openManager(ManagerMode.VERSIONS, DashTab.CONTENT)
        }
        setupVersionLoaderModalListeners()
        binding.etVerSearch.addTextChangedListener(object : TextWatcher {
            override fun beforeTextChanged(s: CharSequence?, start: Int, count: Int, after: Int) = Unit
            override fun onTextChanged(s: CharSequence?, start: Int, before: Int, count: Int) {
                verSearchQuery = s?.toString()?.trim().orEmpty()
                if (stageState == StageState.VER) populateVersionPicker()
            }
            override fun afterTextChanged(s: Editable?) = Unit
        })
        binding.btnVerFilterRelease.setOnClickListener { switchVersionFilter("release") }
        binding.btnVerFilterSnapshot.setOnClickListener { switchVersionFilter("snapshot") }
        binding.btnVerFilterBeta.setOnClickListener { switchVersionFilter("old_beta") }
        binding.btnVerFilterAlpha.setOnClickListener { switchVersionFilter("old_alpha") }
        binding.btnVerFilterInstalled.setOnClickListener { switchVersionFilter("installed") }

        // Menu Tabs
        binding.tabBtnDashboard.setOnClickListener { selectDashTab(DashTab.DASHBOARD) }
        binding.tabBtnGameOptions.setOnClickListener { selectDashTab(DashTab.GAME_OPTIONS) }
        binding.tabBtnAccounts.setOnClickListener {
            selectDashTab(DashTab.ACCOUNTS)
            refreshAccountsUI()
        }
        binding.tabBtnContent.setOnClickListener {
            selectDashTab(DashTab.CONTENT)
            updateContentTabCounts()
        }
        binding.tabBtnDisplay.setOnClickListener { selectDashTab(DashTab.DISPLAY) }

        // Dashboard Tab actions
        binding.dashContent.btnDashInstallFirst.setOnClickListener {
            populateVersionPicker()
            setStageState(StageState.VER)
        }

        // Game Options Tab (matches Web Preview 7-item .gopt rail + dedicated sections)
        val resPresets = listOf(1280 to 720, 1600 to 900, 1920 to 1080, 2400 to 1080)
        binding.dashContent.goptRailRenderer.setOnClickListener { selectGameOptSection("renderer") }
        binding.dashContent.goptRailGame.setOnClickListener { selectGameOptSection("game") }
        binding.dashContent.goptRailControls.setOnClickListener { selectGameOptSection("controls") }
        binding.dashContent.goptRailGamepad.setOnClickListener { selectGameOptSection("gamepad") }
        binding.dashContent.goptRailLauncher.setOnClickListener { selectGameOptSection("launcher") }
        binding.dashContent.goptRailJava.setOnClickListener { selectGameOptSection("java") }
        binding.dashContent.goptRailAll.setOnClickListener { selectGameOptSection("about") }
        binding.dashContent.btnGoptNoteClose.setOnClickListener {
            binding.dashContent.goptNoteBanner.visibility = View.GONE
        }
        binding.dashContent.btnResPrev.setOnClickListener {
            val cur = resPresets.indexOfFirst { it.first == currentResolutionW && it.second == currentResolutionH }.takeIf { it >= 0 } ?: 0
            val next = resPresets[(cur - 1 + resPresets.size) % resPresets.size]
            setResolution(next.first, next.second)
        }
        binding.dashContent.btnResNext.setOnClickListener {
            val cur = resPresets.indexOfFirst { it.first == currentResolutionW && it.second == currentResolutionH }.takeIf { it >= 0 } ?: 0
            val next = resPresets[(cur + 1) % resPresets.size]
            setResolution(next.first, next.second)
        }
        binding.dashContent.btnRes720.setOnClickListener { setResolution(1280, 720) }
        binding.dashContent.btnRes900.setOnClickListener { setResolution(1600, 900) }
        binding.dashContent.btnRes1080.setOnClickListener { setResolution(1920, 1080) }
        binding.dashContent.btnRes2400.setOnClickListener { setResolution(2400, 1080) }
        binding.dashContent.cbHideLauncherOnPlay.setOnCheckedChangeListener { _, isChecked ->
            prefs.edit().putBoolean("hide_launcher_on_play", isChecked).apply()
            showToast(if (isChecked) "Launcher disembunyikan saat bermain" else "Launcher tetap tampil")
        }
        binding.dashContent.cbKeepJvmAlive.setOnCheckedChangeListener { _, isChecked ->
            prefs.edit().putBoolean("keep_jvm_alive", isChecked).apply()
            showToast(if (isChecked) "Proses JVM dipertahankan" else "Proses JVM ditutup saat keluar")
        }
        binding.dashContent.cbAllowJava25.setOnCheckedChangeListener { _, isChecked ->
            prefs.edit().putBoolean("allow_experimental_java25", isChecked).apply()
            showToast(if (isChecked) "Java 25 eksperimental diaktifkan" else "Java 25 eksperimental dimatikan")
        }
        binding.dashContent.btnRamPrev.setOnClickListener { stepRamMb(-128) }
        binding.dashContent.btnRamNext.setOnClickListener { stepRamMb(128) }
        binding.dashContent.btnOpenFullSettings.setOnClickListener { openWorkbench("Pengaturan Lengkap & Diagnostics") }
        binding.dashContent.btnOptTestJvm.setOnClickListener {
            viewModel.testSelectedRuntimeJvm(this@MainActivity)
            openWorkbench("Live JVM Boot Test")
        }
        binding.dashContent.btnPadModeGame.setOnClickListener {
            padMode = "game"
            populateGamepadMappings()
        }
        binding.dashContent.btnPadModeMenu.setOnClickListener {
            padMode = "menu"
            populateGamepadMappings()
        }
        binding.dashContent.btnLauncherExportCfg.setOnClickListener { openExportSettingsDialog() }
        binding.dashContent.btnLauncherImportCfg.setOnClickListener { openImportSettingsDialog() }
        binding.dashContent.btnBlurPrev.setOnClickListener {
            blurPxValue = (blurPxValue - 1).coerceIn(0, 25)
            prefs.edit().putInt("ui_blur_px", blurPxValue).apply()
            syncBlurUi(blurPxValue)
        }
        binding.dashContent.btnBlurNext.setOnClickListener {
            blurPxValue = (blurPxValue + 1).coerceIn(0, 25)
            prefs.edit().putInt("ui_blur_px", blurPxValue).apply()
            syncBlurUi(blurPxValue)
        }
        binding.dashContent.cbLauncherTouchOverlay.setOnCheckedChangeListener { _, isChecked ->
            prefs.edit().putBoolean(KEY_TOUCH_OVERLAY, isChecked).apply()
            if (binding.dashContent.cbTouchOverlay.isChecked != isChecked) {
                binding.dashContent.cbTouchOverlay.isChecked = isChecked
            }
            showToast(if (isChecked) "Overlay sentuh aktif saat bermain" else "Overlay sentuh disembunyikan default")
        }
        binding.dashContent.cbLauncherWelcome.setOnCheckedChangeListener { _, isChecked ->
            prefs.edit().putBoolean(KEY_SHOW_WELCOME, isChecked).apply()
            binding.welcomeOverlay.cbSkipWelcome.isChecked = !isChecked
            if (binding.dashContent.cbShowWelcome.isChecked != isChecked) {
                binding.dashContent.cbShowWelcome.isChecked = isChecked
            }
        }
        binding.dashContent.btnLauncherLogs.setOnClickListener { openManager(ManagerMode.LOGS, DashTab.GAME_OPTIONS) }
        binding.dashContent.btnLauncherConsole.setOnClickListener { openWorkbench("Launch Console & Preflight") }
        binding.dashContent.btnLauncherSetup.setOnClickListener {
            binding.setupOverlay.root.alpha = 0f
            binding.setupOverlay.root.visibility = View.VISIBLE
            binding.setupOverlay.root.animate().alpha(1f).setDuration(if (isReducedMotion()) 0L else 220L).start()
            refreshRealSetup(forceRefresh = true)
        }
        binding.dashContent.btnJavaRefresh.setOnClickListener {
            populateJavaRuntimeCards()
            showToast("Daftar Java disegarkan")
        }
        binding.dashContent.btnJavaOpenEngine.setOnClickListener { openWorkbench("Java Native Core Engine") }
        binding.dashContent.btnOpenRuntimesDetail.setOnClickListener {
            openManager(ManagerMode.RUNTIMES, DashTab.GAME_OPTIONS)
        }
        binding.dashContent.btnOpenRenderersDetail.setOnClickListener {
            openManager(ManagerMode.RENDERERS, DashTab.GAME_OPTIONS)
        }
        binding.dashContent.btnAboutDetail.setOnClickListener {
            AlertDialog.Builder(this)
                .setTitle("Nexora Launcher V3")
                .setMessage("Package: com.nexora.launcher\nABI: ${JavaCoreEngine.targetAbi()}\nEngine: Java Native Core ${JavaCoreEngine.ENGINE_VERSION}\nBuild: Xora UI Parity")
                .setPositiveButton("Tutup", null)
                .show()
        }
        binding.dashContent.btnAboutArch.setOnClickListener { openWorkbench("Arsitektur Java Engine") }
        binding.dashContent.btnAboutVerify.setOnClickListener {
            binding.setupOverlay.root.alpha = 0f
            binding.setupOverlay.root.visibility = View.VISIBLE
            binding.setupOverlay.root.animate().alpha(1f).setDuration(if (isReducedMotion()) 0L else 220L).start()
            refreshRealSetup(forceRefresh = true)
        }
        selectGameOptSection("renderer")

        // Accounts Tab (2x2 Grid + Full Account Manager)
        binding.dashContent.btnAkunQuickPlus.setOnClickListener { openAccountModalChoose() }
        binding.dashContent.btnAkunAdd.setOnClickListener { openAccountModalChoose() }
        binding.dashContent.btnAkunExport.setOnClickListener { openExportAccountsDialog() }
        binding.dashContent.btnAkunImport.setOnClickListener { openImportAccountsDialog() }
        binding.dashContent.btnAkunOpenManage.setOnClickListener {
            binding.dashContent.akunGridView.visibility = View.GONE
            binding.dashContent.akunManageView.visibility = View.VISIBLE
            refreshAccountsUI()
        }
        binding.dashContent.btnAkunManageBack.setOnClickListener {
            binding.dashContent.akunManageView.visibility = View.GONE
            binding.dashContent.akunGridView.visibility = View.VISIBLE
            refreshAccountsUI()
        }
        binding.dashContent.btnAkunDeleteActive.setOnClickListener {
            lifecycleScope.launch {
                val activeUuid = withContext(Dispatchers.IO) {
                    runCatching {
                        val raw = JavaCoreEngine.getActiveAccount()
                        if (raw == "null") "" else JSONObject(raw).optString("uuid").orEmpty()
                    }.getOrDefault("")
                }
                if (activeUuid.isBlank()) return@launch
                AlertDialog.Builder(this@MainActivity)
                    .setTitle("Hapus akun aktif?")
                    .setMessage("Akun ini akan dihapus dari daftar tersimpan di perangkat.")
                    .setPositiveButton("Ya, hapus") { _, _ ->
                        lifecycleScope.launch {
                            withContext(Dispatchers.IO) { runCatching { JavaCoreEngine.removeAccount(activeUuid) } }
                            showToast("Akun dihapus")
                            refreshAccountsUI()
                        }
                    }
                    .setNegativeButton("Batal", null)
                    .show()
            }
        }
        binding.dashContent.btnPrefSkinModel.setOnClickListener {
            val next = if (prefs.getString("acc_pref_skin_model", "Klasik") == "Klasik") "Ramping" else "Klasik"
            prefs.edit().putString("acc_pref_skin_model", next).apply()
            syncAccountPrefButtons()
        }
        binding.dashContent.btnPrefCape.setOnClickListener {
            val next = if (prefs.getString("acc_pref_cape", "Mati") == "Mati") "Aktif" else "Mati"
            prefs.edit().putString("acc_pref_cape", next).apply()
            syncAccountPrefButtons()
        }
        binding.dashContent.btnPrefRememberLogin.setOnClickListener {
            val next = if (prefs.getString("acc_pref_remember", "Aktif") == "Aktif") "Mati" else "Aktif"
            prefs.edit().putString("acc_pref_remember", next).apply()
            syncAccountPrefButtons()
        }
        binding.dashContent.btnPrefLocalStats.setOnClickListener {
            val next = if (prefs.getString("acc_pref_stats", "Aktif") == "Aktif") "Mati" else "Aktif"
            prefs.edit().putString("acc_pref_stats", next).apply()
            syncAccountPrefButtons()
        }
        binding.dashContent.btnLoginMicrosoft.setOnClickListener {
            viewModel.startMicrosoftLogin(clientId = "")
            showToast("Memulai Microsoft OAuth2 Device Code...")
        }
        binding.dashContent.btnAddOffline.setOnClickListener {
            val username = binding.dashContent.etOfflineUsername.text?.toString()?.trim().orEmpty()
            if (username.isBlank()) {
                showToast("Masukkan username (3–16 karakter)")
                return@setOnClickListener
            }
            lifecycleScope.launch {
                val result = withContext(Dispatchers.IO) {
                    runCatching { JavaCoreEngine.addOfflineAccount(username) }
                }
                result.onSuccess {
                    binding.dashContent.etOfflineUsername.text?.clear()
                    prefs.edit().putString(KEY_CHIP_USERNAME, username).apply()
                    updateChipUsername(username)
                    showToast("Akun offline '$username' aktif")
                    refreshAccountsUI()
                }.onFailure { err ->
                    showToast(err.message ?: "Gagal membuat akun offline")
                }
            }
        }

        // Content Tab — real interactive managers + hub import button
        binding.dashContent.btnHubImportLocal.setOnClickListener {
            pendingSafTarget = ContentTarget.MOD
            openDocumentLauncher.launch(arrayOf("application/java-archive", "application/zip", "application/octet-stream", "*/*"))
        }
        binding.dashContent.cardMods.setOnClickListener {
            openManager(ManagerMode.MODS, DashTab.CONTENT)
        }
        binding.dashContent.cardResourcePacks.setOnClickListener {
            openManager(ManagerMode.RESOURCE_PACKS, DashTab.CONTENT)
        }
        binding.dashContent.cardShaders.setOnClickListener {
            openManager(ManagerMode.SHADERS, DashTab.CONTENT)
        }
        binding.dashContent.cardModpacks.setOnClickListener {
            openManager(ManagerMode.MODPACKS, DashTab.CONTENT)
        }
        binding.dashContent.cardDownloads.setOnClickListener {
            openManager(ManagerMode.DOWNLOADS, DashTab.CONTENT)
        }
        binding.dashContent.cardVersionInstaller.setOnClickListener {
            openManager(ManagerMode.VERSIONS, DashTab.CONTENT)
        }

        // Interactive Manager Controls (Classic Shell + 3-Column Modrinth Browse Shell)
        setupBrowseShellListeners()
        binding.dashContent.btnMgrBack.setOnClickListener {
            selectDashTab(previousTabBeforeManager)
        }
        binding.dashContent.btnMgrPrimary.setOnClickListener { handleManagerPrimaryAction() }
        binding.dashContent.btnMgrSecondary.setOnClickListener { handleManagerSecondaryAction() }
        binding.dashContent.btnMgrTertiary.setOnClickListener { refreshActiveManager(forceRefresh = true) }
        binding.dashContent.btnMgrCancelDl.setOnClickListener {
            viewModel.cancelActiveVersionDownload()
            showToast("Membatalkan unduhan…")
        }
        binding.dashContent.btnMgrRetryDl.setOnClickListener {
            val ver = lastDownloadState.versionId.ifBlank { selectedVersionId }
            if (ver.isNotBlank()) {
                lastNotifiedCompletedVersion = null
                lastNotifiedFailedVersion = null
                viewModel.installMinecraftVersionWithProgress(ver)
            }
        }
        binding.dashContent.etMgrSearch.addTextChangedListener(object : TextWatcher {
            override fun beforeTextChanged(s: CharSequence?, start: Int, count: Int, after: Int) = Unit
            override fun onTextChanged(s: CharSequence?, start: Int, before: Int, count: Int) {
                mgrSearchQuery = s?.toString()?.trim().orEmpty()
                if (activeTab == DashTab.MANAGER &&
                    (activeManagerMode == ManagerMode.VERSIONS || activeManagerMode == ManagerMode.LOGS || activeManagerMode == ManagerMode.MODS)
                ) {
                    refreshActiveManager(forceRefresh = false)
                }
            }
            override fun afterTextChanged(s: Editable?) = Unit
        })

        // Display Tab
        binding.dashContent.cbShowWelcome.setOnCheckedChangeListener { _, isChecked ->
            prefs.edit().putBoolean(KEY_SHOW_WELCOME, isChecked).apply()
            binding.welcomeOverlay.cbSkipWelcome.isChecked = !isChecked
            if (binding.dashContent.cbLauncherWelcome.isChecked != isChecked) {
                binding.dashContent.cbLauncherWelcome.isChecked = isChecked
            }
        }
        binding.dashContent.cbTouchOverlay.setOnCheckedChangeListener { _, isChecked ->
            prefs.edit().putBoolean(KEY_TOUCH_OVERLAY, isChecked).apply()
            if (binding.dashContent.cbLauncherTouchOverlay.isChecked != isChecked) {
                binding.dashContent.cbLauncherTouchOverlay.isChecked = isChecked
            }
            showToast(if (isChecked) "Overlay sentuh aktif saat bermain" else "Overlay sentuh disembunyikan default")
        }
        binding.dashContent.btnLangId.setOnClickListener { applyLanguageSetting("id") }
        binding.dashContent.btnLangEn.setOnClickListener { applyLanguageSetting("en") }
        binding.dashContent.btnOpenLogs.setOnClickListener {
            openManager(ManagerMode.LOGS, DashTab.DISPLAY)
        }
        binding.dashContent.btnOpenWelcomeAgain.setOnClickListener {
            binding.welcomeOverlay.root.alpha = 0f
            binding.welcomeOverlay.root.visibility = View.VISIBLE
            binding.welcomeOverlay.root.animate().alpha(1f).setDuration(220).start()
        }
        binding.dashContent.cbFullscreenLaunch.setOnCheckedChangeListener { _, isChecked ->
            prefs.edit().putBoolean(KEY_FULLSCREEN, isChecked).apply()
            runCatching {
                JavaCoreEngine.updateConfig(JSONObject().put("fullscreenOnLaunch", isChecked).toString())
            }
            showToast(if (isChecked) "Layar penuh otomatis aktif" else "Layar penuh otomatis dimatikan")
        }
        binding.dashContent.btnSaveJvmArgs.setOnClickListener {
            val args = binding.dashContent.etJvmArgs.text?.toString()?.trim().orEmpty()
            prefs.edit().putString(KEY_JVM_ARGS, args).apply()
            runCatching {
                JavaCoreEngine.updateConfig(JSONObject().put("extraJvmArgs", args).toString())
            }
            showToast("Argumen JVM disimpan")
        }
        binding.dashContent.btnToggleLanguage.setOnClickListener {
            applyLanguageSetting(if (currentLanguage == "id") "en" else "id")
        }
        binding.dashContent.btnClearCache.setOnClickListener {
            lifecycleScope.launch {
                val clearedBytes = withContext(Dispatchers.IO) {
                    val dir = app.storageManager.cacheDir
                    val before = computeDirSize(dir)
                    runCatching {
                        dir.listFiles()?.forEach { child ->
                            if (child.isDirectory) child.deleteRecursively() else child.delete()
                        }
                    }
                    before
                }
                refreshStorageSummary()
                showToast("Cache dibersihkan (${formatBytesCompact(clearedBytes)})")
            }
        }
        binding.dashContent.btnRequestPermissions.setOnClickListener {
            requestStorageAndMicPermissions(forceAllFilesPrompt = true)
        }
        binding.dashContent.btnOpenSetupCheck.setOnClickListener {
            binding.setupOverlay.root.alpha = 0f
            binding.setupOverlay.root.visibility = View.VISIBLE
            binding.setupOverlay.root.animate().alpha(1f).setDuration(if (isReducedMotion()) 0L else 220L).start()
            refreshRealSetup(forceRefresh = true)
        }
        binding.dashContent.btnOpenWorkbench.setOnClickListener {
            openWorkbench("Engine Workbench")
        }

        // Workbench Tab actions
        binding.dashContent.btnRefresh.setOnClickListener {
            when (viewModel.state.value.activeSection) {
                LauncherSection.VERSIONS -> viewModel.loadVersions(forceRefresh = true, filter = "release")
                LauncherSection.RUNTIMES -> viewModel.loadRuntimeCatalog()
                LauncherSection.DOWNLOADS -> viewModel.refreshDownloads()
                LauncherSection.CONTENT -> viewModel.scanContent("mods")
                LauncherSection.GRAPHICS -> viewModel.probeGraphics()
                LauncherSection.ACCOUNTS -> viewModel.refreshAccounts()
                LauncherSection.LOGS -> viewModel.refreshLogs()
            }
        }
        binding.dashContent.btnImport.setOnClickListener {
            pendingSafTarget = viewModel.state.value.activeContentTarget
            openDocumentLauncher.launch(arrayOf("*/*"))
        }
        binding.dashContent.btnEnqueueManifest.setOnClickListener {
            viewModel.enqueueManifestCacheDownload(
                url = "https://piston-meta.mojang.com/mc/game/version_manifest_v2.json",
                storageManager = app.storageManager
            )
        }
        binding.dashContent.btnTestJvm.setOnClickListener {
            viewModel.testSelectedRuntimeJvm(this@MainActivity)
        }
        binding.dashContent.btnWorkbenchStartGame.setOnClickListener {
            launchSelectedInstance()
        }
    }

    private fun openAccountModalChoose() {
        binding.tvModalTitle.text = "Masuk dengan"
        binding.modalChooseGroup.visibility = View.VISIBLE
        binding.modalOfflineGroup.visibility = View.GONE
        binding.modalExternalGroup.visibility = View.GONE
        binding.xoraModalOverlay.visibility = View.VISIBLE
    }

    private fun openAccountModalExternal(provider: String) {
        pendingExternalProvider = provider
        binding.tvModalTitle.text = "Autentikasi $provider"
        binding.tvModalExternalBody.text =
            "Di Xora Launcher, autentikasi dilakukan di halaman resmi $provider agar kredensial tetap aman."
        binding.modalChooseGroup.visibility = View.GONE
        binding.modalOfflineGroup.visibility = View.GONE
        binding.modalExternalGroup.visibility = View.VISIBLE
    }

    private fun setAccSubView(next: AccSubView) {
        accSubView = next
        binding.accDrawer.tvAccDrawerTitle.text = when (next) {
            AccSubView.MENU -> getString(R.string.xora_account_title)
            AccSubView.CHAR -> getString(R.string.xora_char_title)
            AccSubView.TASK -> getString(R.string.xora_tasks_title)
        }
        binding.accDrawer.accViewMenu.visibility = if (next == AccSubView.MENU) View.VISIBLE else View.GONE
        binding.accDrawer.accViewChar.visibility = if (next == AccSubView.CHAR) View.VISIBLE else View.GONE
        binding.accDrawer.accViewTask.visibility = if (next == AccSubView.TASK) View.VISIBLE else View.GONE
        animateAccDrawerItems()
    }

    private fun openMinecraftFileManagerDialog() {
        if (isFinishing || isDestroyed) return
        val app: NexoraApplication = application as NexoraApplication
        val gameDir: File = app.storageManager.minecraftDir
        lifecycleScope.launch {
            val summary: String = withContext<String>(Dispatchers.IO) {
                try {
                    if (!gameDir.exists()) {
                        gameDir.mkdirs()
                    }
                } catch (_: SecurityException) {
                    // Directory may be temporarily inaccessible; continue safely.
                } catch (_: java.io.IOException) {
                    // Ignore creation failure and report folder state below.
                }
                val folders: List<Pair<String, String>> = listOf(
                    "mods" to "Mods (.jar)",
                    "resourcepacks" to "Resource Packs (.zip)",
                    "shaderpacks" to "Shaders (.zip)",
                    "modpacks" to "Modpacks",
                    "versions" to "Versi Minecraft",
                    "saves" to "Dunia (Saves)",
                    "logs" to "Logs",
                    "screenshots" to "Screenshots"
                )
                folders.joinToString("\n") { entry: Pair<String, String> ->
                    val dirName: String = entry.first
                    val label: String = entry.second
                    val targetDir: File = File(gameDir, dirName)
                    val files: List<File> = try {
                        if (targetDir.exists() && targetDir.isDirectory) {
                            targetDir.listFiles()?.toList().orEmpty()
                        } else {
                            emptyList()
                        }
                    } catch (_: SecurityException) {
                        emptyList()
                    } catch (_: java.io.IOException) {
                        emptyList()
                    }
                    val count: Int = files.size
                    val bytes: Long = files.sumOf { item: File ->
                        try {
                            if (item.isFile) item.length()
                            else if (item.isDirectory) computeDirSizeSafe(item, maxDepth = 8, currentDepth = 0)
                            else 0L
                        } catch (_: SecurityException) {
                            0L
                        } catch (_: java.io.IOException) {
                            0L
                        }
                    }
                    if (count == 0) "• $label: kosong"
                    else "• $label: $count item (${formatBytesCompact(bytes)})"
                }
            }
            if (isFinishing || isDestroyed) return@launch
            val dp = resources.displayMetrics.density
            val dialogScroll = android.widget.ScrollView(this@MainActivity).apply {
                isFillViewport = true
            }
            val dialogView = LinearLayout(this@MainActivity).apply {
                orientation = LinearLayout.VERTICAL
                setPadding((20f * dp).toInt(), (10f * dp).toInt(), (20f * dp).toInt(), (6f * dp).toInt())
            }
            dialogScroll.addView(dialogView)
            dialogView.addView(TextView(this@MainActivity).apply {
                text = summary
                setTextColor(Color.parseColor("#E5E7EB"))
                textSize = 13f
                setLineSpacing(4f * dp, 1f)
            })
            val dialog = AlertDialog.Builder(this@MainActivity)
                .setTitle("File Manager (.minecraft)")
                .setView(dialogScroll)
                .setNegativeButton("Tutup", null)
                .create()

            val actions = listOf(
                "Kelola Mod" to { openManager(ManagerMode.MODS, DashTab.CONTENT) },
                "Kelola Resource Pack" to { openManager(ManagerMode.RESOURCE_PACKS, DashTab.CONTENT) },
                "Kelola Shader" to { openManager(ManagerMode.SHADERS, DashTab.CONTENT) },
                "Lihat Log Launcher" to { openManager(ManagerMode.LOGS, DashTab.DISPLAY) }
            )
            actions.forEachIndexed { idx, (label, onClick) ->
                dialogView.addView(androidx.appcompat.widget.AppCompatButton(this@MainActivity).apply {
                    text = label
                    isAllCaps = false
                    setTextColor(Color.WHITE)
                    textSize = 13f
                    backgroundTintList = null
                    stateListAnimator = null
                    setBackgroundResource(R.drawable.bg_xora_acc_menu_btn)
                    layoutParams = LinearLayout.LayoutParams(
                        LinearLayout.LayoutParams.MATCH_PARENT,
                        (42f * dp).toInt()
                    ).apply {
                        topMargin = if (idx == 0) (14f * dp).toInt() else (8f * dp).toInt()
                    }
                    setOnClickListener {
                        dialog.dismiss()
                        onClick()
                    }
                })
            }
            dialog.show()
        }
    }

    private fun openMultiplayerInfoDialog() {
        if (isFinishing || isDestroyed) return
        lifecycleScope.launch {
            val message = withContext(Dispatchers.IO) {
                val activeRaw = runCatching { JavaCoreEngine.getActiveAccount() }.getOrDefault("")
                val obj = runCatching { JSONObject(activeRaw) }.getOrNull()
                val username = obj?.optString("username").orEmpty()
                val type = obj?.optString("accountType").orEmpty()
                when {
                    username.isBlank() ->
                        "Belum ada akun aktif.\n\n" +
                            "Buat atau pilih akun terlebih dahulu untuk bermain multiplayer. " +
                            "Server online-mode memerlukan akun Microsoft resmi; LAN atau server offline-mode bisa digunakan dengan profil Offline."
                    type.equals("MICROSOFT", ignoreCase = true) ->
                        "Akun aktif: $username (Microsoft Resmi)\n\n" +
                            "Kamu dapat bergabung ke server online-mode, Realms yang didukung, dan LAN langsung dari menu Multiplayer di dalam Minecraft."
                    else ->
                        "Akun aktif: $username (Offline / Lokal)\n\n" +
                            "Kamu dapat bermain LAN atau server offline-mode langsung dari menu Multiplayer di dalam Minecraft. " +
                            "Server online-mode memerlukan login akun Microsoft resmi."
                }
            }
            if (isFinishing || isDestroyed) return@launch
            AlertDialog.Builder(this@MainActivity)
                .setTitle("Multiplayer")
                .setMessage(message)
                .setPositiveButton("Kelola Akun") { _, _ ->
                    selectDashTab(DashTab.ACCOUNTS)
                    refreshAccountsUI()
                }
                .setNegativeButton("Tutup", null)
                .show()
        }
    }

    private fun refreshDrawerTasks() {
        val dp = resources.displayMetrics.density
        val container = binding.accDrawer.accTasksContainer
        container.removeAllViews()
        val dl = lastDownloadState
        val hasLiveDlRow = dl.versionId.isNotBlank() && (dl.active || dl.completed || dl.failed)
        val queue = runCatching {
            JSONObject(JavaCoreEngine.getDownloadQueue()).optJSONArray("queue") ?: JSONArray()
        }.getOrElse { JSONArray() }

        val taskCount = (if (hasLiveDlRow) 1 else 0) + queue.length()
        binding.accDrawer.tvAccTaskCountBadge.visibility = if (taskCount > 0) View.VISIBLE else View.GONE
        binding.accDrawer.tvAccTaskCountBadge.text = taskCount.toString()

        if (!hasLiveDlRow && queue.length() == 0) {
            container.addView(TextView(this).apply {
                text = getString(R.string.xora_no_tasks)
                setTextColor(Color.parseColor("#D4D4DC"))
                textSize = 12f
            })
            return
        }

        if (hasLiveDlRow) {
            val liveRow = LinearLayout(this).apply {
                orientation = LinearLayout.VERTICAL
                setBackgroundResource(R.drawable.bg_xora_part)
                setPadding((12f * dp).toInt(), (10f * dp).toInt(), (12f * dp).toInt(), (10f * dp).toInt())
                layoutParams = LinearLayout.LayoutParams(
                    LinearLayout.LayoutParams.MATCH_PARENT,
                    LinearLayout.LayoutParams.WRAP_CONTENT
                ).apply { bottomMargin = (8f * dp).toInt() }
            }
            liveRow.addView(TextView(this).apply {
                text = "Java ${dl.versionId}"
                setTextColor(Color.WHITE)
                textSize = 12.5f
                setTypeface(null, Typeface.BOLD)
                maxLines = 1
            })
            liveRow.addView(ProgressBar(this, null, android.R.attr.progressBarStyleHorizontal).apply {
                max = 100
                progress = dl.progress.coerceIn(0, 100)
                progressDrawable = getDrawable(R.drawable.bg_progress_amber)
                layoutParams = LinearLayout.LayoutParams(
                    LinearLayout.LayoutParams.MATCH_PARENT,
                    (6f * dp).toInt()
                ).apply {
                    topMargin = (6f * dp).toInt()
                    bottomMargin = (4f * dp).toInt()
                }
            })
            liveRow.addView(TextView(this).apply {
                text = dl.label.ifBlank {
                    when {
                        dl.completed -> "Unduhan selesai"
                        dl.failed -> "Gagal"
                        else -> "Mengunduh ${dl.progress}%"
                    }
                }
                setTextColor(if (dl.failed) Color.parseColor("#FCA5A5") else Color.parseColor("#E4E4EA"))
                textSize = 10.5f
            })
            container.addView(liveRow)
        }

        for (i in 0 until minOf(queue.length(), 10)) {
            val obj = queue.optJSONObject(i) ?: continue
            val taskId = obj.optString("id")
            val label = obj.optString("label", obj.optString("fileName", "Tugas unduhan"))
            val pct = obj.optInt("progress", 0).coerceIn(0, 100)
            val status = obj.optString("status", "queued")
            val row = LinearLayout(this).apply {
                orientation = LinearLayout.VERTICAL
                setBackgroundResource(R.drawable.bg_xora_part)
                setPadding((12f * dp).toInt(), (10f * dp).toInt(), (10f * dp).toInt(), (10f * dp).toInt())
                layoutParams = LinearLayout.LayoutParams(
                    LinearLayout.LayoutParams.MATCH_PARENT,
                    LinearLayout.LayoutParams.WRAP_CONTENT
                ).apply { bottomMargin = (8f * dp).toInt() }
            }
            val topRow = LinearLayout(this).apply {
                orientation = LinearLayout.HORIZONTAL
                gravity = Gravity.CENTER_VERTICAL
            }
            topRow.addView(TextView(this).apply {
                text = label
                setTextColor(Color.WHITE)
                textSize = 12f
                setTypeface(null, Typeface.BOLD)
                maxLines = 1
                layoutParams = LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f)
            })
            topRow.addView(TextView(this).apply {
                text = "×"
                setTextColor(Color.WHITE)
                textSize = 14f
                gravity = Gravity.CENTER
                contentDescription = "Hapus dari daftar"
                setBackgroundResource(R.drawable.bg_xora_close_x)
                layoutParams = LinearLayout.LayoutParams((24f * dp).toInt(), (24f * dp).toInt())
                setOnClickListener {
                    if (taskId.isNotBlank()) {
                        runCatching { JavaCoreEngine.setDownloadStatus(taskId, "cancelled") }
                    }
                    row.animate()
                        .alpha(0f)
                        .translationX(-40f * dp)
                        .setDuration(if (isReducedMotion()) 0L else 220L)
                        .withEndAction {
                            container.removeView(row)
                            if (container.childCount == 0) {
                                container.addView(TextView(this@MainActivity).apply {
                                    text = "Tidak ada tugas."
                                    setTextColor(Color.parseColor("#D4D4DC"))
                                    textSize = 12f
                                })
                            }
                        }
                        .start()
                }
            })
            row.addView(topRow)
            row.addView(ProgressBar(this, null, android.R.attr.progressBarStyleHorizontal).apply {
                max = 100
                progress = pct
                progressDrawable = getDrawable(R.drawable.bg_progress_amber)
                layoutParams = LinearLayout.LayoutParams(
                    LinearLayout.LayoutParams.MATCH_PARENT,
                    (6f * dp).toInt()
                ).apply {
                    topMargin = (6f * dp).toInt()
                    bottomMargin = (4f * dp).toInt()
                }
            })
            row.addView(TextView(this).apply {
                text = when (status) {
                    "completed" -> "Unduhan selesai"
                    "cancelled" -> "Dibatalkan"
                    "failed" -> "Gagal"
                    else -> "Mengunduh $pct%"
                }
                setTextColor(Color.parseColor("#E4E4EA"))
                textSize = 10.5f
            })
            container.addView(row)
        }
    }

    private fun dismissWelcomeToHome() {
        binding.welcomeOverlay.root.animate()
            .alpha(0f)
            .setDuration(220)
            .withEndAction { binding.welcomeOverlay.root.visibility = View.GONE }
            .start()
        setStageState(StageState.HOME)
    }

    private fun dismissWelcomeToDash(tab: DashTab) {
        binding.welcomeOverlay.root.animate()
            .alpha(0f)
            .setDuration(220)
            .withEndAction { binding.welcomeOverlay.root.visibility = View.GONE }
            .start()
        selectDashTab(tab)
        if (tab == DashTab.ACCOUNTS) refreshAccountsUI()
    }

    private fun selectDashTab(tab: DashTab) {
        if (stageState == StageState.DASH && tab == DashTab.DASHBOARD && activeTab == DashTab.DASHBOARD) {
            setStageState(StageState.SET)
            return
        }
        activeTab = tab
        updateMenuTabStyles()
        showWorkspaceTab(tab)
        if (stageState != StageState.DASH) {
            setStageState(StageState.DASH)
        }
    }

    private fun openWorkbench(title: String) {
        binding.dashContent.tvWorkbenchTitle.text = title
        activeTab = DashTab.WORKBENCH
        updateMenuTabStyles()
        showWorkspaceTab(DashTab.WORKBENCH)
        if (stageState != StageState.DASH) {
            setStageState(StageState.DASH)
        }
    }

    private fun showWorkspaceTab(tab: DashTab) {
        binding.dashContent.tabDashboard.visibility = if (tab == DashTab.DASHBOARD) View.VISIBLE else View.GONE
        binding.dashContent.tabGameOptions.visibility = if (tab == DashTab.GAME_OPTIONS) View.VISIBLE else View.GONE
        binding.dashContent.tabAccounts.visibility = if (tab == DashTab.ACCOUNTS) View.VISIBLE else View.GONE
        binding.dashContent.tabContent.visibility = if (tab == DashTab.CONTENT) View.VISIBLE else View.GONE
        binding.dashContent.tabDisplay.visibility = if (tab == DashTab.DISPLAY) View.VISIBLE else View.GONE
        binding.dashContent.tabWorkbench.visibility = if (tab == DashTab.WORKBENCH) View.VISIBLE else View.GONE
        binding.dashContent.tabManager.visibility = if (tab == DashTab.MANAGER) View.VISIBLE else View.GONE
        if (tab == DashTab.DASHBOARD) updateDashboardMetrics()
        if (tab == DashTab.GAME_OPTIONS) selectGameOptSection(activeGoptTab)
        if (tab == DashTab.CONTENT) updateContentTabCounts()
    }

    private fun selectGameOptSection(section: String) {
        activeGoptTab = section
        binding.dashContent.goptNoteBanner.visibility = View.GONE
        binding.dashContent.goptHeaderRow.visibility = View.GONE
        binding.dashContent.goptSecRenderer.visibility = if (section == "renderer") View.VISIBLE else View.GONE
        binding.dashContent.goptSecGame.visibility = if (section == "game") View.VISIBLE else View.GONE
        binding.dashContent.goptSecControls.visibility = if (section == "controls") View.VISIBLE else View.GONE
        binding.dashContent.goptSecGamepad.visibility = if (section == "gamepad") View.VISIBLE else View.GONE
        binding.dashContent.goptSecLauncher.visibility = if (section == "launcher") View.VISIBLE else View.GONE
        binding.dashContent.goptSecJava.visibility = if (section == "java") View.VISIBLE else View.GONE
        binding.dashContent.goptSecAbout.visibility = if (section == "about") View.VISIBLE else View.GONE

        val rails = listOf(
            binding.dashContent.goptRailRenderer to "renderer",
            binding.dashContent.goptRailGame to "game",
            binding.dashContent.goptRailControls to "controls",
            binding.dashContent.goptRailGamepad to "gamepad",
            binding.dashContent.goptRailLauncher to "launcher",
            binding.dashContent.goptRailJava to "java",
            binding.dashContent.goptRailAll to "about"
        )
        rails.forEach { (view, key) ->
            view.setBackgroundResource(if (key == section) R.drawable.bg_xora_rail_btn_active else android.R.color.transparent)
        }
        if (section == "java") populateJavaRuntimeCards()
        if (section == "gamepad") populateGamepadMappings()
        if (section == "controls" && !kontrolInitialized) {
            kontrolInitialized = true
            populateKontrolSettings()
        }
    }

    private fun makeDarkSpinnerAdapter(labels: List<String>): ArrayAdapter<String> {
        return object : ArrayAdapter<String>(this, android.R.layout.simple_spinner_item, labels) {
            override fun getView(position: Int, convertView: View?, parent: android.view.ViewGroup): View {
                val v = super.getView(position, convertView, parent)
                (v as? TextView)?.apply {
                    setTextColor(Color.WHITE)
                    textSize = 11.5f
                    maxLines = 1
                    ellipsize = TextUtils.TruncateAt.END
                }
                return v
            }
            override fun getDropDownView(position: Int, convertView: View?, parent: android.view.ViewGroup): View {
                val v = super.getDropDownView(position, convertView, parent)
                (v as? TextView)?.setTextColor(Color.WHITE)
                v.setBackgroundColor(Color.parseColor("#18151C"))
                return v
            }
        }.apply { setDropDownViewResource(android.R.layout.simple_spinner_dropdown_item) }
    }

    private fun syncRuntimeHintLabel(runtimeId: String) {
        val label = when (runtimeId) {
            "internal-8" -> "Internal-8"
            "internal-17" -> "Internal-17"
            "internal-25" -> "Internal-25"
            else -> "Internal-21"
        }
        binding.dashContent.tvSelectedRuntimeHint.text = "Dipilih: $label"
    }

    private fun syncRamLabels(abi: String, maxRamMb: Int) {
        binding.dashContent.tvRamValue.text = "Dialokasikan $currentRamMb / $maxRamMb MB ($abi)"
        binding.dashContent.tvRamStepLabel.text = "$currentRamMb MB"
    }

    private fun stepRamMb(delta: Int) {
        val abi = JavaCoreEngine.targetAbi()
        val maxRamMb = if (abi == "armeabi-v7a") 1536 else 8192
        currentRamMb = (currentRamMb + delta).coerceIn(256, maxRamMb)
        val progress = ((currentRamMb - 256) / 128).coerceIn(0, binding.dashContent.seekRamMb.max)
        binding.dashContent.seekRamMb.progress = progress
        syncRamLabels(abi, maxRamMb)
        prefs.edit().putInt(KEY_RAM_MB, currentRamMb).apply()
        runCatching {
            JavaCoreEngine.updateConfig(JSONObject().put("maxMemoryMb", currentRamMb).toString())
        }
    }

    private fun syncLanguageButtonsUi() {
        val isEn = currentLanguage == "en"
        binding.dashContent.btnToggleLanguage.text = if (isEn) "English" else "Indonesia"
        binding.dashContent.btnLangId.setBackgroundResource(if (!isEn) R.drawable.bg_xora_btn_active else R.drawable.bg_xora_btn_glass)
        binding.dashContent.btnLangEn.setBackgroundResource(if (isEn) R.drawable.bg_xora_btn_active else R.drawable.bg_xora_btn_glass)
        val prev = suppressSpinnerCallbacks
        suppressSpinnerCallbacks = true
        binding.dashContent.spinnerLauncherLang.setSelection(if (isEn) 1 else 0)
        suppressSpinnerCallbacks = prev
    }

    private fun applyLanguageSetting(lang: String) {
        currentLanguage = if (lang == "en") "en" else "id"
        prefs.edit().putString(KEY_LANGUAGE, currentLanguage).apply()
        syncLanguageButtonsUi()
        runCatching {
            JavaCoreEngine.updateConfig(JSONObject().put("language", currentLanguage).toString())
        }
        showToast(if (currentLanguage == "en") "Language set to English" else "Bahasa diatur ke Indonesia")
    }

    private fun syncBlurUi(px: Int) {
        val clamped = px.coerceIn(0, 36)
        binding.dashContent.tvLauncherBlurValue.text = "${clamped.coerceAtMost(25)} px"
        binding.dashContent.tvDisplayBlurValue.text = "${clamped}px"
        binding.dashContent.seekLauncherBlur.progress = clamped.coerceIn(0, 25)
        binding.dashContent.seekDisplayBlur.progress = (clamped - 6).coerceIn(0, 30)
    }

    private fun syncAccountPrefButtons() {
        binding.dashContent.btnPrefSkinModel.text = prefs.getString("acc_pref_skin_model", "Klasik") ?: "Klasik"
        binding.dashContent.btnPrefCape.text = prefs.getString("acc_pref_cape", "Mati") ?: "Mati"
        binding.dashContent.btnPrefRememberLogin.text = prefs.getString("acc_pref_remember", "Aktif") ?: "Aktif"
        binding.dashContent.btnPrefLocalStats.text = prefs.getString("acc_pref_stats", "Aktif") ?: "Aktif"
    }

    private fun populateAccentSwatches() {
        val accents = listOf(
            "Oranye" to "#E85D00",
            "Amber" to "#FFB000",
            "Merah" to "#DC2626",
            "Biru" to "#2563EB",
            "Hijau" to "#10B981",
            "Ungu" to "#8B5CF6"
        )
        val dp = resources.displayMetrics.density
        // Launcher radio pills
        val lRow = binding.dashContent.launcherAccentRow
        lRow.removeAllViews()
        accents.forEach { (label, hex) ->
            val selected = accentColorHex.equals(hex, ignoreCase = true)
            val pill = TextView(this).apply {
                text = "● $label"
                setTextColor(if (selected) Color.WHITE else Color.parseColor("#E0FFFFFF"))
                textSize = 11.5f
                typeface = Typeface.DEFAULT_BOLD
                setPadding((12f * dp).toInt(), (7f * dp).toInt(), (12f * dp).toInt(), (7f * dp).toInt())
                setBackgroundResource(if (selected) R.drawable.bg_xora_btn_active else R.drawable.bg_xora_btn_glass)
                layoutParams = LinearLayout.LayoutParams(
                    LinearLayout.LayoutParams.WRAP_CONTENT,
                    LinearLayout.LayoutParams.WRAP_CONTENT
                ).apply { marginEnd = (6f * dp).toInt() }
                setOnClickListener {
                    accentColorHex = hex
                    prefs.edit().putString("ui_accent_color", hex).apply()
                    populateAccentSwatches()
                    showToast("Tema $label dipilih")
                }
            }
            lRow.addView(pill)
        }
        // Display circular swatches
        val dRow = binding.dashContent.displayAccentRow
        dRow.removeAllViews()
        accents.forEach { (label, hex) ->
            val selected = accentColorHex.equals(hex, ignoreCase = true)
            val size = (if (selected) 30f else 26f) * dp
            val dot = View(this).apply {
                background = GradientDrawable().apply {
                    shape = GradientDrawable.OVAL
                    setColor(Color.parseColor(hex))
                    setStroke(((if (selected) 2.5f else 1f) * dp).toInt(), if (selected) Color.WHITE else Color.parseColor("#55FFFFFF"))
                }
                layoutParams = LinearLayout.LayoutParams(size.toInt(), size.toInt()).apply {
                    marginEnd = (8f * dp).toInt()
                    gravity = Gravity.CENTER_VERTICAL
                }
                contentDescription = label
                setOnClickListener {
                    accentColorHex = hex
                    prefs.edit().putString("ui_accent_color", hex).apply()
                    populateAccentSwatches()
                    showToast("Warna aksen: $label")
                }
            }
            dRow.addView(dot)
        }
    }

    private fun populateBannerChoices() {
        val banners = listOf(
            Triple("default", "Sunset Block", "#5B2A14"),
            Triple("nether", "Nether Glow", "#4A1818"),
            Triple("night", "Midnight Sky", "#162447"),
            Triple("emerald", "Emerald Vale", "#123C2F")
        )
        val dp = resources.displayMetrics.density
        val row = binding.dashContent.displayBannerRow
        row.removeAllViews()
        banners.forEach { (id, label, colorHex) ->
            val active = bannerIdValue == id
            val card = LinearLayout(this).apply {
                orientation = LinearLayout.VERTICAL
                background = GradientDrawable().apply {
                    cornerRadius = 12f * dp
                    setColor(Color.parseColor(colorHex))
                    setStroke(((if (active) 2f else 1f) * dp).toInt(), if (active) Color.parseColor("#FFB000") else Color.parseColor("#33FFFFFF"))
                }
                layoutParams = LinearLayout.LayoutParams((132f * dp).toInt(), (66f * dp).toInt()).apply {
                    marginEnd = (8f * dp).toInt()
                }
                gravity = Gravity.BOTTOM
                setPadding((10f * dp).toInt(), (8f * dp).toInt(), (10f * dp).toInt(), (8f * dp).toInt())
                setOnClickListener {
                    bannerIdValue = id
                    prefs.edit().putString("ui_banner_id", id).apply()
                    populateBannerChoices()
                    showToast("Latar diganti ke $label")
                }
            }
            card.addView(TextView(this).apply {
                text = if (active) "✓ $label" else label
                setTextColor(Color.WHITE)
                textSize = 11.5f
                typeface = Typeface.DEFAULT_BOLD
            })
            row.addView(card)
        }
    }

    private fun populateJavaRuntimeCards() {
        val container = binding.dashContent.goptJavaRuntimeList
        container.removeAllViews()
        val dp = resources.displayMetrics.density
        val activeRt = prefs.getString(KEY_RUNTIME_ID, "internal-21") ?: "internal-21"
        class RtInfo(val id: String, val name: String, val ver: String, val major: String, val range: String, val arch: String)
        val items = listOf(
            RtInfo("internal-25", "Internal-25", "25.x (Eksperimental)", "25", "Snapshot terbaru", "arm64-v8a"),
            RtInfo("internal-21", "Internal-21", "21.x LTS", "21", "MC 1.20.5–1.21.4", "arm64-v8a"),
            RtInfo("internal-17", "Internal-17", "17.x LTS", "17", "MC 1.17–1.20.4", "arm64-v8a"),
            RtInfo("internal-8", "Internal-8", "1.8.0", "8", "MC ≤ 1.16.5", "arm64 / arm32")
        )
        items.forEach { rt ->
            val id = rt.id
            val name = rt.name
            val ver = rt.ver
            val major = rt.major
            val range = rt.range
            val arch = rt.arch
            val isActive = id == activeRt
            val card = LinearLayout(this).apply {
                orientation = LinearLayout.HORIZONTAL
                gravity = Gravity.CENTER_VERTICAL
                setBackgroundResource(if (isActive) R.drawable.bg_xora_note else R.drawable.bg_mc_inner_card)
                setPadding((14f * dp).toInt(), (11f * dp).toInt(), (14f * dp).toInt(), (11f * dp).toInt())
                layoutParams = LinearLayout.LayoutParams(
                    LinearLayout.LayoutParams.MATCH_PARENT,
                    LinearLayout.LayoutParams.WRAP_CONTENT
                ).apply { bottomMargin = (8f * dp).toInt() }
            }
            val info = LinearLayout(this).apply {
                orientation = LinearLayout.VERTICAL
                layoutParams = LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f).apply {
                    marginEnd = (10f * dp).toInt()
                }
            }
            info.addView(TextView(this).apply {
                text = name
                setTextColor(Color.WHITE)
                textSize = 13f
                typeface = Typeface.DEFAULT_BOLD
            })
            info.addView(TextView(this).apply {
                text = "${if (isActive) "Aktif" else "Bawaan"} · Versi: $ver · Kode: $major · $range · $arch"
                setTextColor(Color.parseColor("#C4FFFFFF"))
                textSize = 10.5f
            })
            val btn = androidx.appcompat.widget.AppCompatButton(this).apply {
                text = if (isActive) "Dipakai" else "Pilih"
                isAllCaps = false
                setTextColor(Color.WHITE)
                textSize = 11.5f
                typeface = Typeface.DEFAULT_BOLD
                setBackgroundResource(if (isActive) R.drawable.bg_xora_btn_active else R.drawable.bg_xora_btn_glass)
                setPadding((14f * dp).toInt(), 0, (14f * dp).toInt(), 0)
                layoutParams = LinearLayout.LayoutParams(
                    LinearLayout.LayoutParams.WRAP_CONTENT,
                    (32f * dp).toInt()
                )
                setOnClickListener {
                    viewModel.selectRuntime(id)
                    prefs.edit().putString(KEY_RUNTIME_ID, id).apply()
                    syncRuntimeHintLabel(id)
                    val prev = suppressSpinnerCallbacks
                    suppressSpinnerCallbacks = true
                    binding.dashContent.spinnerRuntime.setSelection(runtimeIds.indexOf(id).coerceAtLeast(0))
                    suppressSpinnerCallbacks = prev
                    runCatching { JavaCoreEngine.updateConfig(JSONObject().put("defaultRuntimeId", id).toString()) }
                    populateJavaRuntimeCards()
                    showToast("Runtime $name dipilih")
                }
            }
            card.addView(info)
            card.addView(btn)
            container.addView(card)
        }
    }

    private fun populateGamepadMappings() {
        val isGame = padMode == "game"
        binding.dashContent.btnPadModeGame.text = if (isGame) "✓ Dalam game" else "Dalam game"
        binding.dashContent.btnPadModeMenu.text = if (!isGame) "✓ Dalam menu" else "Dalam menu"
        binding.dashContent.btnPadModeGame.setBackgroundResource(if (isGame) R.drawable.bg_xora_btn_active else R.drawable.bg_xora_btn_glass)
        binding.dashContent.btnPadModeMenu.setBackgroundResource(if (!isGame) R.drawable.bg_xora_btn_active else R.drawable.bg_xora_btn_glass)

        val keys = listOf("A", "B", "X", "Y", "Menu", "View", "LB", "RB", "LT", "RT", "Atas", "Kiri", "Bawah", "Kanan", "L3", "R3")
        val defaultGame = listOf("Space", "Left Shift", "F1", "E", "Esc", "Tombol tengah mouse", "Scroll atas", "Scroll bawah", "Klik kanan mouse", "Klik kiri mouse", "F5", "F", "Q", "T", "Left Control", "")
        val defaultMenu = listOf("Klik kiri mouse", "Esc", "", "", "Esc", "", "", "", "", "", "", "", "", "", "", "")
        val defaults = if (isGame) defaultGame else defaultMenu
        val options = arrayOf("(Kosong)", "Space", "Left Shift", "Left Control", "Left Alt", "Esc", "Tab", "Enter", "W", "A", "S", "D", "E", "F", "Q", "T", "F1", "F5", "Klik kiri mouse", "Klik kanan mouse", "Tombol tengah mouse", "Scroll atas", "Scroll bawah")
        val prefKey = "nexora_gamepad_map_v1_${padMode}"
        val savedJson = runCatching { JSONArray(prefs.getString(prefKey, "[]") ?: "[]") }.getOrElse { JSONArray() }
        val currentMap = MutableList(keys.size) { i ->
            if (i < savedJson.length()) savedJson.optString(i, defaults[i]) else defaults[i]
        }

        val container = binding.dashContent.goptGamepadList
        container.removeAllViews()
        val dp = resources.displayMetrics.density
        keys.forEachIndexed { idx, keyName ->
            val bound = currentMap[idx]
            val row = LinearLayout(this).apply {
                orientation = LinearLayout.HORIZONTAL
                gravity = Gravity.CENTER_VERTICAL
                setBackgroundResource(R.drawable.bg_mc_inner_card)
                setPadding((12f * dp).toInt(), (9f * dp).toInt(), (10f * dp).toInt(), (9f * dp).toInt())
                layoutParams = LinearLayout.LayoutParams(
                    LinearLayout.LayoutParams.MATCH_PARENT,
                    LinearLayout.LayoutParams.WRAP_CONTENT
                ).apply { bottomMargin = (6f * dp).toInt() }
            }
            val badge = TextView(this).apply {
                text = when (keyName) { "Menu" -> "☰"; "View" -> "❐"; else -> keyName }
                setTextColor(Color.WHITE)
                textSize = 11f
                typeface = Typeface.DEFAULT_BOLD
                gravity = Gravity.CENTER
                setBackgroundResource(R.drawable.bg_xora_pad_badge)
                minWidth = (42f * dp).toInt()
                setPadding((8f * dp).toInt(), (6f * dp).toInt(), (8f * dp).toInt(), (6f * dp).toInt())
                layoutParams = LinearLayout.LayoutParams(
                    LinearLayout.LayoutParams.WRAP_CONTENT,
                    LinearLayout.LayoutParams.WRAP_CONTENT
                ).apply { marginEnd = (10f * dp).toInt() }
            }
            val label = TextView(this).apply {
                text = if (bound.isNotBlank()) "Tombol: $bound" else "Tidak ada tombol yang diatur"
                setTextColor(if (bound.isNotBlank()) Color.WHITE else Color.parseColor("#B0FFFFFF"))
                textSize = 12f
                layoutParams = LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f)
            }
            val btnReset = TextView(this).apply {
                text = "↺"
                setTextColor(Color.WHITE)
                textSize = 14f
                typeface = Typeface.DEFAULT_BOLD
                gravity = Gravity.CENTER
                setBackgroundResource(R.drawable.bg_xora_row_card)
                layoutParams = LinearLayout.LayoutParams((32f * dp).toInt(), (32f * dp).toInt()).apply {
                    marginEnd = (6f * dp).toInt()
                }
                setOnClickListener {
                    currentMap[idx] = defaults[idx]
                    prefs.edit().putString(prefKey, JSONArray(currentMap).toString()).apply()
                    populateGamepadMappings()
                    showToast("Tombol $keyName dikembalikan")
                }
            }
            val btnEdit = TextView(this).apply {
                text = "▸"
                setTextColor(Color.WHITE)
                textSize = 14f
                typeface = Typeface.DEFAULT_BOLD
                gravity = Gravity.CENTER
                setBackgroundResource(R.drawable.bg_xora_row_card)
                layoutParams = LinearLayout.LayoutParams((32f * dp).toInt(), (32f * dp).toInt())
                setOnClickListener {
                    AlertDialog.Builder(this@MainActivity)
                        .setTitle("Ubah tombol $keyName")
                        .setItems(options) { _, which ->
                            val picked = if (which == 0) "" else options[which]
                            currentMap[idx] = picked
                            prefs.edit().putString(prefKey, JSONArray(currentMap).toString()).apply()
                            populateGamepadMappings()
                            showToast("$keyName → ${if (picked.isBlank()) "Kosong" else picked}")
                        }
                        .setNegativeButton("Batal", null)
                        .show()
                }
            }
            row.addView(badge)
            row.addView(label)
            row.addView(btnReset)
            row.addView(btnEdit)
            container.addView(row)
        }
    }

    private fun populateKontrolSettings() {
        val container = binding.dashContent.goptSecControls
        container.removeAllViews()
        val dp = resources.displayMetrics.density

        fun addSwitchRow(key: String, title: String, desc: String, defaultVal: Boolean) {
            val row = LinearLayout(this).apply {
                orientation = LinearLayout.HORIZONTAL
                gravity = Gravity.CENTER_VERTICAL
                setBackgroundResource(R.drawable.bg_mc_inner_card)
                setPadding((14f * dp).toInt(), (11f * dp).toInt(), (14f * dp).toInt(), (11f * dp).toInt())
                layoutParams = LinearLayout.LayoutParams(
                    LinearLayout.LayoutParams.MATCH_PARENT,
                    LinearLayout.LayoutParams.WRAP_CONTENT
                ).apply { bottomMargin = (8f * dp).toInt() }
            }
            val textCol = LinearLayout(this).apply {
                orientation = LinearLayout.VERTICAL
                layoutParams = LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f).apply {
                    marginEnd = (10f * dp).toInt()
                }
            }
            textCol.addView(TextView(this).apply { text = title; setTextColor(Color.WHITE); textSize = 13f; typeface = Typeface.DEFAULT_BOLD })
            if (desc.isNotBlank()) textCol.addView(TextView(this).apply { text = desc; setTextColor(Color.parseColor("#B8FFFFFF")); textSize = 10.5f })
            val cb = CheckBox(this).apply {
                background = null
                setButtonDrawable(R.drawable.bg_xora_switch_selector)
                CompoundButtonCompat.setButtonTintList(this, null)
                setPadding(0, 0, 0, 0)
                isChecked = prefs.getBoolean("kontrol_$key", defaultVal)
                minimumWidth = 0; minimumHeight = 0; minWidth = 0; minHeight = 0
                setOnCheckedChangeListener { _, checked ->
                    prefs.edit().putBoolean("kontrol_$key", checked).apply()
                    if (key == "gesture_control" || key == "gyro_control") populateKontrolSettings()
                }
            }
            row.addView(textCol); row.addView(cb); container.addView(row)
        }

        fun addSliderRow(key: String, title: String, desc: String, defaultVal: Int, minVal: Int, maxVal: Int, unit: String, enabled: Boolean = true) {
            val row = LinearLayout(this).apply {
                orientation = LinearLayout.VERTICAL
                alpha = if (enabled) 1f else 0.45f
                setBackgroundResource(R.drawable.bg_mc_inner_card)
                setPadding((14f * dp).toInt(), (11f * dp).toInt(), (14f * dp).toInt(), (11f * dp).toInt())
                layoutParams = LinearLayout.LayoutParams(
                    LinearLayout.LayoutParams.MATCH_PARENT,
                    LinearLayout.LayoutParams.WRAP_CONTENT
                ).apply { bottomMargin = (8f * dp).toInt() }
            }
            val top = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL; gravity = Gravity.CENTER_VERTICAL }
            val textCol = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL; layoutParams = LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f) }
            textCol.addView(TextView(this).apply { text = title; setTextColor(Color.WHITE); textSize = 13f; typeface = Typeface.DEFAULT_BOLD })
            if (desc.isNotBlank()) textCol.addView(TextView(this).apply { text = desc; setTextColor(Color.parseColor("#B8FFFFFF")); textSize = 10.5f })
            val curVal = prefs.getInt("kontrol_$key", defaultVal).coerceIn(minVal, maxVal)
            val valLabel = TextView(this).apply { text = "$curVal$unit"; setTextColor(Color.parseColor("#FFD27A")); textSize = 11f; typeface = Typeface.MONOSPACE }
            top.addView(textCol); top.addView(valLabel)
            val seek = SeekBar(this).apply {
                max = (maxVal - minVal).coerceAtLeast(1)
                progress = curVal - minVal
                isEnabled = enabled
                setOnSeekBarChangeListener(object : SeekBar.OnSeekBarChangeListener {
                    override fun onProgressChanged(s: SeekBar?, p: Int, fromUser: Boolean) { valLabel.text = "${minVal + p}$unit" }
                    override fun onStartTrackingTouch(s: SeekBar?) = Unit
                    override fun onStopTrackingTouch(s: SeekBar?) {
                        prefs.edit().putInt("kontrol_$key", minVal + progress).apply()
                    }
                })
            }
            row.addView(top); row.addView(seek); container.addView(row)
        }

        fun addSelectRow(key: String, title: String, desc: String, options: List<String>, defaultVal: String, enabled: Boolean = true) {
            val row = LinearLayout(this).apply {
                orientation = LinearLayout.HORIZONTAL
                gravity = Gravity.CENTER_VERTICAL
                alpha = if (enabled) 1f else 0.45f
                setBackgroundResource(R.drawable.bg_mc_inner_card)
                setPadding((14f * dp).toInt(), (11f * dp).toInt(), (14f * dp).toInt(), (11f * dp).toInt())
                layoutParams = LinearLayout.LayoutParams(
                    LinearLayout.LayoutParams.MATCH_PARENT,
                    LinearLayout.LayoutParams.WRAP_CONTENT
                ).apply { bottomMargin = (8f * dp).toInt() }
            }
            val cur = prefs.getString("kontrol_$key", defaultVal) ?: defaultVal
            val textCol = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL; layoutParams = LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f).apply { marginEnd = (10f * dp).toInt() } }
            textCol.addView(TextView(this).apply { text = title; setTextColor(Color.WHITE); textSize = 13f; typeface = Typeface.DEFAULT_BOLD })
            if (desc.isNotBlank()) textCol.addView(TextView(this).apply { text = desc; setTextColor(Color.parseColor("#B8FFFFFF")); textSize = 10.5f })
            val btn = androidx.appcompat.widget.AppCompatButton(this).apply {
                text = cur; isAllCaps = false; isEnabled = enabled; setTextColor(Color.parseColor("#FFD27A")); textSize = 11.5f; typeface = Typeface.DEFAULT_BOLD
                setBackgroundResource(R.drawable.bg_xora_btn_glass)
                setPadding((12f * dp).toInt(), 0, (12f * dp).toInt(), 0)
                layoutParams = LinearLayout.LayoutParams(LinearLayout.LayoutParams.WRAP_CONTENT, (32f * dp).toInt())
                setOnClickListener {
                    AlertDialog.Builder(this@MainActivity)
                        .setTitle(title)
                        .setItems(options.toTypedArray()) { _, which ->
                            prefs.edit().putString("kontrol_$key", options[which]).apply()
                            populateKontrolSettings()
                        }.show()
                }
            }
            row.addView(textCol); row.addView(btn); container.addView(row)
        }

        val gestOn = prefs.getBoolean("kontrol_gesture_control", false)
        val gyroOn = prefs.getBoolean("kontrol_gyro_control", false)

        addSwitchRow("physical_mouse", "Mouse fisik", "Saat tersambung, kursor virtual mati dan kursor sistem yang dipakai", true)
        addSelectRow("ime_shortcut", "Pintasan IME keyboard", "Ikat tombol untuk memanggil keyboard saat bermain", listOf("Belum terikat", "F6", "F7", "F8"), "Belum terikat")
        addSliderRow("msize", "Ukuran mouse virtual", "", 24, 12, 40, " dp")
        addSwitchRow("hide_virtual_mouse", "Sembunyikan mouse virtual", "Tidak memengaruhi mouse fisik atau kontrol geser", false)
        addSwitchRow("touchpad_mode", "Mode touchpad", "Ketuk untuk klik kiri, tekan lama untuk menahan klik kiri", true)
        addSelectRow("mouse_mode", "Mode kontrol mouse", "Geser layar atau ketuk langsung untuk memindahkan kursor", listOf("Kontrol geser", "Kontrol ketuk"), "Kontrol geser")
        addSliderRow("vsens", "Sensitivitas mouse virtual", "Kecepatan kursor di mode normal", 101, 25, 300, "%")
        addSliderRow("csens", "Sensitivitas mouse ditangkap", "Kecepatan gerak tampilan game", 100, 25, 300, "%")
        addSliderRow("hold_ms", "Penundaan tekan lama", "Waktu untuk mengenali tekan lama di layar", 300, 100, 1000, " ms")
        addSwitchRow("gesture_control", "Kontrol gestur", "Sentuh dan tekan lama seperti Bedrock Edition", false)
        addSelectRow("touch_action", "Tindakan saat disentuh", "Dipicu saat menyentuh layar", listOf("Klik kanan", "Klik kiri"), "Klik kanan", gestOn)
        addSelectRow("hold_action", "Tindakan saat tekan lama", "Dipicu saat menekan lama", listOf("Klik kiri", "Klik kanan"), "Klik kiri", gestOn)
        addSliderRow("ghold_ms", "Penundaan gestur tekan lama", "Waktu untuk mengenali gestur tekan lama", 300, 100, 1000, " ms", gestOn)
        addSwitchRow("gyro_control", "Kontrol giroskop", "Gerakkan kamera dengan memutar perangkat", false)
        addSliderRow("gsens", "Sensitivitas giroskop", "", 100, 25, 300, "%", gyroOn)
        addSliderRow("grate_ms", "Laju sampel giroskop", "Makin cepat makin real-time, lebih boros daya", 16, 5, 50, " ms", gyroOn)
        addSwitchRow("gyro_smooth", "Haluskan gerakan giroskop", "Mengurangi getaran, menambah sedikit latensi", true)
        addSliderRow("gwin", "Jendela penghalusan", "Makin besar makin halus, respons lebih lambat", 4, 1, 10, "", gyroOn)
        addSwitchRow("invert_x", "Balikkan sumbu X", "Arah kiri dan kanan dibalik", false)
        addSwitchRow("invert_y", "Balikkan sumbu Y", "Arah atas dan bawah dibalik", false)

        // Control Layout Manager section (persisted to control_layouts/layouts_index.json & used live in GameActivity)
        val app: NexoraApplication = application as NexoraApplication
        val layoutsDir: File = app.storageManager.controlLayoutsDir
        val store: ControlLayoutStore = ControlLayoutManager.loadAll(layoutsDir)
        val activeIdx: Int = store.safeActiveIndex
        val activeLayout: ControlLayout = store.activeLayout

        val headerCard = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setBackgroundResource(R.drawable.bg_mc_inner_card)
            setPadding((14f * dp).toInt(), (12f * dp).toInt(), (14f * dp).toInt(), (12f * dp).toInt())
            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
            ).apply {
                topMargin = (6f * dp).toInt()
                bottomMargin = (8f * dp).toInt()
            }
        }
        headerCard.addView(TextView(this).apply {
            text = "Layout kontrol"
            setTextColor(Color.WHITE)
            textSize = 14f
            typeface = Typeface.DEFAULT_BOLD
        })
        headerCard.addView(TextView(this).apply {
            text = "Atur, impor, duplikat, dan edit tata letak tombol sentuh yang dipakai saat bermain."
            setTextColor(Color.parseColor("#B8FFFFFF"))
            textSize = 10.5f
            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
            ).apply {
                topMargin = (2f * dp).toInt()
                bottomMargin = (10f * dp).toInt()
            }
        })

        // Toolbar row: Segarkan / Impor JSON / Buat baru
        val toolbarRow = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
            ).apply { bottomMargin = (10f * dp).toInt() }
        }
        fun addToolBtn(label: String, accent: Boolean = false, marginStart: Boolean = false, onClick: () -> Unit) {
            toolbarRow.addView(androidx.appcompat.widget.AppCompatButton(this).apply {
                text = label
                isAllCaps = false
                setTextColor(Color.WHITE)
                textSize = 11f
                typeface = Typeface.DEFAULT_BOLD
                backgroundTintList = null
                stateListAnimator = null
                setBackgroundResource(if (accent) R.drawable.bg_xora_btn_active else R.drawable.bg_xora_btn_glass)
                minHeight = 0
                minimumHeight = 0
                minWidth = 0
                minimumWidth = 0
                setPadding((10f * dp).toInt(), (6f * dp).toInt(), (10f * dp).toInt(), (6f * dp).toInt())
                layoutParams = LinearLayout.LayoutParams(
                    LinearLayout.LayoutParams.WRAP_CONTENT,
                    (32f * dp).toInt()
                ).apply {
                    if (marginStart) leftMargin = (6f * dp).toInt()
                }
                setOnClickListener { onClick() }
            })
        }
        addToolBtn("⟳ Segarkan") {
            populateKontrolSettings()
            showToast("Daftar layout disegarkan")
        }
        addToolBtn("+ Impor JSON", marginStart = true) {
            importControlLayoutLauncher.launch(arrayOf("application/json", "text/plain", "*/*"))
        }
        addToolBtn("+ Buat baru", accent = true, marginStart = true) {
            val input = EditText(this).apply { hint = "Nama layout baru" }
            AlertDialog.Builder(this@MainActivity)
                .setTitle("Buat layout kontrol baru")
                .setView(input)
                .setPositiveButton("Buat") { _, _ ->
                    val name = input.text?.toString()?.trim().orEmpty().ifBlank { "layout baru" }
                    ControlLayoutManager.createLayout(layoutsDir, name = name)
                    populateKontrolSettings()
                    showToast("Layout '$name' dibuat")
                }
                .setNegativeButton("Batal", null)
                .show()
        }
        headerCard.addView(toolbarRow)

        // Saved layout rows
        store.layouts.forEachIndexed { idx: Int, item: ControlLayout ->
            val isSelected = idx == activeIdx
            val itemRow = LinearLayout(this).apply {
                orientation = LinearLayout.HORIZONTAL
                gravity = Gravity.CENTER_VERTICAL
                setBackgroundResource(if (isSelected) R.drawable.bg_xora_part_ok else R.drawable.bg_xora_part)
                setPadding((10f * dp).toInt(), (8f * dp).toInt(), (10f * dp).toInt(), (8f * dp).toInt())
                layoutParams = LinearLayout.LayoutParams(
                    LinearLayout.LayoutParams.MATCH_PARENT,
                    LinearLayout.LayoutParams.WRAP_CONTENT
                ).apply { bottomMargin = (6f * dp).toInt() }
                setOnClickListener {
                    ControlLayoutManager.setActiveIndex(layoutsDir, idx)
                    populateKontrolSettings()
                }
            }
            val metaCol = LinearLayout(this).apply {
                orientation = LinearLayout.VERTICAL
                layoutParams = LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f).apply {
                    marginEnd = (8f * dp).toInt()
                }
            }
            metaCol.addView(TextView(this).apply {
                text = (if (isSelected) "◉ " else "○ ") + item.n
                setTextColor(Color.WHITE)
                textSize = 12.5f
                typeface = Typeface.DEFAULT_BOLD
            })
            metaCol.addView(TextView(this).apply {
                text = "v${item.v} · ${item.layers.size} lapisan · ${item.totalButtons()} tombol · oleh ${item.by}"
                setTextColor(Color.parseColor("#D4D4DC"))
                textSize = 10f
            })
            itemRow.addView(metaCol)

            fun addRowIconBtn(label: String, enabled: Boolean = true, onClick: () -> Unit) {
                itemRow.addView(androidx.appcompat.widget.AppCompatButton(this).apply {
                    text = label
                    isAllCaps = false
                    isEnabled = enabled
                    alpha = if (enabled) 1f else 0.4f
                    setTextColor(Color.WHITE)
                    textSize = 10.5f
                    backgroundTintList = null
                    stateListAnimator = null
                    setBackgroundResource(R.drawable.bg_xora_btn_glass)
                    minHeight = 0
                    minimumHeight = 0
                    minWidth = 0
                    minimumWidth = 0
                    setPadding((8f * dp).toInt(), (4f * dp).toInt(), (8f * dp).toInt(), (4f * dp).toInt())
                    layoutParams = LinearLayout.LayoutParams(
                        LinearLayout.LayoutParams.WRAP_CONTENT,
                        (28f * dp).toInt()
                    ).apply { leftMargin = (4f * dp).toInt() }
                    setOnClickListener { onClick() }
                })
            }

            addRowIconBtn("Salin") {
                ControlLayoutManager.createLayout(layoutsDir, name = "${item.n} salinan", template = item)
                populateKontrolSettings()
                showToast("Layout disalin")
            }
            addRowIconBtn("Hapus", enabled = store.layouts.size > 1) {
                AlertDialog.Builder(this@MainActivity)
                    .setTitle("Hapus layout ini?")
                    .setMessage("Layout '${item.n}' akan dihapus dari daftar.")
                    .setPositiveButton("Hapus") { _, _ ->
                        ControlLayoutManager.deleteLayout(layoutsDir, idx)
                        populateKontrolSettings()
                        showToast("Layout '${item.n}' dihapus")
                    }
                    .setNegativeButton("Batal", null)
                    .show()
            }
            headerCard.addView(itemRow)
        }

        // Selected layout detail & primary actions
        val infoBox = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setBackgroundResource(R.drawable.bg_xora_part)
            setPadding((10f * dp).toInt(), (8f * dp).toInt(), (10f * dp).toInt(), (8f * dp).toInt())
            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
            ).apply {
                topMargin = (4f * dp).toInt()
                bottomMargin = (8f * dp).toInt()
            }
        }
        infoBox.addView(TextView(this).apply {
            text = "Aktif: ${activeLayout.n} (v${activeLayout.v}) · ${activeLayout.totalButtons()} tombol"
            setTextColor(Color.parseColor("#FFD27A"))
            textSize = 11.5f
            typeface = Typeface.DEFAULT_BOLD
        })
        infoBox.addView(TextView(this).apply {
            text = activeLayout.d
            setTextColor(Color.parseColor("#D4D4DC"))
            textSize = 10.5f
        })
        headerCard.addView(infoBox)

        val primaryActionsRow = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
        }
        val shareBtn = androidx.appcompat.widget.AppCompatButton(this).apply {
            text = "Bagikan JSON"
            isAllCaps = false
            setTextColor(Color.WHITE)
            textSize = 11.5f
            typeface = Typeface.DEFAULT_BOLD
            backgroundTintList = null
            stateListAnimator = null
            setBackgroundResource(R.drawable.bg_xora_btn_glass)
            setPadding((12f * dp).toInt(), 0, (12f * dp).toInt(), 0)
            layoutParams = LinearLayout.LayoutParams(LinearLayout.LayoutParams.WRAP_CONTENT, (36f * dp).toInt())
            setOnClickListener {
                val jsonText = ControlLayoutManager.exportLayoutJson(activeLayout)
                val sendIntent = Intent(Intent.ACTION_SEND).apply {
                    type = "text/plain"
                    putExtra(Intent.EXTRA_SUBJECT, "Xora Control Layout: ${activeLayout.n}")
                    putExtra(Intent.EXTRA_TEXT, jsonText)
                }
                startActivity(Intent.createChooser(sendIntent, "Bagikan layout kontrol"))
            }
        }
        val editBtn = androidx.appcompat.widget.AppCompatButton(this).apply {
            text = "Edit layout kontrol"
            isAllCaps = false
            setTextColor(Color.WHITE)
            textSize = 11.5f
            typeface = Typeface.DEFAULT_BOLD
            backgroundTintList = null
            stateListAnimator = null
            setBackgroundResource(R.drawable.bg_xora_btn_active)
            setPadding((14f * dp).toInt(), 0, (14f * dp).toInt(), 0)
            layoutParams = LinearLayout.LayoutParams(0, (36f * dp).toInt(), 1f).apply {
                leftMargin = (8f * dp).toInt()
            }
            setOnClickListener {
                ControlLayoutEditorDialog(
                    activity = this@MainActivity,
                    layout = activeLayout,
                    onSave = { updatedLayers ->
                        ControlLayoutManager.updateLayers(layoutsDir, activeIdx, updatedLayers)
                        populateKontrolSettings()
                    }
                ).show()
            }
        }
        primaryActionsRow.addView(shareBtn)
        primaryActionsRow.addView(editBtn)
        headerCard.addView(primaryActionsRow)
        container.addView(headerCard)
    }

    private fun openExportSettingsDialog() {
        val json = JSONObject()
            .put("defaultRuntimeId", prefs.getString(KEY_RUNTIME_ID, "internal-21"))
            .put("defaultRendererId", prefs.getString(KEY_RENDERER_ID, "gl4es"))
            .put("maxMemoryMb", currentRamMb)
            .put("resolutionWidth", currentResolutionW)
            .put("resolutionHeight", currentResolutionH)
            .put("fullscreenOnLaunch", prefs.getBoolean(KEY_FULLSCREEN, true))
            .put("showWelcomeOnStartup", prefs.getBoolean(KEY_SHOW_WELCOME, true))
            .put("touchOverlayDefault", prefs.getBoolean(KEY_TOUCH_OVERLAY, true))
            .put("language", currentLanguage)
            .put("accentColor", accentColorHex)
            .put("blurPx", blurPxValue)
            .put("animSpeed", animSpeedValue)
            .toString(2)
        AlertDialog.Builder(this)
            .setTitle("Ekspor Pengaturan (JSON)")
            .setMessage(json)
            .setPositiveButton("Salin") { _, _ ->
                val cm = getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
                cm.setPrimaryClip(ClipData.newPlainText("Nexora Settings", json))
                showToast("JSON pengaturan disalin")
            }
            .setNegativeButton("Tutup", null)
            .show()
    }

    private fun openImportSettingsDialog() {
        val input = EditText(this).apply { hint = "Tempel JSON pengaturan di sini…" }
        AlertDialog.Builder(this)
            .setTitle("Impor Pengaturan (JSON)")
            .setView(input)
            .setPositiveButton("Terapkan") { _, _ ->
                val raw = input.text?.toString()?.trim().orEmpty()
                runCatching {
                    val obj = JSONObject(raw)
                    val ed = prefs.edit()
                    if (obj.has("maxMemoryMb")) ed.putInt(KEY_RAM_MB, obj.getInt("maxMemoryMb"))
                    if (obj.has("resolutionWidth")) ed.putInt(KEY_RES_W, obj.getInt("resolutionWidth"))
                    if (obj.has("resolutionHeight")) ed.putInt(KEY_RES_H, obj.getInt("resolutionHeight"))
                    if (obj.has("defaultRuntimeId")) ed.putString(KEY_RUNTIME_ID, obj.getString("defaultRuntimeId"))
                    if (obj.has("defaultRendererId")) ed.putString(KEY_RENDERER_ID, obj.getString("defaultRendererId"))
                    if (obj.has("language")) ed.putString(KEY_LANGUAGE, obj.getString("language"))
                    if (obj.has("accentColor")) ed.putString("ui_accent_color", obj.getString("accentColor"))
                    if (obj.has("blurPx")) ed.putInt("ui_blur_px", obj.getInt("blurPx"))
                    if (obj.has("animSpeed")) ed.putString("ui_anim_speed", obj.getString("animSpeed"))
                    ed.apply()
                    loadLocalPreferences()
                    showToast("Pengaturan berhasil diimpor")
                }.onFailure { showToast("JSON tidak valid") }
            }
            .setNegativeButton("Batal", null)
            .show()
    }

    private fun openExportAccountsDialog() {
        lifecycleScope.launch {
            val raw = withContext(Dispatchers.IO) { runCatching { JavaCoreEngine.listAllAccounts() }.getOrDefault("{}") }
            AlertDialog.Builder(this@MainActivity)
                .setTitle("Export Akun (JSON)")
                .setMessage(raw)
                .setPositiveButton("Salin") { _, _ ->
                    val cm = getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
                    cm.setPrimaryClip(ClipData.newPlainText("Nexora Accounts", raw))
                    showToast("Daftar akun disalin")
                }
                .setNegativeButton("Tutup", null)
                .show()
        }
    }

    private fun openImportAccountsDialog() {
        val input = EditText(this).apply { hint = "Tempel JSON daftar akun offline…" }
        AlertDialog.Builder(this)
            .setTitle("Import Akun Offline")
            .setView(input)
            .setPositiveButton("Impor") { _, _ ->
                val raw = input.text?.toString()?.trim().orEmpty()
                lifecycleScope.launch {
                    val count = withContext(Dispatchers.IO) {
                        runCatching {
                            val obj = JSONObject(raw)
                            val arr = obj.optJSONArray("offlineAccounts") ?: obj.optJSONArray("accounts") ?: JSONArray()
                            var added = 0
                            for (i in 0 until arr.length()) {
                                val item = arr.optJSONObject(i) ?: continue
                                val type = item.optString("accountType", "OFFLINE")
                                if (!type.equals("OFFLINE", ignoreCase = true)) continue
                                val u = item.optString("username").orEmpty()
                                if (u.matches(Regex("^\\w{3,16}$"))) {
                                    runCatching { JavaCoreEngine.addOfflineAccount(u); added++ }
                                }
                            }
                            added
                        }.getOrDefault(0)
                    }
                    refreshAccountsUI()
                    showToast(if (count > 0) "$count akun offline diimpor" else "Tidak ada akun valid ditemukan")
                }
            }
            .setNegativeButton("Batal", null)
            .show()
    }

    private fun updateMenuTabStyles() {
        val effectiveTab = if (activeTab == DashTab.MANAGER) previousTabBeforeManager else activeTab
        val pairs = listOf(
            binding.tabBtnDashboard to (stageState == StageState.DASH && effectiveTab == DashTab.DASHBOARD),
            binding.tabBtnGameOptions to (stageState == StageState.DASH && effectiveTab == DashTab.GAME_OPTIONS),
            binding.tabBtnAccounts to (stageState == StageState.DASH && effectiveTab == DashTab.ACCOUNTS),
            binding.tabBtnContent to (stageState == StageState.DASH && effectiveTab == DashTab.CONTENT),
            binding.tabBtnDisplay to (stageState == StageState.DASH && effectiveTab == DashTab.DISPLAY)
        )
        pairs.forEach { (btn, isActive) ->
            btn.setBackgroundResource(if (isActive) R.drawable.bg_mc_menu_btn_active else R.drawable.bg_mc_menu_btn)
        }
    }

    private fun setResolution(w: Int, h: Int) {
        currentResolutionW = w
        currentResolutionH = h
        prefs.edit().putInt(KEY_RES_W, w).putInt(KEY_RES_H, h).apply()
        updateResolutionStyles()
        showToast("Resolusi diatur ke ${w}×${h}")
    }

    private fun updateResolutionStyles() {
        binding.dashContent.tvResolutionLabel.text = "${currentResolutionW}×${currentResolutionH}"
        val map = listOf(
            Triple(binding.dashContent.btnRes720, 1280, 720),
            Triple(binding.dashContent.btnRes900, 1600, 900),
            Triple(binding.dashContent.btnRes1080, 1920, 1080),
            Triple(binding.dashContent.btnRes2400, 2400, 1080)
        )
        map.forEach { (btn, w, h) ->
            val active = currentResolutionW == w && currentResolutionH == h
            btn.setBackgroundResource(if (active) R.drawable.bg_xora_btn_active else R.drawable.bg_xora_btn_glass)
        }
    }

    private fun setStageState(next: StageState) {
        if (stageState == next) return
        stageState = next

        binding.panelMenuScroll.visibility = if (next == StageState.VER) View.GONE else View.VISIBLE
        binding.panelMenuFooter.visibility = if (next == StageState.SET) View.VISIBLE else View.GONE
        binding.panelVersionsScroll.visibility = if (next == StageState.VER) View.VISIBLE else View.GONE
        updateMenuTabStyles()
        updateCapsuleTexts()

        applyStageLayout(next, animate = true)
    }

    private fun applyStageLayout(state: StageState, animate: Boolean) {
        val stageW = binding.mcStage.width.toFloat()
        val stageH = binding.mcStage.height.toFloat()
        if (stageW <= 0f || stageH <= 0f) return
        val dp = resources.displayMetrics.density
        val isCompactH = stageH < 410f * dp
        val pad = (if (isCompactH) 10f else 16f) * dp
        val gearSize = (if (isCompactH) 44f else 50f) * dp
        val heroRatio = if (stageW < 760f * dp) 0.58f else 0.635f
        val dashSidebarW = (stageW * 0.25f).coerceIn(176f * dp, 232f * dp)
        val drawerW = (stageW * 0.42f).coerceIn(220f * dp, 290f * dp)

        val isSetOrVer = state == StageState.SET || state == StageState.VER
        val isHome = state == StageState.HOME
        val isAcc = state == StageState.ACC
        binding.panelMenuFooter.visibility = if (state == StageState.SET) View.VISIBLE else View.GONE

        val heroW = (stageW * heroRatio - pad * 1.5f).coerceAtLeast(180f * dp)
        val panelSetW = (stageW - (stageW * heroRatio + pad * 0.5f) - pad).coerceAtLeast(180f * dp)

        val bannerTarget = when (state) {
            StageState.HOME, StageState.ACC -> RectSpec(0f, 0f, stageW, stageH, 1f, 24f * dp)
            StageState.SET, StageState.VER -> RectSpec(pad, pad, heroW, stageH - pad * 2f, 1f, 20f * dp)
            StageState.DASH -> RectSpec(0f, 0f, stageW, stageH, 0f, 24f * dp)
        }

        val capWHome = (232f * dp).coerceAtMost(stageW - pad * 2f)
        val capHHome = (if (isCompactH) 52f else 60f) * dp
        val capHSet = (if (isCompactH) 60f else 72f) * dp
        val capTarget = when (state) {
            StageState.HOME, StageState.ACC -> RectSpec((stageW - capWHome) * 0.5f, stageH - capHHome - (if (isCompactH) 18f else 26f) * dp, capWHome, capHHome, 1f)
            StageState.SET, StageState.VER -> RectSpec(pad + 12f * dp, stageH - capHSet - (if (isCompactH) 18f else 24f) * dp, (heroW - 24f * dp).coerceAtLeast(160f * dp), capHSet, 1f)
            StageState.DASH -> RectSpec(pad + 12f * dp, stageH - 70f * dp, capWHome, capHHome, 0f)
        }

        val panelTarget = when (state) {
            StageState.HOME, StageState.ACC -> RectSpec(stageW - gearSize - pad, pad, gearSize, gearSize, 0f)
            StageState.SET, StageState.VER -> RectSpec(stageW * heroRatio + pad * 0.5f, pad, panelSetW, stageH - pad * 2f, 1f)
            StageState.DASH -> RectSpec(pad, pad, dashSidebarW, stageH - pad * 2f, 1f)
        }

        val gearTarget = when (state) {
            StageState.HOME, StageState.ACC -> RectSpec(stageW - gearSize - pad, pad, gearSize, gearSize, 1f, gearRotation = 0f)
            StageState.SET, StageState.VER -> RectSpec(stageW - gearSize - pad - 8f * dp, pad + 6f * dp, gearSize, gearSize, 1f, gearRotation = 720f)
            StageState.DASH -> RectSpec(pad + 10f * dp, pad + 6f * dp, gearSize, gearSize, 1f, gearRotation = 1080f)
        }

        // Animated panel title (#ptitle): left-aligned in SET/VER, slides next to left gear in DASH
        binding.tvPanelTitle.text = if (state == StageState.VER) {
            "Versi"
        } else {
            getString(R.string.xora_settings_title)
        }
        val titleTargetX = when (state) {
            StageState.DASH -> gearSize + 16f * dp
            else -> 16f * dp
        }
        binding.tvPanelTitle.animate()
            .translationX(titleTargetX - 20f * dp)
            .alpha(if (isHome || isAcc) 0f else 1f)
            .setDuration(if (animate && !isReducedMotion()) 420L else 0L)
            .setInterpolator(morphInterpolator)
            .start()

        val dashLeft = pad + dashSidebarW + 10f * dp
        val dashTarget = when (state) {
            StageState.DASH -> RectSpec(dashLeft, pad, (stageW - dashLeft - pad).coerceAtLeast(200f * dp), stageH - pad * 2f, 1f, dashTx = 0f)
            else -> RectSpec(dashLeft, pad, (stageW - dashLeft - pad).coerceAtLeast(200f * dp), stageH - pad * 2f, 0f, dashTx = 56f * dp)
        }

        val showInlineDlBar = (isHome || isAcc) &&
            (lastDownloadState.active || lastDownloadState.failed || keepDlBarVisibleAfterDone)
        val dlBarTarget = RectSpec(
            left = capTarget.left,
            top = (capTarget.top + capTarget.height + 6f * dp).coerceAtMost(stageH - 30f * dp),
            width = capTarget.width.coerceAtLeast(160f * dp),
            height = 28f * dp,
            alpha = if (showInlineDlBar) 1f else 0f
        )

        // Toggle capsule internal layout
        binding.mcCapsuleInfo.visibility = if (isSetOrVer) View.VISIBLE else View.GONE
        binding.mcCapsuleDlBox.visibility = if (isSetOrVer && stageW >= 540f * dp) View.VISIBLE else View.GONE
        binding.mcCapsule.setBackgroundResource(
            if (isSetOrVer) R.drawable.bg_mc_glass_capsule_expanded else R.drawable.bg_mc_glass_capsule
        )
        binding.tvPlayBtnLabel.visibility = if (isSetOrVer) View.GONE else View.VISIBLE
        val playLp = binding.btnPlayCapsule.layoutParams as LinearLayout.LayoutParams
        val playBtnCircle = (if (isCompactH) 46f else 56f) * dp
        playLp.width = if (isSetOrVer) playBtnCircle.toInt() else (capWHome - 16f * dp).toInt()
        playLp.height = if (isSetOrVer) playBtnCircle.toInt() else (capHHome - 12f * dp).toInt()
        binding.btnPlayCapsule.layoutParams = playLp

        // Show/hide home tags & account chip (hide left Xora v1.0 while account drawer covers left edge)
        val showLeftTag = isHome
        val showRightTag = isHome || isAcc
        val showChip = isHome || isAcc
        val quickDur = if (animate && !isReducedMotion()) 240L else 0L
        binding.tagXoraVersion.animate().alpha(if (showLeftTag) 1f else 0f).setDuration(quickDur).start()
        binding.tagMcVersion.animate().alpha(if (showRightTag) 1f else 0f).setDuration(quickDur).start()
        binding.chipAccount.animate().alpha(if (showChip) 1f else 0f).setDuration(quickDur).start()
        binding.chipAccount.isClickable = showChip

        // Slide-in account drawer sized responsively for Landscape phones & tablets
        val drawerLp = binding.accDrawer.root.layoutParams as FrameLayout.LayoutParams
        drawerLp.width = drawerW.toInt()
        val targetDrawerLeft = if (isAcc) (8f * dp).toInt() else -(drawerW + 24f * dp).toInt()
        if (isAcc) {
            binding.accDrawer.root.visibility = View.VISIBLE
            animateAccDrawerItems()
        }
        val startDrawerLeft = drawerLp.leftMargin
        ValueAnimator.ofInt(startDrawerLeft, targetDrawerLeft).apply {
            duration = if (animate && !isReducedMotion()) 420L else 0L
            interpolator = morphInterpolator
            addUpdateListener { anim ->
                drawerLp.leftMargin = anim.animatedValue as Int
                binding.accDrawer.root.layoutParams = drawerLp
            }
            addListener(object : AnimatorListenerAdapter() {
                override fun onAnimationEnd(animation: Animator) {
                    if (stageState != StageState.ACC) binding.accDrawer.root.visibility = View.INVISIBLE
                }
            })
            start()
        }

        binding.mcPanel.visibility = View.VISIBLE
        binding.mcDashWorkspace.visibility = View.VISIBLE

        if (!animate || isReducedMotion()) {
            setFrameSpec(binding.mcBanner, bannerTarget)
            bannerCornerRadiusPx = bannerTarget.radiusPx
            binding.mcBanner.invalidateOutline()
            setFrameSpec(binding.mcCapsule, capTarget)
            setFrameSpec(binding.dlBarContainer, dlBarTarget)
            binding.dlBarContainer.visibility = if (showInlineDlBar) View.VISIBLE else View.INVISIBLE
            setFrameSpec(binding.mcPanel, panelTarget)
            setFrameSpec(binding.btnGear, gearTarget)
            binding.btnGear.rotation = gearTarget.gearRotation
            setFrameSpec(binding.mcDashWorkspace, dashTarget)
            binding.mcDashWorkspace.translationX = dashTarget.dashTx
            binding.mcPanel.visibility = if (isHome || isAcc) View.INVISIBLE else View.VISIBLE
            binding.mcDashWorkspace.visibility = if (state == StageState.DASH) View.VISIBLE else View.INVISIBLE
            return
        }

        if (isSetOrVer || state == StageState.DASH) {
            animateMenuButtonsStaggered()
        }

        val bannerStart = readFrameSpec(binding.mcBanner, bannerCornerRadiusPx)
        val capStart = readFrameSpec(binding.mcCapsule)
        val panelStart = readFrameSpec(binding.mcPanel)
        val gearStart = readFrameSpec(binding.btnGear, gearRotation = binding.btnGear.rotation)
        val dashStart = readFrameSpec(binding.mcDashWorkspace, dashTx = binding.mcDashWorkspace.translationX)

        activeAnimator?.cancel()
        activeAnimator = ValueAnimator.ofFloat(0f, 1f).apply {
            duration = 560L
            interpolator = morphInterpolator
            addUpdateListener { anim ->
                val t = anim.animatedValue as Float
                val b = lerpSpec(bannerStart, bannerTarget, t)
                setFrameSpec(binding.mcBanner, b)
                bannerCornerRadiusPx = b.radiusPx
                binding.mcBanner.invalidateOutline()

                setFrameSpec(binding.mcCapsule, lerpSpec(capStart, capTarget, t))
                setFrameSpec(binding.mcPanel, lerpSpec(panelStart, panelTarget, t))

                val g = lerpSpec(gearStart, gearTarget, t)
                setFrameSpec(binding.btnGear, g)
                binding.btnGear.rotation = g.gearRotation

                val d = lerpSpec(dashStart, dashTarget, t)
                setFrameSpec(binding.mcDashWorkspace, d)
                binding.mcDashWorkspace.translationX = d.dashTx
            }
            addListener(object : AnimatorListenerAdapter() {
                override fun onAnimationEnd(animation: Animator) {
                    setFrameSpec(binding.dlBarContainer, dlBarTarget)
                    binding.dlBarContainer.visibility = if (showInlineDlBar) View.VISIBLE else View.INVISIBLE
                    if (stageState == StageState.HOME || stageState == StageState.ACC) {
                        binding.mcPanel.visibility = View.INVISIBLE
                    }
                    if (stageState != StageState.DASH) {
                        binding.mcDashWorkspace.visibility = View.INVISIBLE
                    }
                }
            })
            start()
        }
    }

    private fun readFrameSpec(
        view: View,
        radiusPx: Float = 0f,
        gearRotation: Float = 0f,
        dashTx: Float = 0f
    ): RectSpec {
        val lp = view.layoutParams as FrameLayout.LayoutParams
        val w = if (lp.width > 0) lp.width.toFloat() else view.width.toFloat()
        val h = if (lp.height > 0) lp.height.toFloat() else view.height.toFloat()
        return RectSpec(
            left = lp.leftMargin.toFloat(),
            top = lp.topMargin.toFloat(),
            width = w,
            height = h,
            alpha = view.alpha,
            radiusPx = radiusPx,
            gearRotation = gearRotation,
            dashTx = dashTx
        )
    }

    private fun setFrameSpec(view: View, spec: RectSpec) {
        val lp = view.layoutParams as FrameLayout.LayoutParams
        lp.gravity = Gravity.TOP or Gravity.START
        lp.leftMargin = spec.left.toInt()
        lp.topMargin = spec.top.toInt()
        lp.width = spec.width.toInt().coerceAtLeast(1)
        lp.height = spec.height.toInt().coerceAtLeast(1)
        view.layoutParams = lp
        view.alpha = spec.alpha.coerceIn(0f, 1f)
    }

    private fun lerpSpec(a: RectSpec, b: RectSpec, t: Float): RectSpec = RectSpec(
        left = a.left + (b.left - a.left) * t,
        top = a.top + (b.top - a.top) * t,
        width = a.width + (b.width - a.width) * t,
        height = a.height + (b.height - a.height) * t,
        alpha = a.alpha + (b.alpha - a.alpha) * t,
        radiusPx = a.radiusPx + (b.radiusPx - a.radiusPx) * t,
        gearRotation = a.gearRotation + (b.gearRotation - a.gearRotation) * t,
        dashTx = a.dashTx + (b.dashTx - a.dashTx) * t
    )

    private fun estimateSizeMb(versionId: String): Int = when {
        versionId.startsWith("26.") || versionId.startsWith("25.") -> 640
        versionId.startsWith("1.21") -> 620
        versionId.startsWith("1.20") -> 560
        versionId.startsWith("1.19") -> 520
        versionId.startsWith("1.18") -> 480
        versionId.startsWith("1.17") -> 430
        versionId.startsWith("1.16") -> 380
        versionId.startsWith("1.12") -> 290
        versionId.startsWith("1.8") -> 240
        versionId.startsWith("1.7") -> 210
        else -> 450
    }

    private fun updateCapsuleTexts() {
        val hasVersion = selectedVersionId.isNotBlank()
        val inst = selectedInstance
        val matched = hasVersion && inst != null && inst.versionId == selectedVersionId
        val dl = lastDownloadState
        val isDownloadingThis = hasVersion && dl.active && dl.versionId == selectedVersionId
        binding.tvCapsuleVersionTitle.text = when {
            matched -> inst!!.name
            hasVersion -> "Java $selectedVersionId"
            else -> "Belum ada versi"
        }
        val loaderLabel = if (matched && inst != null && inst.modLoader != "vanilla") {
            " · ${LoaderCatalogClient.displayNameFor(inst.modLoader)}"
        } else ""
        binding.tvCapsuleVersionSub.text = when {
            hasVersion -> "Ukuran ± ${estimateSizeMb(selectedVersionId)} MB$loaderLabel"
            else -> "Pilih & unduh versi Minecraft"
        }
        binding.tagMcVersion.text = if (hasVersion) "Minecraft $selectedVersionId$loaderLabel" else "Belum ada versi"
        binding.tvPlayBtnLabel.text = if (hasVersion) getString(R.string.mc_play) else "Pilih Versi"
        binding.tvPanelPlayLabel.text = when {
            isDownloadingThis -> "Mengunduh ${dl.progress}%"
            matched -> "Main ${inst!!.versionId}"
            hasVersion -> "Pasang $selectedVersionId"
            else -> "Pilih Versi"
        }
        when {
            isDownloadingThis -> {
                binding.tvCapsuleDlLabel.text = dl.label.ifBlank { "Mengunduh ${dl.progress}%" }
                binding.pbCapsuleDl.progress = dl.progress.coerceIn(0, 100)
            }
            hasVersion && dl.failed && dl.versionId == selectedVersionId -> {
                binding.tvCapsuleDlLabel.text = dl.label.ifBlank { "Gagal mengunduh" }
                binding.pbCapsuleDl.progress = dl.progress.coerceIn(0, 100)
            }
            else -> {
                binding.tvCapsuleDlLabel.text = if (matched) "Sudah diunduh" else "Belum diunduh"
                binding.pbCapsuleDl.progress = if (matched) 100 else 0
            }
        }
    }

    private fun handlePlayOrInstallClick() {
        val dl = lastDownloadState
        if (dl.active) {
            showToast("Masih mengunduh, tunggu dulu")
            return
        }
        if (selectedVersionId.isBlank()) {
            showToast("Pilih dan unduh versi Minecraft terlebih dahulu")
            populateVersionPicker()
            if (mojangReleases.isEmpty()) loadMojangReleasesInBackground(activeVersionFilter)
            setStageState(StageState.VER)
            return
        }
        val inst = selectedInstance
        if (inst != null && inst.versionId == selectedVersionId) {
            ensureActiveAccountBeforePlay {
                recordPlaySession(inst.versionId)
                performLaunchSelectedInstance()
            }
        } else {
            // Stay right on the frosted-glass Xora UI (matching HTML prototype #bar & #dlt behavior)
            lastNotifiedCompletedVersion = null
            lastNotifiedFailedVersion = null
            keepDlBarVisibleAfterDone = false
            dlBarHideRunnable?.let { binding.dlBarContainer.removeCallbacks(it) }
            binding.pbBottomDl.progress = 0
            binding.tvBottomDlLabel.text = "Mengunduh 0%"
            if (stageState == StageState.HOME || stageState == StageState.ACC) {
                binding.dlBarContainer.visibility = View.VISIBLE
                binding.dlBarContainer.animate().alpha(1f).setDuration(if (isReducedMotion()) 0L else 220L).start()
            }
            viewModel.installMinecraftVersionWithProgress(selectedVersionId)
        }
    }

    private fun switchVersionFilter(filter: String) {
        activeVersionFilter = filter
        val buttons = listOf(
            binding.btnVerFilterRelease to "release",
            binding.btnVerFilterSnapshot to "snapshot",
            binding.btnVerFilterBeta to "old_beta",
            binding.btnVerFilterAlpha to "old_alpha",
            binding.btnVerFilterInstalled to "installed"
        )
        buttons.forEach { (btn, key) ->
            btn.setBackgroundResource(if (key == filter) R.drawable.bg_mc_menu_btn_active else R.drawable.bg_mc_menu_btn)
        }
        binding.tvVerCategoryHeader.text = when (filter) {
            "snapshot" -> "Versi Resmi Mojang (Snapshot)"
            "old_beta" -> "Versi Resmi Mojang (Old Beta)"
            "old_alpha" -> "Versi Resmi Mojang (Old Alpha)"
            "installed" -> "Hanya Instance Terpasang"
            else -> "Versi Resmi Mojang (Release)"
        }
        if (filter == "installed") {
            populateVersionPicker()
        } else {
            loadMojangReleasesInBackground(filter)
        }
    }

    private fun loadMojangReleasesInBackground(filter: String = activeVersionFilter) {
        val targetFilter = if (filter == "installed") "release" else filter
        lifecycleScope.launch {
            val releases = withContext(Dispatchers.IO) {
                runCatching {
                    val raw = JavaCoreEngine.fetchVersionManifest(false, targetFilter)
                    val arr = JSONObject(raw).optJSONArray("versions") ?: JSONArray()
                    (0 until arr.length()).mapNotNull { i ->
                        val o = arr.optJSONObject(i) ?: return@mapNotNull null
                        val id = o.optString("id")
                        if (id.isBlank()) null else MojangReleaseItem(id, o.optString("releaseTime"))
                    }
                }.getOrDefault(emptyList())
            }
            if (activeVersionFilter == filter) {
                mojangReleases = releases
                if (stageState == StageState.VER) populateVersionPicker()
                if (activeTab == DashTab.MANAGER && activeManagerMode == ManagerMode.VERSIONS) {
                    renderVersionsManager(forceRefresh = false)
                }
            }
        }
    }

    private fun populateVersionPicker() {
        val dp = resources.displayMetrics.density
        val q = verSearchQuery.lowercase(Locale.US)
        binding.verInstancesList.removeAllViews()
        val matchingInstances = installedInstances.filter { inst ->
            q.isBlank() || inst.name.lowercase(Locale.US).contains(q) || inst.versionId.lowercase(Locale.US).contains(q)
        }
        binding.tvVerInstancesHeader.visibility = if (matchingInstances.isNotEmpty()) View.VISIBLE else View.GONE
        binding.tvVerInstancesHeader.text = "Instance Terpasang (${matchingInstances.size})"

        matchingInstances.forEach { inst ->
            val active = selectedInstance?.id == inst.id && selectedVersionId == inst.versionId
            val loaderBadge = LoaderCatalogClient.displayNameFor(inst.modLoader)
            binding.verInstancesList.addView(
                createPickerRow(inst.name, "${inst.versionId} · $loaderBadge", active, dp) {
                    selectedInstance = inst
                    selectedVersionId = inst.versionId
                    prefs.edit().putString(KEY_SELECTED_VERSION, selectedVersionId).apply()
                    updateCapsuleTexts()
                    showToast("Instance ${inst.name} aktif")
                    setStageState(StageState.SET)
                }
            )
        }

        binding.verReleasesList.removeAllViews()
        if (activeVersionFilter == "installed") {
            val extraInstalled = installedVersionIds.filter { verId ->
                installedInstances.none { it.versionId == verId } &&
                    (q.isBlank() || verId.lowercase(Locale.US).contains(q))
            }.sortedDescending()
            extraInstalled.forEach { verId ->
                val active = selectedVersionId == verId
                binding.verReleasesList.addView(
                    createPickerRow("Java $verId", "Terpasang", active, dp) {
                        selectedVersionId = verId
                        selectedInstance = installedInstances.firstOrNull { it.versionId == verId }
                        prefs.edit().putString(KEY_SELECTED_VERSION, selectedVersionId).apply()
                        updateCapsuleTexts()
                        showToast("Java $verId dipilih")
                        setStageState(StageState.SET)
                    }
                )
            }
            if (matchingInstances.isEmpty() && extraInstalled.isEmpty()) {
                binding.verReleasesList.addView(TextView(this).apply {
                    text = if (q.isBlank()) "Belum ada versi terpasang. Pilih tab Release untuk mengunduh." else "Tidak ada versi terpasang cocok dengan '$verSearchQuery'."
                    setTextColor(Color.parseColor("#D4D4DC"))
                    textSize = 11.5f
                    setPadding((8f * dp).toInt(), (8f * dp).toInt(), (8f * dp).toInt(), (8f * dp).toInt())
                })
            }
            return
        }

        if (mojangReleases.isEmpty()) {
            binding.verReleasesList.addView(TextView(this).apply {
                text = "Memuat manifest resmi Mojang (fallback cache offline aktif)…"
                setTextColor(Color.parseColor("#D4D4DC"))
                textSize = 11.5f
                setPadding((8f * dp).toInt(), (8f * dp).toInt(), (8f * dp).toInt(), (8f * dp).toInt())
            })
            return
        }

        val filtered = mojangReleases.filter { rel ->
            q.isBlank() || rel.id.lowercase(Locale.US).contains(q) || rel.releaseTime.contains(q)
        }
        val limit = if (q.isBlank()) minOf(filtered.size, 80) else filtered.size
        filtered.take(limit).forEach { rel ->
            val installed = installedInstances.any { it.versionId == rel.id } || installedVersionIds.contains(rel.id)
            val active = selectedVersionId == rel.id
            val badge = if (installed) "Terpasang" else "${rel.releaseTime.take(4)} · Modloader ›"
            binding.verReleasesList.addView(
                createPickerRow("Java ${rel.id}", badge, active, dp) {
                    openVersionLoaderModal(rel.id, activeVersionFilter, rel.releaseTime)
                }
            )
        }
        if (filtered.size > limit) {
            binding.verReleasesList.addView(TextView(this).apply {
                text = "Menampilkan $limit dari ${filtered.size} versi. Gunakan kotak cari atau 'Kelola Versi Lengkap' untuk melihat semua."
                setTextColor(Color.parseColor("#D4D4DC"))
                textSize = 10.5f
                setPadding((8f * dp).toInt(), (6f * dp).toInt(), (8f * dp).toInt(), (10f * dp).toInt())
            })
        }
        if (filtered.isEmpty()) {
            binding.verReleasesList.addView(TextView(this).apply {
                text = "Tidak ditemukan versi cocok dengan '$verSearchQuery'."
                setTextColor(Color.parseColor("#D4D4DC"))
                textSize = 11.5f
                setPadding((8f * dp).toInt(), (8f * dp).toInt(), (8f * dp).toInt(), (8f * dp).toInt())
            })
        }
    }

    private fun setupVersionLoaderModalListeners() {
        val m = binding.versionLoaderModal
        m.btnVlClose.setOnClickListener { if (!vlInstalling) closeVersionLoaderModal() }
        m.btnVlCancel.setOnClickListener { if (!vlInstalling) closeVersionLoaderModal() }
        m.btnVlBack.setOnClickListener { if (!vlInstalling) showVlLoaderStep() }
        m.btnVlAvailRetry.setOnClickListener { loadVlAvailability() }
        m.btnVlVersionsRetry.setOnClickListener { openVlVersionStep(vlSelectedLoader) }
        m.btnVlInstall.setOnClickListener { handleVlInstall() }
        m.btnVlOpenOptiFineUrl.setOnClickListener {
            val rawUrl = vlManualOptiFineUrl ?: "https://optifine.net/downloads"
            runCatching {
                startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(rawUrl)))
            }.onFailure {
                showToast("Tidak dapat membuka browser untuk optifine.net")
            }
        }
        m.root.setOnClickListener {
            if (!vlInstalling) closeVersionLoaderModal()
        }
    }

    private fun openVersionLoaderModal(mcVersion: String, mcType: String, releaseTime: String) {
        vlMcVersion = mcVersion.trim()
        vlMcType = when (mcType) {
            "snapshot" -> "Snapshot"
            "old_beta" -> "Old Beta"
            "old_alpha" -> "Old Alpha"
            "installed" -> "Terpasang"
            else -> "Release"
        }
        vlMcReleaseTime = releaseTime.take(10)
        vlSelectedLoader = "vanilla"
        vlSelectedLoaderVersion = ""
        vlAvailability = emptyMap()
        vlVersions = emptyList()
        vlFabricApi = null
        vlManualOptiFineUrl = null
        vlInstalling = false

        val m = binding.versionLoaderModal
        val app = application as NexoraApplication
        val isInstalled = installedVersionIds.contains(vlMcVersion) || installedInstances.any { it.versionId == vlMcVersion }
        val abi = JavaCoreEngine.targetAbi()
        val javaReq = LoaderCatalogClient.inferJavaReqForMc(vlMcVersion, File(app.storageManager.baseDir, ".minecraft"))
        val freeText = runCatching {
            val st = StatFs(app.storageManager.internalDataDir.absolutePath)
            val gb = st.availableBytes.toDouble() / (1024.0 * 1024.0 * 1024.0)
            String.format(Locale.US, " · %.1f GB bebas", gb)
        }.getOrDefault("")

        m.tvVlMetaVersion.text = "MC $vlMcVersion ($vlMcType)"
        m.tvVlMetaDate.text = vlMcReleaseTime
        m.tvVlMetaDate.visibility = if (vlMcReleaseTime.isNotBlank()) View.VISIBLE else View.GONE
        m.tvVlMetaInstalled.text = if (isInstalled) "Terpasang" else "Belum terpasang"
        m.tvVlMetaInstalled.setBackgroundResource(if (isInstalled) R.drawable.bg_xora_status_pill_green else R.drawable.bg_xora_pill)
        m.tvVlMetaJava.text = "Java ${javaReq.major}"
        m.tvVlMetaAbiDisk.text = "$abi$freeText"
        m.tvVlJavaReason.text = javaReq.reason

        showVlLoaderStep()
        m.root.alpha = 0f
        m.root.visibility = View.VISIBLE
        m.root.animate().alpha(1f).setDuration(if (isReducedMotion()) 0L else 180L).start()
        loadVlAvailability()
    }

    private fun closeVersionLoaderModal() {
        vlLoadJob?.cancel()
        vlVersionsJob?.cancel()
        val m = binding.versionLoaderModal
        m.root.animate().alpha(0f).setDuration(if (isReducedMotion()) 0L else 140L)
            .withEndAction { m.root.visibility = View.GONE }
            .start()
    }

    private fun showVlLoaderStep() {
        vlStep = "loader"
        vlManualOptiFineUrl = null
        val m = binding.versionLoaderModal
        m.btnVlBack.visibility = View.GONE
        m.tvVlTitle.text = "Pilih Versi & Modloader"
        m.tvVlSubtitle.text = "Pilih platform untuk Minecraft Java Edition."
        m.vlStepLoader.visibility = View.VISIBLE
        m.vlStepVersion.visibility = View.GONE
        m.btnVlInstall.visibility = View.GONE
        m.tvVlInstallError.visibility = View.GONE
        m.btnVlCancel.text = "Batal"
        renderVlLoaderCards(loading = vlAvailability.isEmpty() && vlLoadJob?.isActive == true)
    }

    private fun loadVlAvailability() {
        vlLoadJob?.cancel()
        val ver = vlMcVersion
        if (ver.isBlank()) return
        val m = binding.versionLoaderModal
        m.vlAvailErrorRow.visibility = View.GONE
        renderVlLoaderCards(loading = true)
        vlLoadJob = lifecycleScope.launch {
            runCatching { LoaderCatalogClient.fetchAllLoadersAvailability(ver) }
                .onSuccess { list ->
                    if (vlMcVersion != ver) return@launch
                    vlAvailability = list.associateBy { it.loader }
                    val allErr = list.filter { it.loader != "vanilla" }.all { it.status == "error" }
                    m.vlAvailErrorRow.visibility = if (allErr) View.VISIBLE else View.GONE
                    m.tvVlAvailError.text = "Tidak dapat menjangkau server resmi modloader. Periksa koneksi internet."
                    renderVlLoaderCards(loading = false)
                }
                .onFailure { err ->
                    if (vlMcVersion != ver) return@launch
                    m.vlAvailErrorRow.visibility = View.VISIBLE
                    m.tvVlAvailError.text = err.message ?: "Gagal memeriksa ketersediaan modloader."
                    renderVlLoaderCards(loading = false)
                }
        }
    }

    private fun renderVlLoaderCards(loading: Boolean) {
        val container = binding.versionLoaderModal.vlLoaderGrid
        container.removeAllViews()
        val dp = resources.displayMetrics.density

        class LoaderDef(val id: String, val name: String, val sub: String, val source: String, val iconRes: Int)
        val defs = listOf(
            LoaderDef("vanilla", "Vanilla", "Minecraft Java Edition Original", "Mojang Official", R.drawable.ic_loader_vanilla),
            LoaderDef("optifine", "OptiFine", "Graphics Optimization & Shaders", "optifine.net", R.drawable.ic_loader_optifine),
            LoaderDef("fabric", "Fabric", "Lightweight Mod Loader", "meta.fabricmc.net", R.drawable.ic_loader_fabric),
            LoaderDef("forge", "Forge", "Minecraft Modding Platform", "files.minecraftforge.net", R.drawable.ic_loader_forge),
            LoaderDef("neoforge", "NeoForge", "Modern Modding Platform", "maven.neoforged.net", R.drawable.ic_loader_neoforge),
            LoaderDef("quilt", "Quilt", "Community Mod Loader", "meta.quiltmc.org", R.drawable.ic_loader_quilt)
        )

        defs.chunked(2).forEach { pair ->
            val row = LinearLayout(this).apply {
                orientation = LinearLayout.HORIZONTAL
                layoutParams = LinearLayout.LayoutParams(
                    LinearLayout.LayoutParams.MATCH_PARENT,
                    LinearLayout.LayoutParams.WRAP_CONTENT
                ).apply { bottomMargin = (8f * dp).toInt() }
            }
            pair.forEachIndexed { colIdx, def ->
                val info = vlAvailability[def.id]
                val status = when {
                    def.id == "vanilla" -> "official"
                    loading -> "checking"
                    else -> info?.status ?: "error"
                }
                val statusText = when (status) {
                    "official" -> "Official"
                    "checking" -> "Memeriksa..."
                    "available" -> "Tersedia (${info?.count ?: 0})"
                    "unavailable" -> "Belum tersedia"
                    else -> "Tidak dijangkau"
                }
                val badgeBg = when (status) {
                    "official" -> R.drawable.bg_xora_status_pill_green
                    "available" -> R.drawable.bg_xora_status_pill_amber
                    "checking" -> R.drawable.bg_xora_pill
                    else -> R.drawable.bg_xora_status_pill_red
                }
                val badgeColor = when (status) {
                    "official" -> "#A7F3D0"
                    "available" -> "#FFD27A"
                    "checking" -> "#CCFFFFFF"
                    else -> "#FECACA"
                }
                val rightMeta = when {
                    !info?.latestVersion.isNullOrBlank() && status == "available" -> info!!.latestVersion!!
                    def.id == "vanilla" -> vlMcVersion
                    else -> def.source
                }

                val card = LinearLayout(this).apply {
                    orientation = LinearLayout.VERTICAL
                    setBackgroundResource(if (def.id == "vanilla") R.drawable.bg_xora_loader_card_accent else R.drawable.bg_xora_loader_card)
                    setPadding((12f * dp).toInt(), (10f * dp).toInt(), (12f * dp).toInt(), (10f * dp).toInt())
                    isClickable = true
                    isFocusable = true
                    layoutParams = LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f).apply {
                        if (colIdx == 0) marginEnd = (8f * dp).toInt()
                    }
                    setOnClickListener { openVlVersionStep(def.id) }
                }
                val top = LinearLayout(this).apply {
                    orientation = LinearLayout.HORIZONTAL
                    gravity = Gravity.CENTER_VERTICAL
                }
                val iconBox = FrameLayout(this).apply {
                    setBackgroundResource(R.drawable.bg_xora_panel_dark)
                    layoutParams = LinearLayout.LayoutParams((38f * dp).toInt(), (38f * dp).toInt()).apply {
                        marginEnd = (10f * dp).toInt()
                    }
                    addView(ImageView(this@MainActivity).apply {
                        setImageResource(def.iconRes)
                        layoutParams = FrameLayout.LayoutParams((22f * dp).toInt(), (22f * dp).toInt(), Gravity.CENTER)
                    })
                }
                val titleCol = LinearLayout(this).apply {
                    orientation = LinearLayout.VERTICAL
                    layoutParams = LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f)
                }
                titleCol.addView(TextView(this).apply {
                    text = def.name
                    setTextColor(Color.WHITE)
                    textSize = 13f
                    typeface = Typeface.DEFAULT_BOLD
                    maxLines = 1
                    ellipsize = TextUtils.TruncateAt.END
                })
                titleCol.addView(TextView(this).apply {
                    text = def.sub
                    setTextColor(Color.parseColor("#B8FFFFFF"))
                    textSize = 10f
                    maxLines = 1
                    ellipsize = TextUtils.TruncateAt.END
                })
                top.addView(iconBox)
                top.addView(titleCol)

                val bottom = LinearLayout(this).apply {
                    orientation = LinearLayout.HORIZONTAL
                    gravity = Gravity.CENTER_VERTICAL
                    layoutParams = LinearLayout.LayoutParams(
                        LinearLayout.LayoutParams.MATCH_PARENT,
                        LinearLayout.LayoutParams.WRAP_CONTENT
                    ).apply { topMargin = (8f * dp).toInt() }
                }
                bottom.addView(TextView(this).apply {
                    text = statusText
                    setTextColor(Color.parseColor(badgeColor))
                    textSize = 9.5f
                    typeface = Typeface.DEFAULT_BOLD
                    setBackgroundResource(badgeBg)
                    setPadding((8f * dp).toInt(), (2f * dp).toInt(), (8f * dp).toInt(), (2f * dp).toInt())
                })
                bottom.addView(TextView(this).apply {
                    text = rightMeta
                    setTextColor(Color.parseColor("#9EFFFFFF"))
                    textSize = 9.5f
                    typeface = Typeface.MONOSPACE
                    gravity = Gravity.END
                    maxLines = 1
                    ellipsize = TextUtils.TruncateAt.END
                    layoutParams = LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f).apply {
                        marginStart = (6f * dp).toInt()
                    }
                })
                card.addView(top)
                card.addView(bottom)
                row.addView(card)
            }
            container.addView(row)
        }
    }

    private fun openVlVersionStep(loader: String) {
        vlVersionsJob?.cancel()
        vlStep = "version"
        vlSelectedLoader = loader
        vlSelectedLoaderVersion = ""
        vlVersions = emptyList()
        vlFabricApi = null
        vlManualOptiFineUrl = null

        val loaderName = LoaderCatalogClient.displayNameFor(loader)
        val m = binding.versionLoaderModal
        m.btnVlBack.visibility = View.VISIBLE
        m.tvVlTitle.text = "$loaderName · Minecraft $vlMcVersion"
        m.tvVlSubtitle.text = "Pilih versi $loaderName yang kompatibel dari ${LoaderCatalogClient.sourceUrlFor(loader).removePrefix("https://")}."
        m.vlStepLoader.visibility = View.GONE
        m.vlStepVersion.visibility = View.VISIBLE
        m.etVlInstanceName.setText("Minecraft $vlMcVersion - $loaderName")
        m.tvVlVersionsHeader.text = "Versi $loaderName yang kompatibel"
        m.vlVersionsErrorBox.visibility = View.GONE
        m.tvVlVersionsEmpty.visibility = View.GONE
        m.vlVersionsContainer.removeAllViews()
        m.vlFabricApiBox.visibility = if (loader == "fabric") View.VISIBLE else View.GONE
        m.vlOptiFineNoticeBox.visibility = View.GONE
        m.btnVlOpenOptiFineUrl.visibility = View.GONE
        m.tvVlInstallError.visibility = View.GONE
        m.btnVlInstall.visibility = View.VISIBLE
        m.btnVlInstall.text = "Install $loaderName"
        m.btnVlInstall.isEnabled = false
        m.btnVlInstall.alpha = 0.5f

        if (loader == "vanilla") {
            vlVersions = listOf(
                LoaderVersionEntry(
                    version = vlMcVersion,
                    stable = true,
                    installerUrl = null,
                    metadataUrl = "https://piston-meta.mojang.com/mc/game/version_manifest_v2.json",
                    sourceHost = "piston-meta.mojang.com"
                )
            )
            vlSelectedLoaderVersion = vlMcVersion
            m.tvVlVersionsLoading.visibility = View.GONE
            renderVlVersionRows()
            m.btnVlInstall.isEnabled = true
            m.btnVlInstall.alpha = 1f
            return
        }

        m.tvVlVersionsLoading.visibility = View.VISIBLE
        if (loader == "fabric") {
            m.cbVlInstallFabricApi.isEnabled = false
            m.cbVlInstallFabricApi.isChecked = true
            m.cbVlInstallFabricApi.text = "Memeriksa Fabric API di Modrinth..."
        }

        val ver = vlMcVersion
        vlVersionsJob = lifecycleScope.launch {
            runCatching { LoaderCatalogClient.fetchOfficialLoaderVersions(loader, ver) }
                .onSuccess { payload ->
                    if (vlMcVersion != ver || vlSelectedLoader != loader) return@launch
                    m.tvVlVersionsLoading.visibility = View.GONE
                    vlVersions = payload.versions
                    vlSelectedLoaderVersion = vlVersions.firstOrNull()?.version.orEmpty()
                    if (vlVersions.isEmpty()) {
                        m.tvVlVersionsEmpty.visibility = View.VISIBLE
                        m.tvVlVersionsEmpty.text = payload.note ?: "$loaderName belum tersedia untuk Minecraft $ver."
                        m.btnVlInstall.isEnabled = false
                        m.btnVlInstall.alpha = 0.5f
                    } else {
                        renderVlVersionRows()
                        m.btnVlInstall.isEnabled = true
                        m.btnVlInstall.alpha = 1f
                        if (loader == "optifine" && !payload.note.isNullOrBlank()) {
                            m.vlOptiFineNoticeBox.visibility = View.VISIBLE
                            m.tvVlOptiFineNotice.text = payload.note
                        }
                    }
                }
                .onFailure { err ->
                    if (vlMcVersion != ver || vlSelectedLoader != loader) return@launch
                    m.tvVlVersionsLoading.visibility = View.GONE
                    m.vlVersionsErrorBox.visibility = View.VISIBLE
                    m.tvVlVersionsError.text = err.message ?: "Gagal memuat versi resmi $loaderName."
                }

            if (loader == "fabric") {
                val fapi = LoaderCatalogClient.fetchFabricApiDependency(ver)
                if (vlMcVersion != ver || vlSelectedLoader != "fabric") return@launch
                vlFabricApi = fapi
                if (fapi.available) {
                    val mb = if (fapi.sizeBytes > 0) " (${formatBytesCompact(fapi.sizeBytes)})" else ""
                    m.cbVlInstallFabricApi.isEnabled = true
                    m.cbVlInstallFabricApi.isChecked = true
                    m.cbVlInstallFabricApi.text = "Pasang Fabric API ${fapi.versionNumber.orEmpty()}$mb"
                } else {
                    m.cbVlInstallFabricApi.isEnabled = false
                    m.cbVlInstallFabricApi.isChecked = false
                    m.cbVlInstallFabricApi.text = "Fabric API belum tersedia di Modrinth untuk MC $ver."
                }
            }
        }
    }

    private fun renderVlVersionRows() {
        val container = binding.versionLoaderModal.vlVersionsContainer
        container.removeAllViews()
        val dp = resources.displayMetrics.density
        vlVersions.forEachIndexed { idx, entry ->
            val active = vlSelectedLoaderVersion == entry.version
            val row = LinearLayout(this).apply {
                orientation = LinearLayout.HORIZONTAL
                gravity = Gravity.CENTER_VERTICAL
                setBackgroundResource(if (active) R.drawable.bg_xora_loader_card_accent else R.drawable.bg_xora_loader_card)
                setPadding((12f * dp).toInt(), (9f * dp).toInt(), (12f * dp).toInt(), (9f * dp).toInt())
                isClickable = true
                isFocusable = true
                layoutParams = LinearLayout.LayoutParams(
                    LinearLayout.LayoutParams.MATCH_PARENT,
                    LinearLayout.LayoutParams.WRAP_CONTENT
                ).apply { bottomMargin = (6f * dp).toInt() }
                setOnClickListener {
                    vlSelectedLoaderVersion = entry.version
                    renderVlVersionRows()
                }
            }
            val textCol = LinearLayout(this).apply {
                orientation = LinearLayout.VERTICAL
                layoutParams = LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f).apply {
                    marginEnd = (8f * dp).toInt()
                }
            }
            textCol.addView(TextView(this).apply {
                text = entry.version
                setTextColor(Color.WHITE)
                textSize = 12f
                typeface = Typeface.MONOSPACE
                maxLines = 1
                ellipsize = TextUtils.TruncateAt.END
            })
            textCol.addView(TextView(this).apply {
                text = entry.sourceHost
                setTextColor(Color.parseColor("#A6FFFFFF"))
                textSize = 10f
            })
            row.addView(textCol)
            if (idx == 0) {
                row.addView(TextView(this).apply {
                    text = "Terbaru"
                    setTextColor(Color.parseColor("#FFD27A"))
                    textSize = 9f
                    typeface = Typeface.DEFAULT_BOLD
                    setBackgroundResource(R.drawable.bg_xora_status_pill_amber)
                    setPadding((7f * dp).toInt(), (2f * dp).toInt(), (7f * dp).toInt(), (2f * dp).toInt())
                    layoutParams = LinearLayout.LayoutParams(
                        LinearLayout.LayoutParams.WRAP_CONTENT,
                        LinearLayout.LayoutParams.WRAP_CONTENT
                    ).apply { marginEnd = (5f * dp).toInt() }
                })
            }
            row.addView(TextView(this).apply {
                text = if (entry.stable) "Stabil" else "Preview"
                setTextColor(Color.parseColor(if (entry.stable) "#A7F3D0" else "#FFE7B3"))
                textSize = 9f
                typeface = Typeface.DEFAULT_BOLD
                setBackgroundResource(if (entry.stable) R.drawable.bg_xora_status_pill_green else R.drawable.bg_xora_status_pill_amber)
                setPadding((7f * dp).toInt(), (2f * dp).toInt(), (7f * dp).toInt(), (2f * dp).toInt())
            })
            if (active) {
                row.addView(TextView(this).apply {
                    text = " ✓"
                    setTextColor(Color.parseColor("#FFD27A"))
                    textSize = 12f
                    typeface = Typeface.DEFAULT_BOLD
                })
            }
            container.addView(row)
        }
    }

    private fun handleVlInstall() {
        if (vlInstalling) return
        val m = binding.versionLoaderModal
        val name = m.etVlInstanceName.text?.toString()?.trim().orEmpty()
        if (name.length < 2 || name.length > 48) {
            m.tvVlInstallError.visibility = View.VISIBLE
            m.tvVlInstallError.text = "Nama instance harus antara 2–48 karakter."
            return
        }
        if (vlSelectedLoader != "vanilla" && vlSelectedLoaderVersion.isBlank()) {
            m.tvVlInstallError.visibility = View.VISIBLE
            m.tvVlInstallError.text = "Pilih versi modloader yang kompatibel terlebih dahulu."
            return
        }

        val mcVer = vlMcVersion
        val loader = vlSelectedLoader
        val loaderVer = if (loader == "vanilla") null else vlSelectedLoaderVersion
        val entry = vlVersions.firstOrNull { it.version == vlSelectedLoaderVersion }
        val wantFabricApi = loader == "fabric" && m.cbVlInstallFabricApi.isChecked && vlFabricApi?.available == true
        val fapi = vlFabricApi
        val loaderName = LoaderCatalogClient.displayNameFor(loader)

        vlInstalling = true
        m.tvVlInstallError.visibility = View.GONE
        m.btnVlInstall.isEnabled = false
        m.btnVlInstall.text = "Memasang..."

        val app = application as NexoraApplication
        lifecycleScope.launch {
            val result = withContext(Dispatchers.IO) {
                runCatching {
                    val instMgr = JavaInstanceManager(File(app.storageManager.internalDataDir, "instances"))
                    val javaReq = LoaderCatalogClient.inferJavaReqForMc(mcVer, File(app.storageManager.baseDir, ".minecraft"))
                    val rtId = when (javaReq.major) {
                        8 -> "internal-8"
                        17 -> "internal-17"
                        else -> "internal-21"
                    }
                    val inst = instMgr.createInstance(
                        name = name,
                        versionId = mcVer,
                        modLoader = loader,
                        modLoaderVersion = loaderVer,
                        runtimeId = rtId,
                        rendererId = prefs.getString(KEY_RENDERER_ID, "gl4es") ?: "gl4es",
                        maxMemoryMb = currentRamMb,
                        width = currentResolutionW,
                        height = currentResolutionH,
                        extraJvmArgs = prefs.getString(KEY_JVM_ARGS, "") ?: ""
                    )
                    LoaderCatalogClient.saveLoaderProfileJson(
                        loader = loader,
                        mcVersion = mcVer,
                        loaderVersion = loaderVer,
                        installerUrl = entry?.installerUrl,
                        gameDir = inst.gameDir
                    )
                    var fapiOk = false
                    var fapiErr: String? = null
                    if (wantFabricApi && fapi != null) {
                        val dl = LoaderCatalogClient.downloadFabricApiJar(fapi, inst.modsDir)
                        fapiOk = dl.isSuccess
                        fapiErr = dl.exceptionOrNull()?.message
                    }
                    Triple(inst, instMgr.listInstances(), Pair(fapiOk, fapiErr))
                }
            }

            vlInstalling = false
            m.btnVlInstall.isEnabled = true
            m.btnVlInstall.text = "Install $loaderName"

            result.onSuccess { (inst, allInsts, fapiStatus) ->
                installedInstances = allInsts
                selectedInstance = inst
                selectedVersionId = inst.versionId
                prefs.edit().putString(KEY_SELECTED_VERSION, selectedVersionId).apply()
                updateCapsuleTexts()
                updateContentTabCounts()
                if (stageState == StageState.VER) populateVersionPicker()

                if (loader == "optifine") {
                    val manualUrl = entry?.installerUrl ?: "https://optifine.net/downloads"
                    vlManualOptiFineUrl = manualUrl
                    m.vlOptiFineNoticeBox.visibility = View.VISIBLE
                    m.tvVlOptiFineNotice.text =
                        "Instance \"${inst.name}\" dibuat, tetapi OptiFine belum aktif. Unduh installer resmi OptiFine lalu pasang manual:"
                    m.btnVlOpenOptiFineUrl.visibility = View.VISIBLE
                    m.btnVlInstall.visibility = View.GONE
                    m.btnVlCancel.text = "Selesai"
                    showToast("Instance OptiFine dibuat · unduh installer resmi")
                } else {
                    closeVersionLoaderModal()
                    setStageState(StageState.SET)
                    val extraNote = when {
                        fapiStatus.first -> " + Fabric API"
                        fapiStatus.second != null -> " (Fabric API gagal: ${fapiStatus.second})"
                        else -> ""
                    }
                    if (!installedVersionIds.contains(mcVer)) {
                        showToast("Instance ${inst.name}$extraNote dibuat · Mengunduh MC $mcVer…")
                        viewModel.installMinecraftVersionWithProgress(mcVer)
                    } else {
                        showToast("Instance ${inst.name}$extraNote siap dimainkan!")
                    }
                }
            }.onFailure { err ->
                m.tvVlInstallError.visibility = View.VISIBLE
                m.tvVlInstallError.text = err.message ?: "Gagal membuat instance."
            }
        }
    }

    private fun createPickerRow(
        title: String,
        meta: String,
        active: Boolean,
        dp: Float,
        onClick: () -> Unit
    ): LinearLayout {
        return LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            setBackgroundResource(if (active) R.drawable.bg_mc_menu_btn_active else R.drawable.bg_mc_menu_btn)
            setPadding((14f * dp).toInt(), (10f * dp).toInt(), (14f * dp).toInt(), (10f * dp).toInt())
            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
            ).apply {
                bottomMargin = (8f * dp).toInt()
            }
            isClickable = true
            isFocusable = true
            setOnClickListener { onClick() }

            addView(TextView(context).apply {
                text = title
                setTextColor(Color.WHITE)
                textSize = 13f
                setTypeface(null, Typeface.BOLD)
                layoutParams = LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f)
            })
            addView(TextView(context).apply {
                text = meta
                setTextColor(Color.parseColor("#FFD27A"))
                textSize = 11f
                typeface = Typeface.MONOSPACE
            })
        }
    }

    private fun refreshAccountsUI() {
        lifecycleScope.launch {
            val loaded = withContext(Dispatchers.IO) {
                val active = runCatching {
                    val raw = JavaCoreEngine.getActiveAccount()
                    if (raw == "null") null else JSONObject(raw)
                }.getOrNull()
                val offline = runCatching { JSONArray(JavaCoreEngine.listOfflineAccounts()) }.getOrElse { JSONArray() }
                val microsoft = runCatching { JSONArray(JavaCoreEngine.listMicrosoftAccounts()) }.getOrElse { JSONArray() }
                Triple(active, offline, microsoft)
            }
            val activeAcct = loaded.first
            val offlineArr = loaded.second
            val msArr = loaded.third
            val activeUuid = activeAcct?.optString("uuid").orEmpty()

            updateAccountSummaryViews(activeAcct)
            refreshWelcomeMeta(activeAcct)

            val container = binding.dashContent.accountsListContainer
            container.removeAllViews()
            val dp = resources.displayMetrics.density

            val gridContainer = binding.dashContent.akunGridListContainer
            gridContainer.removeAllViews()
            val totalCount = msArr.length() + offlineArr.length()
            binding.dashContent.tvAkunListHeader.text = "Daftar akun ($totalCount)"
            binding.dashContent.btnAkunDeleteActive.visibility = if (activeAcct != null) View.VISIBLE else View.GONE
            if (activeAcct == null) {
                binding.dashContent.tvAkunGridName.text = "Player"
                binding.dashContent.tvAkunGridMeta.text = "Tekan + untuk tambah akun"
            } else {
                val t = if (activeAcct.optString("accountType") == "MICROSOFT") "Microsoft" else "Offline"
                binding.dashContent.tvAkunGridName.text = activeAcct.optString("username", "Player")
                binding.dashContent.tvAkunGridMeta.text = "Akun $t"
            }

            fun renderGridList(arr: JSONArray, label: String) {
                for (i in 0 until arr.length()) {
                    val obj = arr.optJSONObject(i) ?: continue
                    val uuid = obj.optString("uuid")
                    val uname = obj.optString("username", "Player")
                    val isActive = uuid.isNotBlank() && uuid == activeUuid
                    val row = LinearLayout(this@MainActivity).apply {
                        orientation = LinearLayout.HORIZONTAL
                        gravity = Gravity.CENTER_VERTICAL
                        setBackgroundResource(if (isActive) R.drawable.bg_xora_btn_active else R.drawable.bg_xora_panel_dark)
                        setPadding((12f * dp).toInt(), (9f * dp).toInt(), (12f * dp).toInt(), (9f * dp).toInt())
                        layoutParams = LinearLayout.LayoutParams(
                            LinearLayout.LayoutParams.MATCH_PARENT,
                            LinearLayout.LayoutParams.WRAP_CONTENT
                        ).apply { bottomMargin = (6f * dp).toInt() }
                        isClickable = true
                        isFocusable = true
                        setOnClickListener {
                            if (uuid.isNotBlank() && !isActive) {
                                lifecycleScope.launch {
                                    withContext(Dispatchers.IO) { runCatching { JavaCoreEngine.switchAccount(uuid) } }
                                    prefs.edit().putString(KEY_CHIP_USERNAME, uname).apply()
                                    updateChipUsername(uname)
                                    showToast("Akun aktif: $uname")
                                    refreshAccountsUI()
                                }
                            }
                        }
                    }
                    row.addView(TextView(this@MainActivity).apply {
                        text = uname
                        setTextColor(Color.WHITE)
                        textSize = 12.5f
                        typeface = Typeface.DEFAULT_BOLD
                        maxLines = 1
                        ellipsize = TextUtils.TruncateAt.END
                        layoutParams = LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f)
                    })
                    row.addView(TextView(this@MainActivity).apply {
                        text = "$label${if (isActive) " • aktif" else ""}"
                        setTextColor(Color.parseColor("#E6FFFFFF"))
                        textSize = 10.5f
                    })
                    gridContainer.addView(row)
                }
            }
            if (totalCount == 0) {
                gridContainer.addView(TextView(this@MainActivity).apply {
                    text = "Belum ada akun tersimpan."
                    setTextColor(Color.parseColor("#B8FFFFFF"))
                    textSize = 11.5f
                    setPadding((4f * dp).toInt(), (8f * dp).toInt(), (4f * dp).toInt(), (8f * dp).toInt())
                })
            } else {
                renderGridList(msArr, "Microsoft")
                renderGridList(offlineArr, "Offline")
            }

            if (offlineArr.length() == 0 && msArr.length() == 0) {
                container.addView(TextView(this@MainActivity).apply {
                    text = "Belum ada akun tersimpan. Tambahkan akun Offline atau masuk dengan Microsoft di atas."
                    setTextColor(Color.parseColor("#D4D4DC"))
                    textSize = 11.5f
                    setPadding((8f * dp).toInt(), (8f * dp).toInt(), (8f * dp).toInt(), (8f * dp).toInt())
                })
                binding.dashContent.tvAccountStatusOutput.visibility = View.GONE
                return@launch
            }

            fun renderAcctList(arr: JSONArray, label: String) {
                for (i in 0 until arr.length()) {
                    val obj = arr.optJSONObject(i) ?: continue
                    val uuid = obj.optString("uuid")
                    val uname = obj.optString("username", "Player")
                    val status = obj.optString("authStatus", if (label == "MICROSOFT") "SignedOut" else "Offline")
                    val isActive = uuid.isNotBlank() && uuid == activeUuid
                    val actions = mutableListOf<Pair<String, Pair<Boolean, () -> Unit>>>()
                    if (!isActive && uuid.isNotBlank()) {
                        actions.add("Aktifkan" to (true to {
                            lifecycleScope.launch {
                                withContext(Dispatchers.IO) { runCatching { JavaCoreEngine.switchAccount(uuid) } }
                                prefs.edit().putString(KEY_CHIP_USERNAME, uname).apply()
                                updateChipUsername(uname)
                                showToast("Akun aktif: $uname")
                                refreshAccountsUI()
                            }
                        }))
                    }
                    if (uuid.isNotBlank()) {
                        actions.add("Hapus" to (false to {
                            lifecycleScope.launch {
                                withContext(Dispatchers.IO) { runCatching { JavaCoreEngine.removeAccount(uuid) } }
                                showToast("Akun $uname dihapus")
                                refreshAccountsUI()
                            }
                        }))
                    }
                    addManagerCard(
                        container = container,
                        title = uname,
                        subtitle = "$label · $status · UUID ${uuid.take(12)}…",
                        badge = if (isActive) "AKTIF" else label,
                        badgeActive = isActive,
                        actions = actions
                    )
                }
            }
            renderAcctList(msArr, "MICROSOFT")
            renderAcctList(offlineArr, "OFFLINE")
            binding.dashContent.tvAccountStatusOutput.visibility = View.GONE
        }
    }

    private fun updateAccountSummaryViews(activeAcct: JSONObject?) {
        if (activeAcct == null) {
            binding.dashContent.tvActiveAccountName.text = "Belum ada akun aktif"
            binding.dashContent.tvActiveAccountMeta.text = "Masuk Microsoft atau buat profil Offline lokal."
        } else {
            binding.dashContent.tvActiveAccountName.text = activeAcct.optString("username", "Player")
            val type = activeAcct.optString("accountType", "OFFLINE")
            val status = activeAcct.optString("authStatus", "Offline")
            val uuid = activeAcct.optString("uuid", "").take(13)
            binding.dashContent.tvActiveAccountMeta.text = "$type · $status · UUID $uuid..."
        }
    }

    private fun readPlaySessions(): JSONArray {
        val raw = prefs.getString(KEY_SESSIONS_JSON, "[]") ?: "[]"
        return runCatching { JSONArray(raw) }.getOrElse { JSONArray() }
    }

    private fun recordPlaySession(versionId: String) {
        val existing = readPlaySessions()
        val entry = JSONObject()
            .put("versionId", versionId)
            .put("startedAt", System.currentTimeMillis())
            .put("durationMin", 1)
        val updated = JSONArray()
        updated.put(entry)
        for (i in 0 until minOf(existing.length(), 199)) {
            updated.put(existing.getJSONObject(i))
        }
        prefs.edit()
            .putString(KEY_SESSIONS_JSON, updated.toString())
            .putInt(KEY_SESSION_COUNT, updated.length())
            .putString(KEY_LAST_VERSION, versionId)
            .apply()
    }

    private fun formatMinutesLabel(minutes: Int): String {
        if (minutes <= 0) return "0 mnt"
        val hrs = minutes / 60
        val rem = minutes % 60
        return when {
            hrs == 0 -> "$rem mnt"
            rem == 0 -> "$hrs jam"
            else -> "$hrs jam $rem mnt"
        }
    }

    private fun updateDashboardMetrics() {
        val sessionsArr = readPlaySessions()
        val dlCount = runCatching {
            JSONObject(JavaCoreEngine.getDownloadQueue()).optJSONArray("queue")?.length() ?: 0
        }.getOrDefault(0)

        val dateFmt = SimpleDateFormat("yyyy-MM-dd", Locale.US)
        val monthFmt = SimpleDateFormat("yyyy-MM", Locale.US)
        val now = Calendar.getInstance()
        val todayKey = dateFmt.format(now.time)
        val monthKey = monthFmt.format(now.time)

        var todayMinutes = 0
        var todaySessions = 0
        var monthMinutes = 0
        var monthSessions = 0
        var longestMinutes = 0
        val activeDayKeys = mutableSetOf<String>()
        val hourBuckets = IntArray(5)
        val dailyCounts = mutableMapOf<String, Int>()
        val versionCounts = mutableMapOf<String, Int>()

        for (i in 0 until sessionsArr.length()) {
            val s = sessionsArr.optJSONObject(i) ?: continue
            val ts = s.optLong("startedAt", 0L)
            val dur = s.optInt("durationMin", 0).coerceAtLeast(0)
            val ver = s.optString("versionId", "")
            if (ts <= 0L) continue
            val cal = Calendar.getInstance().apply { timeInMillis = ts }
            val dk = dateFmt.format(cal.time)
            val mk = monthFmt.format(cal.time)
            dailyCounts[dk] = (dailyCounts[dk] ?: 0) + 1
            if (ver.isNotBlank()) {
                versionCounts[ver] = (versionCounts[ver] ?: 0) + 1
            }
            if (dk == todayKey) {
                todaySessions++
                todayMinutes += dur
                val bucketIdx = ((cal.get(Calendar.HOUR_OF_DAY) / 24.0) * 5).toInt().coerceIn(0, 4)
                hourBuckets[bucketIdx]++
            }
            if (mk == monthKey) {
                monthSessions++
                monthMinutes += dur
                activeDayKeys.add(dk)
                if (dur > longestMinutes) longestMinutes = dur
            }
        }

        binding.dashContent.tvTodayCount.text = "$todaySessions aktivitas tercatat"
        binding.dashContent.tvTodayFooter.text =
            if (todayMinutes > 0) "${formatMinutesLabel(todayMinutes)} dimainkan · Ketuk Play untuk mulai"
            else "Belum ada sesi hari ini · Tekan Play untuk mulai"
        binding.dashContent.tvStatTotalTime.text = formatMinutesLabel(monthMinutes)
        binding.dashContent.tvStatSessions.text = monthSessions.toString()
        binding.dashContent.tvStatActiveDays.text = activeDayKeys.size.toString()
        binding.dashContent.tvStatLongestSession.text = formatMinutesLabel(longestMinutes)
        binding.dashContent.tvStatAbi.text = JavaCoreEngine.targetAbi()
        binding.dashContent.tvStatInstancesDownloads.text = "${installedInstances.size} inst · $dlCount dl"
        binding.dashContent.tvCardDownloadsDesc.text = "$dlCount tugas dalam antrean HTTPS"

        val dayFormat = SimpleDateFormat("EEE", Locale("id", "ID"))
        val dayLabels = Array(7) { "" }
        val rawCounts = IntArray(7)
        val calCursor = Calendar.getInstance()
        for (i in 6 downTo 0) {
            dayLabels[i] = dayFormat.format(calCursor.time).take(3)
            rawCounts[i] = dailyCounts[dateFmt.format(calCursor.time)] ?: 0
            calCursor.add(Calendar.DAY_OF_YEAR, -1)
        }
        val maxDay = (rawCounts.maxOrNull() ?: 0).coerceAtLeast(1)
        val dayValues = FloatArray(7) { idx -> rawCounts[idx].toFloat() / maxDay.toFloat() }
        val shouldAnimate = stageState == StageState.DASH && activeTab == DashTab.DASHBOARD
        binding.dashContent.chartWeeklyLine.setData(dayValues, dayLabels, animate = shouldAnimate)

        val maxBucket = (hourBuckets.maxOrNull() ?: 0).coerceAtLeast(1)
        val buckets = FloatArray(5) { idx -> hourBuckets[idx].toFloat() / maxBucket.toFloat() }
        binding.dashContent.chartTodayBars.setData(
            buckets,
            arrayOf("00-05", "05-10", "10-14", "14-19", "19-24"),
            animate = shouldAnimate
        )

        val dp = resources.displayMetrics.density
        binding.dashContent.dashMostPlayedContainer.removeAllViews()
        val combinedVersions = linkedMapOf<String, Int>()
        installedInstances.forEach { inst -> combinedVersions[inst.versionId] = versionCounts[inst.versionId] ?: 0 }
        versionCounts.forEach { (ver, count) ->
            if (!combinedVersions.containsKey(ver)) combinedVersions[ver] = count
        }
        val sortedTop = combinedVersions.entries.sortedByDescending { it.value }.take(4)
        if (sortedTop.isEmpty()) {
            binding.dashContent.dashMostPlayedContainer.addView(TextView(this).apply {
                text = "Belum ada riwayat permainan atau instance terpasang.\nKetuk '+ Install' untuk memilih versi."
                setTextColor(Color.parseColor("#E4E4EA"))
                textSize = 11.5f
                setPadding(0, (6f * dp).toInt(), 0, (6f * dp).toInt())
            })
        } else {
            sortedTop.forEach { (ver, count) ->
                val inst = installedInstances.firstOrNull { it.versionId == ver }
                val badge = if (count > 0) "$count sesi" else "Terpasang"
                binding.dashContent.dashMostPlayedContainer.addView(
                    createPickerRow("Minecraft $ver", badge, selectedVersionId == ver, dp) {
                        selectedInstance = inst
                        selectedVersionId = ver
                        prefs.edit().putString(KEY_SELECTED_VERSION, ver).apply()
                        updateCapsuleTexts()
                        setStageState(StageState.SET)
                    }
                )
            }
        }
    }

    private fun ensureActiveAccountBeforePlay(onReady: () -> Unit) {
        lifecycleScope.launch {
            val status = withContext(Dispatchers.IO) {
                val activeRaw = runCatching { JavaCoreEngine.getActiveAccount() }.getOrDefault("")
                val hasActive = activeRaw.isNotBlank() && activeRaw != "null" && runCatching {
                    val obj = JSONObject(activeRaw)
                    obj.optString("username").isNotBlank() && obj.optString("uuid").isNotBlank()
                }.getOrDefault(false)
                if (hasActive) {
                    "ready"
                } else {
                    val offlineCount = runCatching { JSONArray(JavaCoreEngine.listOfflineAccounts()).length() }.getOrDefault(0)
                    val msCount = runCatching { JSONArray(JavaCoreEngine.listMicrosoftAccounts()).length() }.getOrDefault(0)
                    if (offlineCount > 0 || msCount > 0) "select" else "create"
                }
            }
            when (status) {
                "ready" -> onReady()
                "select" -> {
                    showToast("Pilih akun terlebih dahulu sebelum bermain")
                    selectDashTab(DashTab.ACCOUNTS)
                    refreshAccountsUI()
                }
                else -> {
                    showToast("Buat akun terlebih dahulu sebelum bermain")
                    openAccountModalChoose()
                    binding.tvModalTitle.text = "Buat akun terlebih dahulu"
                }
            }
        }
    }

    private fun launchSelectedInstance() {
        ensureActiveAccountBeforePlay {
            performLaunchSelectedInstance()
        }
    }

    private fun performLaunchSelectedInstance() {
        if (isLaunchingGame) {
            showToast("Minecraft sedang dijalankan…")
            return
        }
        if (!NativeBridge.isJavaEngineReady()) {
            openWorkbench("Native Loading Error")
            binding.dashContent.tvStatus.text = "Native Loading Error"
            binding.dashContent.tvOutput.text =
                "Java Engine native bridge unavailable: ${NativeBridge.loadError ?: "libnexora_renderer.so missing"}"
            showToast("Native bridge belum tersedia di build ini")
            return
        }
        isLaunchingGame = true
        val app = application as NexoraApplication
        val instanceMgr = JavaInstanceManager(File(app.storageManager.internalDataDir, "instances"))
        lifecycleScope.launch {
            val instanceId = withContext(Dispatchers.IO) {
                selectedInstance?.id ?: instanceMgr.listInstances().firstOrNull()?.id.orEmpty()
            }
            if (instanceId.isBlank()) {
                isLaunchingGame = false
                openWorkbench("Missing Minecraft Instance")
                binding.dashContent.tvStatus.text = "Missing Minecraft Instance"
                binding.dashContent.tvOutput.text =
                    "Install an official Minecraft version and create an instance before pressing PLAY."
                return@launch
            }
            isLaunchingGame = false
            launchFreshGameProcess(
                instanceId = instanceId,
                accountUuid = null,
                runtimeId = viewModel.state.value.selectedRuntimeId,
                rendererId = prefs.getString(KEY_RENDERER_ID, "gl4es"),
                requiresOfficialEntitlement = false,
                allowExperimentalJava25 = prefs.getBoolean("allow_experimental_java25", false),
                respawnCount = 0,
                knownOldPid = -1
            )
        }
    }

    private fun launchFreshGameProcess(
        instanceId: String,
        accountUuid: String?,
        runtimeId: String?,
        rendererId: String?,
        requiresOfficialEntitlement: Boolean,
        allowExperimentalJava25: Boolean,
        respawnCount: Int,
        knownOldPid: Int
    ) {
        if (isLaunchingGame) return
        isLaunchingGame = true
        lifecycleScope.launch {
            try {
                withContext(Dispatchers.IO) {
                    terminateAndWaitForGameProcess(knownOldPid)
                }
                val intent = GameActivity.createIntent(
                    context = this@MainActivity,
                    instanceId = instanceId,
                    accountUuid = accountUuid,
                    runtimeId = runtimeId,
                    rendererId = rendererId,
                    requiresOfficialEntitlement = requiresOfficialEntitlement,
                    allowExperimentalJava25 = allowExperimentalJava25,
                    respawnCount = respawnCount
                )
                gameActivityLauncher.launch(intent)
            } finally {
                // Keep a short debounce so rapid double-taps cannot spawn duplicate :game launches.
                kotlinx.coroutines.delay(600L)
                isLaunchingGame = false
            }
        }
    }

    private fun terminateAndWaitForGameProcess(knownOldPid: Int) {
        val am = getSystemService(Context.ACTIVITY_SERVICE) as? android.app.ActivityManager ?: return
        val gameProcName = "$packageName:game"
        val myUid = android.os.Process.myUid()

        fun findGamePids(): List<Int> {
            val procs = runCatching { am.runningAppProcesses }.getOrNull().orEmpty()
            return procs
                .filter { it.uid == myUid && it.processName == gameProcName }
                .map { it.pid }
        }

        val initialPids = findGamePids().toMutableSet()
        if (knownOldPid > 0 && knownOldPid != android.os.Process.myPid()) {
            initialPids.add(knownOldPid)
        }
        if (initialPids.isEmpty()) return

        for (pid in initialPids) {
            if (pid > 0 && pid != android.os.Process.myPid()) {
                runCatching { android.os.Process.killProcess(pid) }
            }
        }

        val deadlineMs = System.currentTimeMillis() + 3000L
        while (System.currentTimeMillis() < deadlineMs) {
            val alive = findGamePids()
            if (alive.isEmpty()) break
            for (pid in alive) {
                if (pid > 0 && pid != android.os.Process.myPid()) {
                    runCatching { android.os.Process.killProcess(pid) }
                }
            }
            runCatching { Thread.sleep(100L) }
        }
    }

    private fun showToast(message: String) {
        binding.tvToast.text = message
        binding.tvToast.visibility = View.VISIBLE
        binding.tvToast.alpha = 0f
        binding.tvToast.animate().alpha(1f).setDuration(180).start()
        toastHideRunnable?.let { binding.tvToast.removeCallbacks(it) }
        toastHideRunnable = Runnable {
            binding.tvToast.animate().alpha(0f).setDuration(220)
                .withEndAction { binding.tvToast.visibility = View.GONE }
                .start()
        }
        binding.tvToast.postDelayed(toastHideRunnable!!, 2200L)
    }

    private fun observeState() {
        lifecycleScope.launch {
            viewModel.state.collectLatest { state ->
                binding.dashContent.tvAbiInfo.text = "Engine: ${state.engineVersion} | Target ABI: ${state.engineAbi}"
                binding.dashContent.tvStatus.text = state.statusText
                binding.dashContent.tvOutput.text = state.outputText
                binding.dashContent.progressBar.visibility = if (state.isBusy) View.VISIBLE else View.GONE
                applyVersionDownloadUi(state.versionDownload)
            }
        }
    }

    private fun applyVersionDownloadUi(dl: VersionDownloadState) {
        val prev = lastDownloadState
        lastDownloadState = dl
        if (dl.versionId.isBlank()) return

        val pct = dl.progress.coerceIn(0, 100)
        val statusText = dl.label.ifBlank {
            when {
                dl.completed -> "Unduhan selesai"
                dl.failed -> "Gagal mengunduh"
                else -> "Mengunduh $pct%"
            }
        }

        // Update slim inline bar below Play capsule (#bar) & capsule bar (#dlt)
        binding.pbBottomDl.progress = pct
        binding.tvBottomDlLabel.text = statusText
        if (dl.versionId == selectedVersionId) {
            binding.pbCapsuleDl.progress = pct
            binding.tvCapsuleDlLabel.text = statusText
            binding.tvPanelPlayLabel.text = if (dl.active) "Mengunduh $pct%" else binding.tvPanelPlayLabel.text
        }

        // Update inline progress card in side version picker
        if (dl.active || dl.failed) {
            binding.verPickerDlCard.visibility = View.VISIBLE
            binding.tvVerPickerDlTitle.text = if (dl.active) "Mengunduh Java ${dl.versionId} ($pct%)" else "Gagal: Java ${dl.versionId}"
            binding.pbVerPickerDl.progress = pct
            val metaParts = mutableListOf<String>()
            if (dl.phase.isNotBlank()) metaParts.add(dl.phase)
            if (dl.filesTotal > 0) metaParts.add("${dl.filesDone}/${dl.filesTotal} file")
            if (dl.bytesTotal > 0L) metaParts.add("${formatBytesCompact(dl.bytesDone)} / ${formatBytesCompact(dl.bytesTotal)}")
            binding.tvVerPickerDlMeta.text = metaParts.joinToString(" · ").ifBlank { statusText }
            binding.btnVerPickerCancelDl.visibility = if (dl.active) View.VISIBLE else View.GONE
        } else {
            binding.verPickerDlCard.visibility = View.GONE
        }

        // Update inline live download card inside Manager (Downloads & Versions)
        val showMgrLive = activeTab == DashTab.MANAGER &&
            (activeManagerMode == ManagerMode.DOWNLOADS || activeManagerMode == ManagerMode.VERSIONS) &&
            (dl.active || dl.failed || dl.completed)
        if (showMgrLive) {
            binding.dashContent.mgrLiveDlCard.visibility = View.VISIBLE
            binding.dashContent.tvMgrLiveDlTitle.text = when {
                dl.active -> "Mengunduh Java ${dl.versionId} ($pct%)"
                dl.completed -> "Selesai: Java ${dl.versionId} siap dimainkan"
                else -> "Gagal mengunduh Java ${dl.versionId}"
            }
            binding.dashContent.pbMgrLiveDl.progress = pct
            val metaParts = mutableListOf<String>()
            if (dl.phase.isNotBlank()) metaParts.add(dl.phase)
            if (dl.filesTotal > 0) metaParts.add("${dl.filesDone}/${dl.filesTotal} file")
            if (dl.bytesTotal > 0L) metaParts.add("${formatBytesCompact(dl.bytesDone)} / ${formatBytesCompact(dl.bytesTotal)}")
            if (dl.currentFile.isNotBlank() && dl.active) metaParts.add(dl.currentFile.substringAfterLast('/'))
            if (!dl.error.isNullOrBlank() && dl.failed) metaParts.add(dl.error)
            binding.dashContent.tvMgrLiveDlMeta.text = metaParts.joinToString(" · ").ifBlank { statusText }
            binding.dashContent.btnMgrCancelDl.visibility = if (dl.active) View.VISIBLE else View.GONE
            binding.dashContent.btnMgrRetryDl.visibility = if (dl.failed) View.VISIBLE else View.GONE
        } else {
            binding.dashContent.mgrLiveDlCard.visibility = View.GONE
        }

        val onHomeLike = stageState == StageState.HOME || stageState == StageState.ACC
        if (dl.active) {
            dlBarHideRunnable?.let { binding.dlBarContainer.removeCallbacks(it) }
            keepDlBarVisibleAfterDone = false
            if (onHomeLike) {
                binding.dlBarContainer.visibility = View.VISIBLE
                binding.dlBarContainer.alpha = 1f
            } else {
                binding.dlBarContainer.alpha = 0f
                binding.dlBarContainer.visibility = View.INVISIBLE
            }
        } else if (dl.completed && lastNotifiedCompletedVersion != dl.versionId) {
            lastNotifiedCompletedVersion = dl.versionId
            keepDlBarVisibleAfterDone = true
            if (onHomeLike) {
                binding.dlBarContainer.visibility = View.VISIBLE
                binding.dlBarContainer.alpha = 1f
            }
            showToast("Java ${dl.versionId} siap dimainkan")
            // Reload real instances AND installed versions from disk so nothing disappears
            lifecycleScope.launch {
                val app = application as NexoraApplication
                val reloaded = withContext(Dispatchers.IO) {
                    val insts = JavaInstanceManager(File(app.storageManager.internalDataDir, "instances")).listInstances()
                    val vers = runCatching {
                        val arr = JSONObject(VersionManager().listInstalledVersions()).optJSONArray("installed") ?: JSONArray()
                        (0 until arr.length()).mapNotNull { idx ->
                            arr.optJSONObject(idx)?.optString("versionId")?.takeIf { it.isNotBlank() }
                        }.toSet()
                    }.getOrDefault(emptySet())
                    Pair(insts, vers)
                }
                installedInstances = reloaded.first
                installedVersionIds = reloaded.second
                selectedInstance = reloaded.first.firstOrNull { it.versionId == selectedVersionId } ?: selectedInstance
                updateCapsuleTexts()
                updateDashboardMetrics()
                updateContentTabCounts()
                if (stageState == StageState.VER) populateVersionPicker()
                if (activeTab == DashTab.MANAGER &&
                    (activeManagerMode == ManagerMode.VERSIONS || activeManagerMode == ManagerMode.DOWNLOADS)
                ) {
                    refreshActiveManager(forceRefresh = false)
                }
            }
            dlBarHideRunnable?.let { binding.dlBarContainer.removeCallbacks(it) }
            dlBarHideRunnable = Runnable {
                keepDlBarVisibleAfterDone = false
                binding.dlBarContainer.animate()
                    .alpha(0f)
                    .setDuration(if (isReducedMotion()) 0L else 260L)
                    .withEndAction { binding.dlBarContainer.visibility = View.INVISIBLE }
                    .start()
            }
            binding.dlBarContainer.postDelayed(dlBarHideRunnable!!, 1500L)
        } else if (dl.failed && lastNotifiedFailedVersion != dl.versionId) {
            lastNotifiedFailedVersion = dl.versionId
            keepDlBarVisibleAfterDone = false
            if (onHomeLike) {
                binding.dlBarContainer.visibility = View.VISIBLE
                binding.dlBarContainer.alpha = 1f
            }
            showToast(dl.error?.let { "Gagal mengunduh Java ${dl.versionId}: $it" } ?: "Gagal mengunduh Java ${dl.versionId}")
            updateCapsuleTexts()
        }

        if ((stageState == StageState.ACC && accSubView == AccSubView.TASK) ||
            prev.active != dl.active || prev.progress != dl.progress || prev.completed != dl.completed || prev.failed != dl.failed
        ) {
            refreshDrawerTasks()
        }
    }

    // ---- Complete Interactive Managers (Mods, Resource Packs, Shaders, Modpacks, Downloads, Versions, Runtimes, Renderers, Logs) ----

    private fun isBrowseShellMode(mode: ManagerMode): Boolean {
        return mode == ManagerMode.MODS ||
            mode == ManagerMode.RESOURCE_PACKS ||
            mode == ManagerMode.SHADERS ||
            mode == ManagerMode.MODPACKS ||
            mode == ManagerMode.DOWNLOADS
    }

    private fun openManager(mode: ManagerMode, backTab: DashTab) {
        previousTabBeforeManager = backTab
        val switchedMode = activeManagerMode != mode
        activeManagerMode = mode
        activeTab = DashTab.MANAGER
        mgrSearchQuery = ""
        binding.dashContent.etMgrSearch.setText("")
        binding.dashContent.tvMgrNotice.visibility = View.GONE
        binding.dashContent.tvBrowseNotice.visibility = View.GONE
        if (isBrowseShellMode(mode)) {
            if (switchedMode) {
                browseManageMode = false
                browsePageIdx = 0
                browseLoaderFilter = "Semua"
                browseCategoryFilter = "Semua"
            }
            binding.dashContent.mgrBrowseShell.visibility = View.VISIBLE
            binding.dashContent.mgrClassicShell.visibility = View.GONE
            syncBrowseShellChrome()
        } else {
            binding.dashContent.mgrBrowseShell.visibility = View.GONE
            binding.dashContent.mgrClassicShell.visibility = View.VISIBLE
        }
        updateMenuTabStyles()
        showWorkspaceTab(DashTab.MANAGER)
        if (stageState != StageState.DASH) {
            setStageState(StageState.DASH)
        }
        refreshActiveManager(forceRefresh = false)
    }

    private fun showManagerNotice(msg: String?) {
        if (isBrowseShellMode(activeManagerMode)) {
            if (msg.isNullOrBlank()) {
                binding.dashContent.tvBrowseNotice.visibility = View.GONE
            } else {
                binding.dashContent.tvBrowseNotice.text = msg
                binding.dashContent.tvBrowseNotice.visibility = View.VISIBLE
            }
        } else {
            if (msg.isNullOrBlank()) {
                binding.dashContent.tvMgrNotice.visibility = View.GONE
            } else {
                binding.dashContent.tvMgrNotice.text = msg
                binding.dashContent.tvMgrNotice.visibility = View.VISIBLE
            }
        }
    }

    private fun updateContentTabCounts() {
        lifecycleScope.launch {
            val counts = withContext(Dispatchers.IO) {
                val mcRoot = File((application as NexoraApplication).storageManager.baseDir, ".minecraft")
                val mods = File(mcRoot, "mods").listFiles()?.count {
                    val n = it.name.lowercase(Locale.US)
                    n.endsWith(".jar") || n.endsWith(".jar.disabled")
                } ?: 0
                val packs = File(mcRoot, "resourcepacks").listFiles { f -> f.extension.equals("zip", true) }?.size ?: 0
                val shaders = File(mcRoot, "shaderpacks").listFiles { f -> f.extension.equals("zip", true) }?.size ?: 0
                val modpacks = File(mcRoot, "modpacks").listFiles { f ->
                    val ext = f.extension.lowercase(Locale.US)
                    ext == "mrpack" || ext == "zip"
                }?.size ?: 0
                val queueLen = runCatching {
                    JSONObject(JavaCoreEngine.getDownloadQueue()).optJSONArray("queue")?.length() ?: 0
                }.getOrDefault(0)
                val versLen = maxOf(installedInstances.size, installedVersionIds.size)
                intArrayOf(mods, packs, shaders, modpacks, queueLen, versLen)
            }
            binding.dashContent.tvCardModsCount.text = if (counts[0] > 0) "${counts[0]} mod terpasang (.jar)" else "Fabric, Forge, NeoForge, Quilt"
            binding.dashContent.tvCardPacksCount.text = if (counts[1] > 0) "${counts[1]} resource pack (.zip)" else "Urutan options.txt & pack_format"
            binding.dashContent.tvCardShadersCount.text = if (counts[2] > 0) "${counts[2]} shader pack (.zip)" else "Iris & OptiFine profile config"
            binding.dashContent.tvCardModpacksCount.text = if (counts[3] > 0) "${counts[3]} arsip modpack" else "Modrinth .mrpack & CurseForge"
            binding.dashContent.tvCardDownloadsDesc.text = when {
                lastDownloadState.active -> "Mengunduh ${lastDownloadState.versionId} (${lastDownloadState.progress}%)"
                counts[4] > 0 -> "${counts[4]} item di antrean"
                else -> "Antrean HTTPS resmi Mojang"
            }
            binding.dashContent.tvCardVersionsCount.text = if (counts[5] > 0) "${counts[5]} versi terpasang" else "Pasang versi baru dari Mojang"
        }
    }

    private fun handleManagerPrimaryAction() {
        when (activeManagerMode) {
            ManagerMode.MODS -> {
                pendingSafTarget = ContentTarget.MOD
                openDocumentLauncher.launch(arrayOf("application/java-archive", "application/octet-stream", "*/*"))
            }
            ManagerMode.RESOURCE_PACKS -> {
                pendingSafTarget = ContentTarget.RESOURCE_PACK
                openDocumentLauncher.launch(arrayOf("application/zip", "application/octet-stream", "*/*"))
            }
            ManagerMode.SHADERS -> {
                pendingSafTarget = ContentTarget.SHADER_PACK
                openDocumentLauncher.launch(arrayOf("application/zip", "application/octet-stream", "*/*"))
            }
            ManagerMode.MODPACKS -> {
                pendingSafTarget = ContentTarget.MODPACK
                openDocumentLauncher.launch(arrayOf("application/zip", "application/octet-stream", "*/*"))
            }
            ManagerMode.DOWNLOADS -> {
                val app = application as NexoraApplication
                lifecycleScope.launch {
                    withContext(Dispatchers.IO) {
                        runCatching {
                            val dest = "${app.storageManager.cacheDir.absolutePath}/downloads/version_manifest_v2.json"
                            JavaCoreEngine.enqueueDownload("""{"url":"https://piston-meta.mojang.com/mc/game/version_manifest_v2.json","destination":"$dest"}""")
                        }
                    }
                    showToast("Manifest Mojang ditambahkan ke antrean")
                    renderDownloadsManager()
                }
            }
            ManagerMode.VERSIONS -> {
                mgrShowAllVersions = !mgrShowAllVersions
                renderVersionsManager(forceRefresh = false)
            }
            ManagerMode.RUNTIMES -> {
                SetupDownloadService.startInstallAll(this, selectedVersionId)
                showToast("Memulai instalasi komponen & Java Runtime...")
                renderRuntimesManager()
            }
            ManagerMode.RENDERERS -> {
                lifecycleScope.launch {
                    val rec = withContext(Dispatchers.IO) {
                        val caps = NativeBridge.safeProbeGraphicsCaps()
                        runCatching {
                            JSONObject(JavaCoreEngine.autoDetectRenderer(caps, selectedVersionId, false)).optString("recommendedId", "gl4es")
                        }.getOrDefault("gl4es")
                    }
                    prefs.edit().putString(KEY_RENDERER_ID, rec).apply()
                    runCatching { JavaCoreEngine.updateConfig(JSONObject().put("defaultRendererId", rec).toString()) }
                    showToast("Renderer otomatis dipilih: $rec")
                    showManagerNotice("Rekomendasi hardware untuk ABI ${JavaCoreEngine.targetAbi()}: $rec")
                    renderRenderersManager()
                }
            }
            ManagerMode.LOGS -> {
                lifecycleScope.launch {
                    val text = withContext(Dispatchers.IO) {
                        runCatching {
                            val arr = JSONObject(JavaCoreEngine.getRecentLogs(200)).optJSONArray("logs") ?: JSONArray()
                            (0 until arr.length()).joinToString("\n") { arr.optString(it) }
                        }.getOrDefault("")
                    }
                    val cm = getSystemService(Context.CLIPBOARD_SERVICE) as? ClipboardManager
                    cm?.setPrimaryClip(ClipData.newPlainText("Xora Launcher Logs", text))
                    showToast("Log disalin ke clipboard")
                }
            }
        }
    }

    private fun handleManagerSecondaryAction() {
        val app = application as NexoraApplication
        val mcDir = File(app.storageManager.baseDir, ".minecraft")
        when (activeManagerMode) {
            ManagerMode.MODS -> {
                lifecycleScope.launch {
                    val backupMsg = withContext(Dispatchers.IO) {
                        runCatching {
                            val res = JSONObject(
                                JavaContentManager.createZipBackup(
                                    sourceDir = File(mcDir, "mods"),
                                    backupDir = File(app.storageManager.internalDataDir, "backups"),
                                    prefix = "mods"
                                )
                            )
                            "Backup tersimpan: ${res.optString("backupFile")} (${formatBytesCompact(res.optLong("sizeBytes"))})"
                        }.getOrElse { "Gagal membuat backup: ${it.message}" }
                    }
                    showToast(backupMsg)
                    showManagerNotice(backupMsg)
                }
            }
            ManagerMode.RESOURCE_PACKS -> {
                lifecycleScope.launch {
                    val msg = withContext(Dispatchers.IO) {
                        runCatching {
                            val res = JSONObject(
                                JavaContentManager.createZipBackup(
                                    sourceDir = File(mcDir, "resourcepacks"),
                                    backupDir = File(app.storageManager.internalDataDir, "backups"),
                                    prefix = "resourcepacks"
                                )
                            )
                            "Backup resource pack: ${res.optString("backupFile")}"
                        }.getOrElse { "Gagal membuat backup: ${it.message}" }
                    }
                    showToast(msg)
                    showManagerNotice(msg)
                }
            }
            ManagerMode.DOWNLOADS -> {
                lifecycleScope.launch {
                    val removed = withContext(Dispatchers.IO) { JavaCoreEngine.clearFinishedDownloads() }
                    showToast("$removed tugas selesai/batal dibersihkan")
                    refreshActiveManager(forceRefresh = false)
                }
            }
            ManagerMode.VERSIONS -> {
                renderVersionsManager(forceRefresh = true)
            }
            ManagerMode.RENDERERS -> {
                lifecycleScope.launch {
                    val caps = withContext(Dispatchers.IO) { NativeBridge.safeProbeGraphicsCaps() }
                    showManagerNotice("GPU/EGL Probe: ${caps.take(260)}")
                }
            }
            ManagerMode.LOGS -> {
                lifecycleScope.launch {
                    withContext(Dispatchers.IO) { JavaCoreEngine.clearLogs() }
                    showToast("Buffer log dibersihkan")
                    renderLogsManager()
                }
            }
            else -> Unit
        }
    }

    private fun refreshActiveManager(forceRefresh: Boolean = false, showNotice: String? = null) {
        if (showNotice != null) showManagerNotice(showNotice)
        if (isBrowseShellMode(activeManagerMode)) {
            binding.dashContent.mgrBrowseShell.visibility = View.VISIBLE
            binding.dashContent.mgrClassicShell.visibility = View.GONE
            syncBrowseShellChrome()
            if (activeManagerMode == ManagerMode.DOWNLOADS) {
                renderBrowseDownloadsView()
            } else if (browseManageMode) {
                when (activeManagerMode) {
                    ManagerMode.MODS -> renderModsManager()
                    ManagerMode.RESOURCE_PACKS -> renderResourcePacksManager()
                    ManagerMode.SHADERS -> renderShadersManager()
                    ManagerMode.MODPACKS -> renderModpacksManager()
                    else -> Unit
                }
            } else {
                fetchModrinthBrowseCatalog()
            }
            return
        }
        binding.dashContent.mgrBrowseShell.visibility = View.GONE
        binding.dashContent.mgrClassicShell.visibility = View.VISIBLE
        when (activeManagerMode) {
            ManagerMode.MODS -> renderModsManager()
            ManagerMode.RESOURCE_PACKS -> renderResourcePacksManager()
            ManagerMode.SHADERS -> renderShadersManager()
            ManagerMode.MODPACKS -> renderModpacksManager()
            ManagerMode.DOWNLOADS -> renderDownloadsManager()
            ManagerMode.VERSIONS -> renderVersionsManager(forceRefresh)
            ManagerMode.RUNTIMES -> renderRuntimesManager()
            ManagerMode.RENDERERS -> renderRenderersManager()
            ManagerMode.LOGS -> renderLogsManager()
        }
    }

    private fun activeLocalContentContainer(): LinearLayout {
        return if (isBrowseShellMode(activeManagerMode)) {
            binding.dashContent.browseListContainer
        } else {
            binding.dashContent.mgrListContainer
        }
    }

    private fun makeBrowseSpinnerAdapter(items: List<String>): ArrayAdapter<String> {
        return object : ArrayAdapter<String>(this, android.R.layout.simple_spinner_item, items) {
            override fun getView(position: Int, convertView: View?, parent: android.view.ViewGroup): View {
                val tv = (super.getView(position, convertView, parent) as TextView).apply {
                    setTextColor(Color.WHITE)
                    textSize = 11f
                    maxLines = 1
                    ellipsize = TextUtils.TruncateAt.END
                    setTypeface(null, Typeface.BOLD)
                }
                return tv
            }

            override fun getDropDownView(position: Int, convertView: View?, parent: android.view.ViewGroup): View {
                val dp = resources.displayMetrics.density
                val tv = (super.getDropDownView(position, convertView, parent) as TextView).apply {
                    setTextColor(Color.WHITE)
                    setBackgroundColor(Color.parseColor("#1D1924"))
                    textSize = 12f
                    setPadding((12f * dp).toInt(), (9f * dp).toInt(), (12f * dp).toInt(), (9f * dp).toInt())
                }
                return tv
            }
        }
    }

    private fun browseProjectType(mode: ManagerMode): String = when (mode) {
        ManagerMode.MODPACKS -> "modpack"
        ManagerMode.RESOURCE_PACKS -> "resourcepack"
        ManagerMode.SHADERS -> "shader"
        else -> "mod"
    }

    private fun browseDisplayTitle(mode: ManagerMode): String = when (mode) {
        ManagerMode.MODPACKS -> "Modpack"
        ManagerMode.MODS -> "Mod"
        ManagerMode.RESOURCE_PACKS -> "Paket sumber"
        ManagerMode.SHADERS -> "Shader"
        ManagerMode.DOWNLOADS -> "Unduhan"
        else -> "Manager"
    }

    private fun browseCategoryOptions(mode: ManagerMode): List<Pair<String, String>> = when (mode) {
        ManagerMode.MODPACKS -> listOf(
            "Semua" to "Semua",
            "optimization" to "Optimasi",
            "adventure" to "Petualangan",
            "magic" to "Sihir",
            "technology" to "Teknologi",
            "multiplayer" to "Multiplayer",
            "lightweight" to "Ringan",
            "kitchen-sink" to "Kitchen Sink",
            "quests" to "Quest"
        )
        ManagerMode.RESOURCE_PACKS -> listOf(
            "Semua" to "Semua",
            "vanilla-like" to "Mirip Vanilla",
            "simplistic" to "Simpel",
            "realistic" to "Realistis",
            "themed" to "Bertema",
            "gui" to "GUI",
            "blocks" to "Blok",
            "items" to "Item",
            "entities" to "Entitas"
        )
        ManagerMode.SHADERS -> listOf(
            "Semua" to "Semua",
            "realistic" to "Realistis",
            "semi-realistic" to "Semi-Realistis",
            "vanilla-like" to "Mirip Vanilla",
            "cartoon" to "Kartun",
            "fantasy" to "Fantasi",
            "high" to "Tinggi",
            "medium" to "Sedang",
            "low" to "Rendah",
            "potato" to "Ringan (Potato)"
        )
        else -> listOf(
            "Semua" to "Semua",
            "optimization" to "Optimasi",
            "library" to "Library",
            "utility" to "Utilitas",
            "technology" to "Teknologi",
            "magic" to "Sihir",
            "adventure" to "Petualangan",
            "worldgen" to "Worldgen",
            "decoration" to "Dekorasi",
            "equipment" to "Peralatan",
            "storage" to "Penyimpanan",
            "food" to "Makanan"
        )
    }

    private fun browseLoaderOptions(mode: ManagerMode): Pair<String, List<String>> = when (mode) {
        ManagerMode.RESOURCE_PACKS -> "Resolusi" to listOf("Semua", "8x-", "16x", "32x", "64x", "128x", "256x", "512x+")
        ManagerMode.SHADERS -> "Shader loader" to listOf("Semua", "iris", "optifine", "oculus", "canvas")
        else -> "Mod loader" to listOf("Semua", "fabric", "forge", "neoforge", "quilt")
    }

    private fun setupBrowseShellListeners() {
        val dc = binding.dashContent
        dc.btnBrowseBack.setOnClickListener {
            selectDashTab(previousTabBeforeManager)
        }
        val switchRail = { mode: ManagerMode ->
            if (activeManagerMode != mode) {
                activeManagerMode = mode
                browseManageMode = false
                browsePageIdx = 0
                browseLoaderFilter = "Semua"
                browseCategoryFilter = "Semua"
                dc.tvBrowseNotice.visibility = View.GONE
            }
            refreshActiveManager(forceRefresh = false)
        }
        dc.btnRailModpack.setOnClickListener { switchRail(ManagerMode.MODPACKS) }
        dc.btnRailMod.setOnClickListener { switchRail(ManagerMode.MODS) }
        dc.btnRailPack.setOnClickListener { switchRail(ManagerMode.RESOURCE_PACKS) }
        dc.btnRailShader.setOnClickListener { switchRail(ManagerMode.SHADERS) }
        dc.btnRailDownloads.setOnClickListener { switchRail(ManagerMode.DOWNLOADS) }

        dc.btnBrowsePrev.setOnClickListener {
            if (browsePageIdx > 0) {
                browsePageIdx--
                fetchModrinthBrowseCatalog()
            }
        }
        dc.btnBrowseNext.setOnClickListener {
            val totalPages = maxOf(1, (browseTotalHits + 11) / 12)
            if (browsePageIdx + 1 < totalPages) {
                browsePageIdx++
                fetchModrinthBrowseCatalog()
            }
        }
        dc.btnBrowseToggleManage.setOnClickListener {
            if (activeManagerMode == ManagerMode.DOWNLOADS) {
                handleManagerSecondaryAction()
                return@setOnClickListener
            }
            browseManageMode = !browseManageMode
            dc.tvBrowseNotice.visibility = View.GONE
            refreshActiveManager(forceRefresh = false)
        }
        dc.btnBrowseImport.setOnClickListener {
            handleManagerPrimaryAction()
        }
        dc.btnBrowseRetry.setOnClickListener {
            fetchModrinthBrowseCatalog()
        }

        dc.etBrowseSearch.addTextChangedListener(object : TextWatcher {
            override fun beforeTextChanged(s: CharSequence?, start: Int, count: Int, after: Int) = Unit
            override fun onTextChanged(s: CharSequence?, start: Int, before: Int, count: Int) {
                if (suppressBrowseSpinnerCallbacks) return
                val next = s?.toString()?.trim().orEmpty()
                if (next == browseQuery) return
                browseQuery = next
                browsePageIdx = 0
                if (browseManageMode) {
                    mgrSearchQuery = next
                    refreshActiveManager(forceRefresh = false)
                } else if (activeManagerMode != ManagerMode.DOWNLOADS) {
                    browseDebounceJob?.cancel()
                    browseDebounceJob = lifecycleScope.launch {
                        delay(380L)
                        fetchModrinthBrowseCatalog()
                    }
                }
            }
            override fun afterTextChanged(s: Editable?) = Unit
        })

        val sortKeys = listOf("downloads", "relevance", "newest", "updated")
        dc.spBrowseSort.onItemSelectedListener = object : AdapterView.OnItemSelectedListener {
            override fun onItemSelected(parent: AdapterView<*>?, view: View?, position: Int, id: Long) {
                if (suppressBrowseSpinnerCallbacks) return
                val next = sortKeys.getOrElse(position) { "downloads" }
                if (next != browseSortBy) {
                    browseSortBy = next
                    browsePageIdx = 0
                    if (!browseManageMode && activeManagerMode != ManagerMode.DOWNLOADS) fetchModrinthBrowseCatalog()
                }
            }
            override fun onNothingSelected(parent: AdapterView<*>?) = Unit
        }
        dc.spBrowseVersion.onItemSelectedListener = object : AdapterView.OnItemSelectedListener {
            override fun onItemSelected(parent: AdapterView<*>?, view: View?, position: Int, id: Long) {
                if (suppressBrowseSpinnerCallbacks) return
                val next = parent?.getItemAtPosition(position)?.toString().orEmpty().ifBlank { "Semua" }
                if (next != browseVersionFilter) {
                    browseVersionFilter = next
                    browsePageIdx = 0
                    if (!browseManageMode && activeManagerMode != ManagerMode.DOWNLOADS) fetchModrinthBrowseCatalog()
                }
            }
            override fun onNothingSelected(parent: AdapterView<*>?) = Unit
        }
        dc.spBrowseLoader.onItemSelectedListener = object : AdapterView.OnItemSelectedListener {
            override fun onItemSelected(parent: AdapterView<*>?, view: View?, position: Int, id: Long) {
                if (suppressBrowseSpinnerCallbacks) return
                val opts = browseLoaderOptions(activeManagerMode).second
                val next = opts.getOrElse(position) { "Semua" }
                if (next != browseLoaderFilter) {
                    browseLoaderFilter = next
                    browsePageIdx = 0
                    if (!browseManageMode && activeManagerMode != ManagerMode.DOWNLOADS) fetchModrinthBrowseCatalog()
                }
            }
            override fun onNothingSelected(parent: AdapterView<*>?) = Unit
        }
        dc.spBrowseCategory.onItemSelectedListener = object : AdapterView.OnItemSelectedListener {
            override fun onItemSelected(parent: AdapterView<*>?, view: View?, position: Int, id: Long) {
                if (suppressBrowseSpinnerCallbacks) return
                val opts = browseCategoryOptions(activeManagerMode)
                val next = opts.getOrElse(position) { "Semua" to "Semua" }.first
                if (next != browseCategoryFilter) {
                    browseCategoryFilter = next
                    browsePageIdx = 0
                    if (!browseManageMode && activeManagerMode != ManagerMode.DOWNLOADS) fetchModrinthBrowseCatalog()
                }
            }
            override fun onNothingSelected(parent: AdapterView<*>?) = Unit
        }
    }

    private fun syncBrowseShellChrome() {
        val dc = binding.dashContent
        val mode = activeManagerMode
        val isDownloads = mode == ManagerMode.DOWNLOADS

        // Highlight active left rail button
        val rails = listOf(
            dc.btnRailModpack to (mode == ManagerMode.MODPACKS),
            dc.btnRailMod to (mode == ManagerMode.MODS),
            dc.btnRailPack to (mode == ManagerMode.RESOURCE_PACKS),
            dc.btnRailShader to (mode == ManagerMode.SHADERS),
            dc.btnRailDownloads to isDownloads
        )
        rails.forEach { (view, active) ->
            if (active) {
                view.setBackgroundResource(R.drawable.bg_xora_btn_active)
                view.alpha = 1f
            } else {
                view.background = null
                view.alpha = 0.78f
            }
        }

        val label = browseDisplayTitle(mode)
        dc.tvBrowseTitle.text = when {
            isDownloads -> "Unduhan"
            browseManageMode -> "Kelola · $label"
            else -> "Unduh · $label"
        }

        val showBrowseControls = !isDownloads && !browseManageMode
        dc.llBrowsePager.visibility = if (showBrowseControls) View.VISIBLE else View.GONE
        dc.browseFiltersScroll.visibility = if (showBrowseControls) View.VISIBLE else View.GONE

        if (isDownloads) {
            dc.tvBrowseToggleManage.text = "Bersihkan"
            dc.btnBrowseToggleManage.setBackgroundResource(R.drawable.bg_xora_btn_glass)
            dc.btnBrowseImport.visibility = View.GONE
        } else {
            dc.btnBrowseImport.visibility = View.VISIBLE
            dc.tvBrowseToggleManage.text = if (browseManageMode) "Unduh" else "Kelola"
            dc.btnBrowseToggleManage.setBackgroundResource(
                if (browseManageMode) R.drawable.bg_xora_btn_active else R.drawable.bg_xora_btn_glass
            )
        }

        // Populate filter spinners without firing duplicate API requests
        suppressBrowseSpinnerCallbacks = true
        try {
            val instNames = if (installedInstances.isNotEmpty()) {
                installedInstances.map { "${it.name} (${it.versionId})" }
            } else {
                listOf("Default (.minecraft)")
            }
            dc.spBrowseInstance.adapter = makeBrowseSpinnerAdapter(instNames)

            val versionList = linkedSetOf("Semua")
            if (selectedVersionId.isNotBlank()) versionList.add(selectedVersionId)
            installedInstances.forEach { if (it.versionId.isNotBlank()) versionList.add(it.versionId) }
            versionList.addAll(
                listOf("1.21.4", "1.21.1", "1.20.4", "1.20.1", "1.19.4", "1.18.2", "1.16.5", "1.12.2", "1.8.9", "1.7.10")
            )
            val versions = versionList.toList()
            dc.spBrowseVersion.adapter = makeBrowseSpinnerAdapter(versions)
            val verIdx = versions.indexOf(browseVersionFilter).takeIf { it >= 0 } ?: 0
            dc.spBrowseVersion.setSelection(verIdx, false)

            if (!browseInitialized) {
                browseInitialized = true
                dc.spBrowsePlatform.adapter = makeBrowseSpinnerAdapter(listOf("Modrinth (Resmi)"))
                dc.spBrowseSort.adapter = makeBrowseSpinnerAdapter(
                    listOf("Terpopuler", "Relevan", "Terbaru", "Terakhir diperbarui")
                )
            }
            val sortKeys = listOf("downloads", "relevance", "newest", "updated")
            val sortIdx = sortKeys.indexOf(browseSortBy).takeIf { it >= 0 } ?: 0
            dc.spBrowseSort.setSelection(sortIdx, false)

            val (loaderLabel, loaderOpts) = browseLoaderOptions(mode)
            dc.tvBrowseLoaderLabel.text = loaderLabel
            dc.spBrowseLoader.adapter = makeBrowseSpinnerAdapter(loaderOpts)
            val loaderIdx = loaderOpts.indexOf(browseLoaderFilter).takeIf { it >= 0 } ?: 0
            dc.spBrowseLoader.setSelection(loaderIdx, false)

            val catOpts = browseCategoryOptions(mode)
            dc.spBrowseCategory.adapter = makeBrowseSpinnerAdapter(catOpts.map { it.second })
            val catIdx = catOpts.indexOfFirst { it.first == browseCategoryFilter }.takeIf { it >= 0 } ?: 0
            dc.spBrowseCategory.setSelection(catIdx, false)

            if (dc.etBrowseSearch.text?.toString() != browseQuery) {
                dc.etBrowseSearch.setText(browseQuery)
            }
        } finally {
            suppressBrowseSpinnerCallbacks = false
        }
    }

    private fun fetchModrinthBrowseCatalog() {
        val dc = binding.dashContent
        val mode = activeManagerMode
        val projectType = browseProjectType(mode)
        val pageSize = 12
        val offset = browsePageIdx * pageSize
        val query = browseQuery
        val ver = browseVersionFilter
        val loader = browseLoaderFilter
        val cat = browseCategoryFilter
        val sort = browseSortBy

        browseSearchJob?.cancel()
        dc.llBrowseLoading.visibility = View.VISIBLE
        dc.llBrowseError.visibility = View.GONE
        dc.browseScrollView.visibility = View.GONE
        dc.tvBrowseStats.text = "Mengambil katalog resmi dari Modrinth API..."

        browseSearchJob = lifecycleScope.launch {
            val result = withContext(Dispatchers.IO) {
                runCatching {
                    ModrinthBrowseClient.searchProjects(
                        projectType = projectType,
                        query = query,
                        gameVersion = ver,
                        loader = loader,
                        category = cat,
                        sortBy = sort,
                        offset = offset,
                        limit = pageSize
                    )
                }
            }
            if (activeManagerMode != mode || browseManageMode || activeTab != DashTab.MANAGER) return@launch
            dc.llBrowseLoading.visibility = View.GONE
            result.onSuccess { res ->
                browseTotalHits = res.totalHits
                val totalPages = maxOf(1, (res.totalHits + pageSize - 1) / pageSize)
                dc.tvBrowsePage.text = "${browsePageIdx + 1} / $totalPages"
                dc.btnBrowsePrev.alpha = if (browsePageIdx > 0) 1f else 0.35f
                dc.btnBrowseNext.alpha = if (browsePageIdx + 1 < totalPages) 1f else 0.35f
                dc.tvBrowseStats.text = "${ModrinthBrowseClient.formatProjectCountId(res.totalHits)} hasil dari Modrinth API"
                dc.browseScrollView.visibility = View.VISIBLE
                dc.browseScrollView.scrollTo(0, 0)
                renderModrinthHits(res.hits, mode)
            }.onFailure { err ->
                dc.browseScrollView.visibility = View.GONE
                dc.llBrowseError.visibility = View.VISIBLE
                dc.tvBrowseStats.text = "Gagal terhubung ke Modrinth API"
                dc.tvBrowseError.text = "Tidak dapat mengambil katalog dari Modrinth: ${err.message ?: "Periksa koneksi internet"}"
            }
        }
    }

    private fun renderModrinthHits(hits: List<ModrinthBrowseClient.ModrinthProject>, mode: ManagerMode) {
        val dc = binding.dashContent
        val container = dc.browseListContainer
        container.removeAllViews()
        if (hits.isEmpty()) {
            addManagerEmpty(container, "Tidak ada proyek ditemukan untuk filter saat ini.")
            return
        }
        val dp = resources.displayMetrics.density
        val fallbackIcon = when (mode) {
            ManagerMode.MODPACKS -> R.drawable.ic_rail_modpack
            ManagerMode.RESOURCE_PACKS -> R.drawable.ic_rail_pack
            ManagerMode.SHADERS -> R.drawable.ic_rail_shader
            else -> R.drawable.ic_rail_mod
        }
        hits.forEach { item ->
            val card = LinearLayout(this).apply {
                orientation = LinearLayout.HORIZONTAL
                gravity = Gravity.CENTER_VERTICAL
                setBackgroundResource(R.drawable.bg_xora_browse_card)
                setPadding((10f * dp).toInt(), (9f * dp).toInt(), (12f * dp).toInt(), (9f * dp).toInt())
                isClickable = true
                isFocusable = true
                layoutParams = LinearLayout.LayoutParams(
                    LinearLayout.LayoutParams.MATCH_PARENT,
                    LinearLayout.LayoutParams.WRAP_CONTENT
                ).apply { bottomMargin = (7f * dp).toInt() }
                setOnClickListener { openModrinthProjectDialog(item, mode) }
            }

            val iconWrap = FrameLayout(this).apply {
                setBackgroundResource(R.drawable.bg_xora_row_card)
                clipToOutline = true
                layoutParams = LinearLayout.LayoutParams((46f * dp).toInt(), (46f * dp).toInt()).apply {
                    marginEnd = (10f * dp).toInt()
                }
            }
            val iconView = ImageView(this).apply {
                scaleType = ImageView.ScaleType.CENTER_CROP
                setImageResource(fallbackIcon)
                val p = (10f * dp).toInt()
                setPadding(p, p, p, p)
                layoutParams = FrameLayout.LayoutParams(
                    FrameLayout.LayoutParams.MATCH_PARENT,
                    FrameLayout.LayoutParams.MATCH_PARENT
                )
            }
            iconWrap.addView(iconView)
            card.addView(iconWrap)

            if (item.iconUrl.isNotBlank()) {
                val expectedUrl = item.iconUrl
                iconView.tag = expectedUrl
                lifecycleScope.launch {
                    val bmp = withContext(Dispatchers.IO) {
                        ModrinthBrowseClient.loadIconBitmap(expectedUrl)
                    }
                    if (bmp != null && iconView.tag == expectedUrl) {
                        iconView.setPadding(0, 0, 0, 0)
                        iconView.setImageBitmap(bmp)
                    }
                }
            }

            val textCol = LinearLayout(this).apply {
                orientation = LinearLayout.VERTICAL
                layoutParams = LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f)
            }
            textCol.addView(TextView(this).apply {
                text = item.title
                setTextColor(Color.WHITE)
                textSize = 13f
                setTypeface(null, Typeface.BOLD)
                maxLines = 1
                ellipsize = TextUtils.TruncateAt.END
            })
            textCol.addView(TextView(this).apply {
                text = item.description.ifBlank { "Proyek resmi Modrinth" }
                setTextColor(Color.parseColor("#D1D5DB"))
                textSize = 10.5f
                maxLines = 1
                ellipsize = TextUtils.TruncateAt.END
                layoutParams = LinearLayout.LayoutParams(
                    LinearLayout.LayoutParams.MATCH_PARENT,
                    LinearLayout.LayoutParams.WRAP_CONTENT
                ).apply { topMargin = (2f * dp).toInt() }
            })
            val tags = item.categories.take(3).joinToString(", ") { c ->
                c.replaceFirstChar { if (it.isLowerCase()) it.titlecase(Locale.US) else it.toString() }
            }.ifBlank { browseDisplayTitle(mode) }
            val dlStr = "${ModrinthBrowseClient.formatDownloadsCompact(item.downloads)} ↓"
            val dateStr = ModrinthBrowseClient.formatDateShortId(item.dateModified)
            val meta = listOf(item.author, tags, dlStr, dateStr).filter { it.isNotBlank() }.joinToString(" · ")
            textCol.addView(TextView(this).apply {
                text = meta
                setTextColor(Color.parseColor("#FFD27A"))
                textSize = 9.5f
                setTypeface(null, Typeface.BOLD)
                maxLines = 1
                ellipsize = TextUtils.TruncateAt.END
                layoutParams = LinearLayout.LayoutParams(
                    LinearLayout.LayoutParams.MATCH_PARENT,
                    LinearLayout.LayoutParams.WRAP_CONTENT
                ).apply { topMargin = (3f * dp).toInt() }
            })
            card.addView(textCol)
            container.addView(card)
        }
    }

    private fun openModrinthProjectDialog(item: ModrinthBrowseClient.ModrinthProject, mode: ManagerMode) {
        if (isFinishing || isDestroyed) return
        val dp = resources.displayMetrics.density
        val scroll = android.widget.ScrollView(this).apply { isFillViewport = true }
        val body = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding((20f * dp).toInt(), (10f * dp).toInt(), (20f * dp).toInt(), (10f * dp).toInt())
        }
        scroll.addView(body)
        body.addView(TextView(this).apply {
            text = "Oleh ${item.author} · ${ModrinthBrowseClient.formatDownloadsCompact(item.downloads)} unduhan · Modrinth"
            setTextColor(Color.parseColor("#FFD27A"))
            textSize = 11.5f
            setTypeface(null, Typeface.BOLD)
        })
        body.addView(TextView(this).apply {
            text = item.description.ifBlank { "Tidak ada deskripsi singkat." }
            setTextColor(Color.parseColor("#E5E7EB"))
            textSize = 12.5f
            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
            ).apply { topMargin = (8f * dp).toInt() }
        })
        val versionsStatus = TextView(this).apply {
            text = "Mengambil daftar versi dari Modrinth..."
            setTextColor(Color.parseColor("#B8FFFFFF"))
            textSize = 11.5f
            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
            ).apply { topMargin = (12f * dp).toInt() }
        }
        body.addView(versionsStatus)

        val versionsContainer = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
            ).apply { topMargin = (8f * dp).toInt() }
        }
        body.addView(versionsContainer)

        val dialog = AlertDialog.Builder(this)
            .setTitle(item.title)
            .setView(scroll)
            .setNegativeButton("Tutup", null)
            .show()

        val targetDirName = when (mode) {
            ManagerMode.MODPACKS -> "modpacks"
            ManagerMode.RESOURCE_PACKS -> "resourcepacks"
            ManagerMode.SHADERS -> "shaderpacks"
            else -> "mods"
        }

        lifecycleScope.launch {
            val res = withContext(Dispatchers.IO) {
                runCatching {
                    val loaderParam = if (mode == ManagerMode.MODS || mode == ManagerMode.MODPACKS) browseLoaderFilter else ""
                    val list = ModrinthBrowseClient.getProjectVersions(
                        projectId = item.projectId,
                        gameVersion = browseVersionFilter,
                        loader = loaderParam
                    )
                    if (list.isNotEmpty()) list
                    else ModrinthBrowseClient.getProjectVersions(projectId = item.projectId)
                }
            }
            if (!dialog.isShowing || isFinishing || isDestroyed) return@launch
            res.onSuccess { versions ->
                if (versions.isEmpty()) {
                    versionsStatus.text = "Tidak ada file unduhan tersedia untuk proyek ini."
                    return@onSuccess
                }
                versionsStatus.text = "Pilih versi untuk diunduh ke .minecraft/$targetDirName:"
                versions.take(15).forEach { ver ->
                    val row = LinearLayout(this@MainActivity).apply {
                        orientation = LinearLayout.HORIZONTAL
                        gravity = Gravity.CENTER_VERTICAL
                        setBackgroundResource(R.drawable.bg_xora_row_card)
                        setPadding((10f * dp).toInt(), (8f * dp).toInt(), (10f * dp).toInt(), (8f * dp).toInt())
                        layoutParams = LinearLayout.LayoutParams(
                            LinearLayout.LayoutParams.MATCH_PARENT,
                            LinearLayout.LayoutParams.WRAP_CONTENT
                        ).apply { bottomMargin = (6f * dp).toInt() }
                    }
                    val info = LinearLayout(this@MainActivity).apply {
                        orientation = LinearLayout.VERTICAL
                        layoutParams = LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f).apply {
                            marginEnd = (8f * dp).toInt()
                        }
                    }
                    info.addView(TextView(this@MainActivity).apply {
                        text = ver.name
                        setTextColor(Color.WHITE)
                        textSize = 12f
                        setTypeface(null, Typeface.BOLD)
                        maxLines = 1
                        ellipsize = TextUtils.TruncateAt.END
                    })
                    val mcText = ver.gameVersions.take(3).joinToString(", ").ifBlank { "-" }
                    val ldText = ver.loaders.take(2).joinToString(", ")
                    info.addView(TextView(this@MainActivity).apply {
                        text = "MC $mcText${if (ldText.isNotBlank()) " · $ldText" else ""} · ${formatBytesCompact(ver.sizeBytes)}"
                        setTextColor(Color.parseColor("#CBD5E1"))
                        textSize = 10f
                        maxLines = 1
                        ellipsize = TextUtils.TruncateAt.END
                    })
                    row.addView(info)

                    val installBtn = androidx.appcompat.widget.AppCompatButton(this@MainActivity).apply {
                        text = "Pasang"
                        isAllCaps = false
                        textSize = 11f
                        setTextColor(Color.WHITE)
                        setTypeface(null, Typeface.BOLD)
                        backgroundTintList = null
                        stateListAnimator = null
                        setBackgroundResource(R.drawable.bg_xora_btn_active)
                        minHeight = 0
                        minimumHeight = 0
                        setPadding((12f * dp).toInt(), (6f * dp).toInt(), (12f * dp).toInt(), (6f * dp).toInt())
                        setOnClickListener {
                            isEnabled = false
                            text = "0%"
                            val app = application as NexoraApplication
                            val targetDir = File(app.storageManager.baseDir, ".minecraft/$targetDirName")
                            lifecycleScope.launch {
                                val dlRes = withContext(Dispatchers.IO) {
                                    runCatching {
                                        ModrinthBrowseClient.downloadProjectFile(
                                            downloadUrl = ver.downloadUrl,
                                            targetDir = targetDir,
                                            rawFileName = ver.fileName
                                        ) { pct ->
                                            runOnUiThread { text = "$pct%" }
                                        }
                                    }
                                }
                                dlRes.onSuccess { savedFile ->
                                    text = "Terpasang"
                                    setBackgroundResource(R.drawable.bg_xora_btn_glass)
                                    showToast("Berhasil dipasang: ${savedFile.name}")
                                    showManagerNotice("Terpasang ke .minecraft/$targetDirName/${savedFile.name}")
                                    updateContentTabCounts()
                                }.onFailure { err ->
                                    isEnabled = true
                                    text = "Pasang"
                                    showToast("Gagal mengunduh: ${err.message}")
                                }
                            }
                        }
                    }
                    row.addView(installBtn)
                    versionsContainer.addView(row)
                }
            }.onFailure { err ->
                versionsStatus.text = "Gagal mengambil versi: ${err.message ?: "Coba lagi"}"
            }
        }
    }

    private fun renderBrowseDownloadsView() {
        val dc = binding.dashContent
        dc.llBrowseLoading.visibility = View.GONE
        dc.llBrowseError.visibility = View.GONE
        dc.browseScrollView.visibility = View.VISIBLE
        lifecycleScope.launch {
            val queue: JSONArray = withContext<JSONArray>(Dispatchers.IO) {
                runCatching { JSONObject(JavaCoreEngine.getDownloadQueue()).optJSONArray("queue") ?: JSONArray() }
                    .getOrElse { JSONArray() }
            }
            if (isFinishing || isDestroyed) return@launch
            val container = dc.browseListContainer
            container.removeAllViews()
            var count = 0
            val dl: VersionDownloadState = lastDownloadState
            if (dl.versionId.isNotBlank() && (dl.active || dl.failed || dl.completed)) {
                count++
                val stageText: String = dl.phase.ifBlank { dl.label }.ifBlank {
                    when {
                        dl.failed -> "Gagal"
                        dl.completed -> "Selesai"
                        else -> "Mengunduh"
                    }
                }
                addManagerCard(
                    container = container,
                    title = "Minecraft ${dl.versionId}",
                    subtitle = "$stageText · ${dl.progress}%",
                    badge = if (dl.failed) "GAGAL" else if (dl.completed) "SELESAI" else "MENGUNDUH",
                    badgeActive = dl.active || dl.completed,
                    actions = if (dl.active) listOf("Batalkan" to (false to { viewModel.cancelActiveVersionDownload() })) else emptyList()
                )
            }
            for (i in 0 until queue.length()) {
                val obj = queue.optJSONObject(i) ?: continue
                val id: String = obj.optString("id")
                val url: String = obj.optString("url")
                val status: String = obj.optString("status", "queued")
                val isActiveTask: Boolean = status == "queued" || status == "downloading"
                count++
                addManagerCard(
                    container = container,
                    title = url.substringAfterLast('/').ifBlank { id },
                    subtitle = "$status · $url",
                    badge = status.uppercase(Locale.US),
                    badgeActive = status == "completed" || status == "downloading",
                    actions = listOf(
                        (if (isActiveTask) "Batalkan" else "Hapus") to (false to {
                            if (id.isNotBlank()) {
                                lifecycleScope.launch {
                                    withContext<Boolean>(Dispatchers.IO) {
                                        if (isActiveTask) {
                                            JavaCoreEngine.cancelDownload(id)
                                        } else {
                                            JavaCoreEngine.removeDownload(id)
                                        }
                                    }
                                    if (!isFinishing && !isDestroyed) {
                                        renderBrowseDownloadsView()
                                    }
                                }
                            }
                        })
                    )
                )
            }
            dc.tvBrowseStats.text = "$count tugas unduhan"
            if (count == 0) {
                addManagerEmpty(container, "Belum ada tugas unduhan tercatat. Pasang Mod, Modpack, Paket sumber, atau Shader untuk memantau statusnya di sini.")
            }
        }
    }

    private fun configureManagerChrome(
        title: String,
        subtitle: String,
        primaryText: String,
        secondaryText: String? = null,
        showSearch: Boolean = false,
        searchHint: String = "Cari…",
        showLiveDl: Boolean = false
    ) {
        binding.dashContent.tvMgrTitle.text = title
        binding.dashContent.tvMgrSubtitle.text = subtitle
        binding.dashContent.btnMgrPrimary.text = primaryText
        if (secondaryText != null) {
            binding.dashContent.btnMgrSecondary.visibility = View.VISIBLE
            binding.dashContent.btnMgrSecondary.text = secondaryText
        } else {
            binding.dashContent.btnMgrSecondary.visibility = View.GONE
        }
        binding.dashContent.mgrSearchRow.visibility = if (showSearch) View.VISIBLE else View.GONE
        binding.dashContent.etMgrSearch.hint = searchHint
        if (!showSearch) binding.dashContent.mgrFilterChipsRow.removeAllViews()
        val dl = lastDownloadState
        val visibleDl = showLiveDl && (dl.active || dl.failed || dl.completed)
        binding.dashContent.mgrLiveDlCard.visibility = if (visibleDl) View.VISIBLE else View.GONE
    }

    private fun renderModsManager() {
        val app = application as NexoraApplication
        val gameDir = File(app.storageManager.baseDir, ".minecraft").absolutePath
        configureManagerChrome(
            title = "Mods Manager",
            subtitle = "Folder: .minecraft/mods · Deteksi Fabric, Quilt, Forge & NeoForge",
            primaryText = "+ Import Mod (.jar)",
            secondaryText = "Backup Mods",
            showSearch = true,
            searchHint = "Cari nama mod atau loader…"
        )
        lifecycleScope.launch {
            val arr = withContext(Dispatchers.IO) {
                runCatching {
                    JSONObject(JavaContentManager.scanMods(gameDir)).optJSONArray("mods") ?: JSONArray()
                }.getOrElse { JSONArray() }
            }
            val container = activeLocalContentContainer()
            container.removeAllViews()
            if (isBrowseShellMode(activeManagerMode)) {
                binding.dashContent.llBrowseLoading.visibility = View.GONE
                binding.dashContent.llBrowseError.visibility = View.GONE
                binding.dashContent.browseScrollView.visibility = View.VISIBLE
                binding.dashContent.tvBrowseStats.text = "${arr.length()} mod terpasang di .minecraft/mods"
            }
            val q = mgrSearchQuery.lowercase(Locale.US)
            var shown = 0
            for (i in 0 until arr.length()) {
                val obj = arr.optJSONObject(i) ?: continue
                val fileName = obj.optString("fileName")
                val loader = obj.optString("loader", "unknown")
                val enabled = obj.optBoolean("enabled", true)
                val size = obj.optLong("sizeBytes", 0L)
                if (q.isNotBlank() && !fileName.lowercase(Locale.US).contains(q) && !loader.lowercase(Locale.US).contains(q)) continue
                shown++
                addManagerCard(
                    container = container,
                    title = fileName.removeSuffix(".disabled"),
                    subtitle = "Loader: ${loader.uppercase(Locale.US)} · Ukuran: ${formatBytesCompact(size)}",
                    badge = if (enabled) "AKTIF" else "NONAKTIF",
                    badgeActive = enabled,
                    actions = listOf(
                        (if (enabled) "Nonaktifkan" else "Aktifkan") to (enabled to {
                            lifecycleScope.launch {
                                withContext(Dispatchers.IO) {
                                    JavaContentManager.setModEnabled(gameDir, fileName, !enabled)
                                }
                                showToast(if (enabled) "Mod dinonaktifkan" else "Mod diaktifkan")
                                renderModsManager()
                            }
                        }),
                        "Hapus" to (false to {
                            lifecycleScope.launch {
                                withContext(Dispatchers.IO) { JavaContentManager.removeMod(gameDir, fileName) }
                                showToast("Mod dihapus")
                                updateContentTabCounts()
                                renderModsManager()
                            }
                        })
                    )
                )
            }
            binding.dashContent.tvMgrCountBadge.text = "${arr.length()} mod"
            if (shown == 0) {
                addManagerEmpty(
                    container,
                    if (arr.length() == 0) "Belum ada mod terpasang. Tekan '+ Import Mod (.jar)' untuk menambahkan mod dari penyimpanan perangkat."
                    else "Tidak ada mod cocok dengan pencarian '$mgrSearchQuery'."
                )
            }
        }
    }

    private fun renderResourcePacksManager() {
        val app = application as NexoraApplication
        val gameDir = File(app.storageManager.baseDir, ".minecraft").absolutePath
        val packsDir = File(gameDir, "resourcepacks")
        configureManagerChrome(
            title = "Resource Packs",
            subtitle = "Folder: .minecraft/resourcepacks · Urutan tersimpan ke options.txt",
            primaryText = "+ Import Pack (.zip)",
            secondaryText = "Backup Packs",
            showSearch = false
        )
        lifecycleScope.launch {
            val loaded = withContext(Dispatchers.IO) {
                val arr = runCatching {
                    JSONObject(JavaContentManager.scanResourcePacks(gameDir)).optJSONArray("resourcePacks") ?: JSONArray()
                }.getOrElse { JSONArray() }
                val opts = File(gameDir, "options.txt")
                val activeLine = if (opts.exists()) opts.readLines().firstOrNull { it.startsWith("resourcePacks:") }.orEmpty() else ""
                val enabledList = activeLine.substringAfter('[', "").substringBefore(']', "")
                    .split(',').map { it.trim().removeSurrounding("\"").removePrefix("file/") }.filter { it.isNotBlank() }
                Pair(arr, enabledList)
            }
            val arr = loaded.first
            val enabledList = loaded.second
            val container = activeLocalContentContainer()
            container.removeAllViews()
            if (isBrowseShellMode(activeManagerMode)) {
                binding.dashContent.llBrowseLoading.visibility = View.GONE
                binding.dashContent.llBrowseError.visibility = View.GONE
                binding.dashContent.browseScrollView.visibility = View.VISIBLE
                binding.dashContent.tvBrowseStats.text = "${arr.length()} resource pack terpasang di .minecraft/resourcepacks"
            }
            for (i in 0 until arr.length()) {
                val obj = arr.optJSONObject(i) ?: continue
                val fileName = obj.optString("fileName")
                val valid = obj.optBoolean("valid", false)
                val fmt = obj.optInt("packFormat", -1)
                val size = obj.optLong("sizeBytes", 0L)
                val enabled = enabledList.contains(fileName)
                addManagerCard(
                    container = container,
                    title = fileName,
                    subtitle = "${if (valid) "pack.mcmeta OK (format $fmt)" else "pack.mcmeta tidak ditemukan"} · ${formatBytesCompact(size)}",
                    badge = if (enabled) "AKTIF" else "NONAKTIF",
                    badgeActive = enabled,
                    actions = listOf(
                        (if (enabled) "Matikan" else "Pakai") to (enabled to {
                            lifecycleScope.launch {
                                withContext(Dispatchers.IO) {
                                    JavaContentManager.setResourcePackEnabled(gameDir, fileName, !enabled)
                                }
                                showToast(if (enabled) "Resource pack dimatikan" else "Resource pack diaktifkan")
                                renderResourcePacksManager()
                            }
                        }),
                        "Hapus" to (false to {
                            lifecycleScope.launch {
                                withContext(Dispatchers.IO) { JavaContentManager.removeFromDir(packsDir, fileName) }
                                showToast("Resource pack dihapus")
                                updateContentTabCounts()
                                renderResourcePacksManager()
                            }
                        })
                    )
                )
            }
            binding.dashContent.tvMgrCountBadge.text = "${arr.length()} pack"
            if (arr.length() == 0) {
                addManagerEmpty(container, "Belum ada resource pack. Tekan '+ Import Pack (.zip)' untuk menambahkan.")
            }
        }
    }

    private fun renderShadersManager() {
        val app = application as NexoraApplication
        val gameDir = File(app.storageManager.baseDir, ".minecraft").absolutePath
        val shadersDir = File(gameDir, "shaderpacks")
        configureManagerChrome(
            title = "Shader Manager",
            subtitle = "Folder: .minecraft/shaderpacks · Konfigurasi Iris & OptiFine otomatis",
            primaryText = "+ Import Shader (.zip)",
            secondaryText = null,
            showSearch = false
        )
        lifecycleScope.launch {
            val loaded = withContext(Dispatchers.IO) {
                val arr = runCatching {
                    JSONObject(JavaContentManager.scanShaders(gameDir)).optJSONArray("shaders") ?: JSONArray()
                }.getOrElse { JSONArray() }
                val cfg = runCatching { JSONObject(JavaContentManager.readShaderConfig(gameDir)).optString("irisProperties") }.getOrDefault("")
                val activeName = cfg.lines().firstOrNull { it.startsWith("shaderPack=") }?.substringAfter('=')?.trim().orEmpty()
                val enabled = cfg.contains("enableShaders=true")
                Triple(arr, activeName, enabled)
            }
            val arr = loaded.first
            val activeName = loaded.second
            val shadersEnabled = loaded.third
            val container = activeLocalContentContainer()
            container.removeAllViews()
            if (isBrowseShellMode(activeManagerMode)) {
                binding.dashContent.llBrowseLoading.visibility = View.GONE
                binding.dashContent.llBrowseError.visibility = View.GONE
                binding.dashContent.browseScrollView.visibility = View.VISIBLE
                binding.dashContent.tvBrowseStats.text = "${arr.length()} shader terpasang di .minecraft/shaderpacks"
            }
            for (i in 0 until arr.length()) {
                val obj = arr.optJSONObject(i) ?: continue
                val fileName = obj.optString("fileName")
                val valid = obj.optBoolean("valid", false)
                val size = obj.optLong("sizeBytes", 0L)
                val isActive = shadersEnabled && activeName == fileName
                addManagerCard(
                    container = container,
                    title = fileName,
                    subtitle = "${if (valid) "Struktur shaders/ valid" else "Format tidak lengkap"} · ${formatBytesCompact(size)}",
                    badge = if (isActive) "AKTIF" else "SIAP",
                    badgeActive = isActive,
                    actions = listOf(
                        (if (isActive) "Nonaktifkan" else "Aktifkan") to (isActive to {
                            lifecycleScope.launch {
                                withContext(Dispatchers.IO) {
                                    JavaContentManager.applyShaderConfig(gameDir, fileName, !isActive, "{}", "{}")
                                }
                                showToast(if (isActive) "Shader dinonaktifkan" else "Shader '$fileName' diaktifkan")
                                renderShadersManager()
                            }
                        }),
                        "Hapus" to (false to {
                            lifecycleScope.launch {
                                withContext(Dispatchers.IO) { JavaContentManager.removeFromDir(shadersDir, fileName) }
                                showToast("Shader dihapus")
                                updateContentTabCounts()
                                renderShadersManager()
                            }
                        })
                    )
                )
            }
            binding.dashContent.tvMgrCountBadge.text = "${arr.length()} shader"
            if (arr.length() == 0) {
                addManagerEmpty(container, "Belum ada shader pack. Tekan '+ Import Shader (.zip)' untuk menambahkan.")
            }
        }
    }

    private fun renderModpacksManager() {
        val app = application as NexoraApplication
        val gameDir = File(app.storageManager.baseDir, ".minecraft").absolutePath
        val modpacksDir = File(gameDir, "modpacks").apply { mkdirs() }
        configureManagerChrome(
            title = "Modpack Manager",
            subtitle = "Folder: .minecraft/modpacks · Modrinth .mrpack & CurseForge .zip",
            primaryText = "+ Import Modpack",
            secondaryText = null,
            showSearch = false
        )
        lifecycleScope.launch {
            val files = withContext(Dispatchers.IO) {
                modpacksDir.listFiles { f ->
                    val ext = f.extension.lowercase(Locale.US)
                    ext == "mrpack" || ext == "zip"
                }?.sortedBy { it.name.lowercase(Locale.US) }.orEmpty()
            }
            val container = activeLocalContentContainer()
            container.removeAllViews()
            if (isBrowseShellMode(activeManagerMode)) {
                binding.dashContent.llBrowseLoading.visibility = View.GONE
                binding.dashContent.llBrowseError.visibility = View.GONE
                binding.dashContent.browseScrollView.visibility = View.VISIBLE
                binding.dashContent.tvBrowseStats.text = "${files.size} modpack tersimpan di .minecraft/modpacks"
            }
            files.forEach { file ->
                addManagerCard(
                    container = container,
                    title = file.name,
                    subtitle = "Ukuran: ${formatBytesCompact(file.length())}",
                    badge = file.extension.uppercase(Locale.US),
                    badgeActive = false,
                    actions = listOf(
                        "Inspeksi" to (false to {
                            lifecycleScope.launch {
                                val info = withContext(Dispatchers.IO) {
                                    runCatching { JSONObject(JavaContentManager.inspectModpackArchive(file.absolutePath)) }
                                        .getOrElse { JSONObject().put("ok", false).put("error", it.message) }
                                }
                                if (info.optBoolean("ok")) {
                                    val fmt = info.optString("format").uppercase(Locale.US)
                                    val mf = info.optJSONObject("manifest")
                                    val name = mf?.optString("name")?.ifBlank { file.name } ?: file.name
                                    val ver = mf?.optString("versionId")?.ifBlank { mf.optString("version") }.orEmpty()
                                    showManagerNotice("Modpack $fmt: $name $ver")
                                } else {
                                    showManagerNotice(info.optString("error", "Arsip modpack tidak valid"))
                                }
                            }
                        }),
                        "Ekstrak" to (true to {
                            lifecycleScope.launch {
                                val msg = withContext(Dispatchers.IO) {
                                    runCatching {
                                        val res = JSONObject(JavaContentManager.extractModpackOverrides(file.absolutePath, gameDir))
                                        "Overrides diekstrak: ${res.optInt("extractedCount")} file ke .minecraft"
                                    }.getOrElse { "Gagal ekstrak: ${it.message}" }
                                }
                                showToast(msg)
                                showManagerNotice(msg)
                                updateContentTabCounts()
                            }
                        }),
                        "Hapus" to (false to {
                            lifecycleScope.launch {
                                withContext(Dispatchers.IO) { JavaContentManager.removeFromDir(modpacksDir, file.name) }
                                showToast("Modpack dihapus")
                                updateContentTabCounts()
                                renderModpacksManager()
                            }
                        })
                    )
                )
            }
            binding.dashContent.tvMgrCountBadge.text = "${files.size} modpack"
            if (files.isEmpty()) {
                addManagerEmpty(container, "Belum ada arsip modpack. Tekan '+ Import Modpack' untuk memilih .mrpack atau .zip.")
            }
        }
    }

    private fun renderDownloadsManager() {
        configureManagerChrome(
            title = "Download Manager",
            subtitle = "Pantau, batalkan, coba lagi, dan bersihkan antrean HTTPS resmi Mojang",
            primaryText = "+ Antre Manifest",
            secondaryText = "Bersihkan Selesai",
            showSearch = false,
            showLiveDl = true
        )
        lifecycleScope.launch {
            val queue = withContext(Dispatchers.IO) {
                runCatching { JSONObject(JavaCoreEngine.getDownloadQueue()).optJSONArray("queue") ?: JSONArray() }
                    .getOrElse { JSONArray() }
            }
            val container = binding.dashContent.mgrListContainer
            container.removeAllViews()
            var activeCount = if (lastDownloadState.active) 1 else 0
            for (i in 0 until queue.length()) {
                val obj = queue.optJSONObject(i) ?: continue
                val id = obj.optString("id")
                val url = obj.optString("url")
                val status = obj.optString("status", "queued")
                if (status == "queued" || status == "downloading") activeCount++
                addManagerCard(
                    container = container,
                    title = url.substringAfterLast('/').ifBlank { id },
                    subtitle = "$status · $url",
                    badge = status.uppercase(Locale.US),
                    badgeActive = status == "completed" || status == "downloading",
                    actions = listOf(
                        "Batal/Hapus" to (false to {
                            if (id.isNotBlank()) {
                                runCatching { JavaCoreEngine.setDownloadStatus(id, "cancelled") }
                            }
                            renderDownloadsManager()
                        })
                    )
                )
            }
            binding.dashContent.tvMgrCountBadge.text = "$activeCount aktif · ${queue.length()} antrean"
            if (queue.length() == 0 && !lastDownloadState.active && !lastDownloadState.failed) {
                addManagerEmpty(container, "Tidak ada unduhan dalam antrean. Pilih versi Minecraft untuk memulai unduhan resmi.")
            }
        }
    }

    private fun renderVersionsManager(forceRefresh: Boolean) {
        configureManagerChrome(
            title = "Version Manager",
            subtitle = "Katalog lengkap resmi Mojang (online + cache offline), verifikasi, repair & hapus",
            primaryText = if (mgrShowAllVersions) "Ringkas (100)" else "Tampilkan Semua",
            secondaryText = "Muat Ulang Online",
            showSearch = true,
            searchHint = "Cari versi (mis. 1.21.4, 1.20.1, 1.16.5, 1.8.9)…",
            showLiveDl = true
        )
        val chipsRow = binding.dashContent.mgrFilterChipsRow
        chipsRow.removeAllViews()
        listOf(
            "release" to "Release",
            "snapshot" to "Snapshot",
            "old_beta" to "Old Beta",
            "old_alpha" to "Old Alpha",
            "installed" to "Installed",
            "all" to "Semua"
        ).forEach { (key, label) ->
            addManagerChip(chipsRow, label, mgrVersionFilter == key) {
                mgrVersionFilter = key
                renderVersionsManager(forceRefresh = false)
            }
        }

        lifecycleScope.launch {
            val loaded = withContext(Dispatchers.IO) {
                val vm = VersionManager()
                val installedArr = runCatching {
                    JSONObject(vm.listInstalledVersions()).optJSONArray("installed") ?: JSONArray()
                }.getOrElse { JSONArray() }
                val catalogArr = if (mgrVersionFilter == "installed") {
                    JSONArray()
                } else {
                    runCatching {
                        val raw = JavaCoreEngine.fetchVersionManifest(forceRefresh, mgrVersionFilter)
                        JSONObject(raw).optJSONArray("versions") ?: JSONArray()
                    }.getOrElse { JSONArray() }
                }
                Pair(installedArr, catalogArr)
            }
            val installedArr = loaded.first
            val catalogArr = loaded.second
            installedVersionIds = (0 until installedArr.length()).mapNotNull { i ->
                installedArr.optJSONObject(i)?.optString("versionId")?.takeIf { it.isNotBlank() }
            }.toSet()

            val q = mgrSearchQuery.lowercase(Locale.US)
            val container = binding.dashContent.mgrListContainer
            container.removeAllViews()

            // Section 1: Installed versions on disk
            if (installedArr.length() > 0) {
                addManagerSectionHeader(container, "Terpasang di Perangkat (${installedArr.length()})")
                for (i in 0 until installedArr.length()) {
                    val rec = installedArr.optJSONObject(i) ?: continue
                    val verId = rec.optString("versionId")
                    if (q.isNotBlank() && !verId.lowercase(Locale.US).contains(q)) continue
                    val status = rec.optString("integrityStatus", "installed")
                    val isSelected = selectedVersionId == verId
                    addManagerCard(
                        container = container,
                        title = "Minecraft $verId",
                        subtitle = "Status: $status · Asset: ${rec.optString("assetScope", "full")}",
                        badge = if (isSelected) "AKTIF" else status.uppercase(Locale.US),
                        badgeActive = isSelected || status == "installed",
                        actions = listOf(
                            "Pilih" to (isSelected to {
                                selectedVersionId = verId
                                selectedInstance = installedInstances.firstOrNull { it.versionId == verId }
                                prefs.edit().putString(KEY_SELECTED_VERSION, verId).apply()
                                updateCapsuleTexts()
                                showToast("Minecraft $verId aktif")
                                renderVersionsManager(false)
                            }),
                            "Verify" to (false to {
                                lifecycleScope.launch {
                                    val res = withContext(Dispatchers.IO) { runCatching { VersionManager().verifyVersion(verId) }.getOrDefault("{}") }
                                    val ok = runCatching { JSONObject(res).optBoolean("ok", false) }.getOrDefault(false)
                                    showManagerNotice(if (ok) "Verifikasi SHA-1 OK untuk Minecraft $verId" else "Perlu repair untuk Minecraft $verId")
                                }
                            }),
                            "Repair" to (false to {
                                lastNotifiedCompletedVersion = null
                                lastNotifiedFailedVersion = null
                                viewModel.installMinecraftVersionWithProgress(verId)
                                showToast("Memperbaiki Minecraft $verId…")
                            }),
                            "Hapus" to (false to {
                                lifecycleScope.launch {
                                    withContext(Dispatchers.IO) { runCatching { VersionManager().deleteVersion(verId) } }
                                    showToast("Versi $verId dihapus")
                                    updateContentTabCounts()
                                    renderVersionsManager(false)
                                }
                            })
                        )
                    )
                }
            }

            // Section 2: Full Mojang catalog
            if (mgrVersionFilter != "installed") {
                val matching = mutableListOf<JSONObject>()
                for (i in 0 until catalogArr.length()) {
                    val o = catalogArr.optJSONObject(i) ?: continue
                    val id = o.optString("id")
                    if (q.isBlank() || id.lowercase(Locale.US).contains(q)) matching.add(o)
                }
                val limit = if (mgrShowAllVersions || q.isNotBlank()) matching.size else minOf(matching.size, 100)
                addManagerSectionHeader(container, "Katalog Resmi Mojang (${matching.size} versi)")
                matching.take(limit).forEach { o ->
                    val verId = o.optString("id")
                    val type = o.optString("type", "release")
                    val relYear = o.optString("releaseTime").take(10)
                    val isInstalled = installedVersionIds.contains(verId)
                    addManagerCard(
                        container = container,
                        title = "Minecraft $verId",
                        subtitle = "Tipe: $type · Rilis: $relYear · ±${estimateSizeMb(verId)} MB",
                        badge = if (isInstalled) "TERPASANG" else type.uppercase(Locale.US),
                        badgeActive = isInstalled,
                        actions = listOf(
                            (if (isInstalled) "Pilih" else "Unduh") to (!isInstalled to {
                                selectedVersionId = verId
                                selectedInstance = installedInstances.firstOrNull { it.versionId == verId }
                                prefs.edit().putString(KEY_SELECTED_VERSION, verId).apply()
                                updateCapsuleTexts()
                                if (isInstalled) {
                                    showToast("Minecraft $verId dipilih")
                                    renderVersionsManager(false)
                                } else {
                                    lastNotifiedCompletedVersion = null
                                    lastNotifiedFailedVersion = null
                                    viewModel.installMinecraftVersionWithProgress(verId)
                                    showToast("Mengunduh Minecraft $verId…")
                                }
                            })
                        )
                    )
                }
                if (matching.isEmpty()) {
                    addManagerEmpty(container, "Tidak ada versi ditemukan untuk '$mgrSearchQuery'.")
                }
                binding.dashContent.tvMgrCountBadge.text = "${installedArr.length()} terpasang · ${matching.size} katalog"
            } else {
                if (installedArr.length() == 0) {
                    addManagerEmpty(container, "Belum ada versi terpasang. Pilih tab Release atau Semua untuk mengunduh.")
                }
                binding.dashContent.tvMgrCountBadge.text = "${installedArr.length()} terpasang"
            }
        }
    }

    private fun renderRuntimesManager() {
        configureManagerChrome(
            title = "Java Runtime Manager",
            subtitle = "Kelola OpenJDK 8, 17, 21 & 25 (internal storage · ABI ${JavaCoreEngine.targetAbi()})",
            primaryText = "Pasang Semua Wajib",
            secondaryText = null,
            showSearch = false
        )
        lifecycleScope.launch {
            val runtimes = withContext(Dispatchers.IO) {
                runCatching {
                    JSONObject(RuntimeManager().listCatalog()).optJSONArray("runtimes") ?: JSONArray()
                }.getOrElse { JSONArray() }
            }
            val currentDefault = prefs.getString(KEY_RUNTIME_ID, "internal-21") ?: "internal-21"
            val container = binding.dashContent.mgrListContainer
            container.removeAllViews()
            var installedCount = 0
            for (i in 0 until runtimes.length()) {
                val obj = runtimes.optJSONObject(i) ?: continue
                val id = obj.optString("id")
                val major = obj.optInt("majorVersion")
                val installed = obj.optBoolean("installed", false)
                val runnable = obj.optBoolean("runnable", false)
                val statusLabel = obj.optString("statusLabel", if (installed) "Installed" else "Belum dipasang")
                val err = obj.optString("errorReason").takeIf { it != "null" && it.isNotBlank() }
                if (installed) installedCount++
                val isDef = id == currentDefault
                val actions = mutableListOf<Pair<String, Pair<Boolean, () -> Unit>>>()
                if (!installed) {
                    actions.add("Pasang" to (true to {
                        SetupDownloadService.startInstallSingle(this@MainActivity, "java$major", selectedVersionId)
                        showToast("Memasang Java $major…")
                    }))
                } else {
                    if (!isDef) {
                        actions.add("Default" to (true to {
                            prefs.edit().putString(KEY_RUNTIME_ID, id).apply()
                            viewModel.selectRuntime(id)
                            runCatching { JavaCoreEngine.updateConfig(JSONObject().put("defaultRuntimeId", id).toString()) }
                            showToast("Runtime default: $id")
                            renderRuntimesManager()
                        }))
                    }
                    actions.add("Test JVM" to (false to {
                        lifecycleScope.launch {
                            val res = withContext(Dispatchers.IO) {
                                runCatching { RuntimeManager().runLiveJvmTest(id, context = this@MainActivity) }.getOrDefault("Test JVM gagal")
                            }
                            showManagerNotice("Hasil Test JVM ($id): ${res.take(220)}")
                        }
                    }))
                    actions.add("Hapus" to (false to {
                        lifecycleScope.launch {
                            withContext(Dispatchers.IO) { runCatching { RuntimeManager().delete(id) } }
                            showToast("Runtime $id dihapus")
                            renderRuntimesManager()
                        }
                    }))
                }
                addManagerCard(
                    container = container,
                    title = "OpenJDK $major ($id)",
                    subtitle = "$statusLabel · ABI ${obj.optString("abi")}${err?.let { " · $it" } ?: ""}",
                    badge = if (isDef) "DEFAULT" else if (runnable) "SIAP" else if (installed) "CEK" else "KOSONG",
                    badgeActive = isDef || runnable,
                    actions = actions
                )
            }
            binding.dashContent.tvMgrCountBadge.text = "$installedCount/${runtimes.length()} terpasang"
        }
    }

    private fun renderRenderersManager() {
        configureManagerChrome(
            title = "Graphics & Renderer",
            subtitle = "Pilih backend grafis kompatibel untuk ABI ${JavaCoreEngine.targetAbi()}",
            primaryText = "Auto-Detect GPU",
            secondaryText = "Probe EGL/GPU",
            showSearch = false
        )
        lifecycleScope.launch {
            val arr = withContext(Dispatchers.IO) {
                runCatching {
                    JSONObject(JavaCoreEngine.listRendererCatalog()).optJSONArray("renderers") ?: JSONArray()
                }.getOrElse { JSONArray() }
            }
            val currentRenderer = prefs.getString(KEY_RENDERER_ID, "gl4es") ?: "gl4es"
            val container = binding.dashContent.mgrListContainer
            container.removeAllViews()
            for (i in 0 until arr.length()) {
                val obj = arr.optJSONObject(i) ?: continue
                val id = obj.optString("id")
                val name = obj.optString("name", id)
                val abiOk = obj.optBoolean("abiSupported", false)
                val installed = obj.optBoolean("installed", false)
                val active = id == currentRenderer
                addManagerCard(
                    container = container,
                    title = name,
                    subtitle = "ID: $id · ABI ${if (abiOk) "Didukung" else "Tidak cocok"} · Library: ${if (installed) "OK" else "Bawaan/Belum"}",
                    badge = if (active) "AKTIF" else if (abiOk) "KOMPATIBEL" else "TIDAK COCOK",
                    badgeActive = active,
                    actions = listOf(
                        (if (active) "Dipilih" else "Pilih") to ((!active && abiOk) to {
                            prefs.edit().putString(KEY_RENDERER_ID, id).apply()
                            runCatching { JavaCoreEngine.updateConfig(JSONObject().put("defaultRendererId", id).toString()) }
                            showToast("Renderer aktif: $name")
                            renderRenderersManager()
                        })
                    )
                )
            }
            binding.dashContent.tvMgrCountBadge.text = "Aktif: $currentRenderer"
        }
    }

    private fun renderLogsManager() {
        configureManagerChrome(
            title = "Logs & Crash Reports",
            subtitle = "Buffer engine & file log sesi di Android/data/…/files/logs/",
            primaryText = "Salin Log",
            secondaryText = "Bersihkan",
            showSearch = true,
            searchHint = "Filter baris log…"
        )
        val chipsRow = binding.dashContent.mgrFilterChipsRow
        chipsRow.removeAllViews()
        listOf("all" to "Semua", "error" to "Error", "download" to "Download", "jvm" to "JVM").forEach { (key, label) ->
            addManagerChip(chipsRow, label, mgrLogFilter == key) {
                mgrLogFilter = key
                renderLogsManager()
            }
        }
        lifecycleScope.launch {
            val loaded = withContext(Dispatchers.IO) {
                val arr = runCatching {
                    JSONObject(JavaCoreEngine.getRecentLogs(200)).optJSONArray("logs") ?: JSONArray()
                }.getOrElse { JSONArray() }
                val files = File((application as NexoraApplication).storageManager.logsDir.absolutePath)
                    .listFiles()?.sortedByDescending { it.lastModified() }?.take(8).orEmpty()
                Pair(arr, files)
            }
            val arr = loaded.first
            val files = loaded.second
            val q = mgrSearchQuery.lowercase(Locale.US)
            val container = binding.dashContent.mgrListContainer
            container.removeAllViews()
            val lines = mutableListOf<String>()
            for (i in arr.length() - 1 downTo 0) {
                val line = arr.optString(i)
                val lower = line.lowercase(Locale.US)
                val matchCat = when (mgrLogFilter) {
                    "error" -> lower.contains("err") || lower.contains("fail") || lower.contains("gagal") || lower.contains("crash")
                    "download" -> lower.contains("download") || lower.contains("unduh") || lower.contains("manifest")
                    "jvm" -> lower.contains("jvm") || lower.contains("runtime") || lower.contains("java")
                    else -> true
                }
                if (matchCat && (q.isBlank() || lower.contains(q))) {
                    lines.add(line)
                }
            }
            if (files.isNotEmpty()) {
                addManagerSectionHeader(container, "File Log Tersimpan (${files.size})")
                files.forEach { f ->
                    addManagerCard(
                        container = container,
                        title = f.name,
                        subtitle = if (f.isDirectory) "Direktori" else formatBytesCompact(f.length()),
                        badge = if (f.isDirectory) "DIR" else "LOG",
                        badgeActive = false,
                        actions = emptyList()
                    )
                }
            }
            addManagerSectionHeader(container, "Aktivitas Terbaru (${lines.size} baris)")
            if (lines.isEmpty()) {
                addManagerEmpty(container, "Tidak ada log cocok dengan filter saat ini.")
            } else {
                val dp = resources.displayMetrics.density
                container.addView(TextView(this@MainActivity).apply {
                    text = lines.joinToString("\n")
                    setTextColor(Color.parseColor("#E8E8F0"))
                    textSize = 10.5f
                    typeface = Typeface.MONOSPACE
                    setTextIsSelectable(true)
                    setBackgroundResource(R.drawable.bg_xora_row_card)
                    setPadding((10f * dp).toInt(), (10f * dp).toInt(), (10f * dp).toInt(), (10f * dp).toInt())
                })
            }
            binding.dashContent.tvMgrCountBadge.text = "${lines.size} baris"
        }
    }

    private fun addManagerSectionHeader(container: LinearLayout, title: String) {
        val dp = resources.displayMetrics.density
        container.addView(TextView(this).apply {
            text = title
            setTextColor(Color.parseColor("#FFD27A"))
            textSize = 11.5f
            setTypeface(null, Typeface.BOLD)
            setPadding((4f * dp).toInt(), (6f * dp).toInt(), (4f * dp).toInt(), (6f * dp).toInt())
        })
    }

    private fun addManagerEmpty(container: LinearLayout, message: String) {
        val dp = resources.displayMetrics.density
        container.addView(TextView(this).apply {
            text = message
            setTextColor(Color.parseColor("#D4D4DC"))
            textSize = 12f
            setBackgroundResource(R.drawable.bg_xora_row_card)
            setPadding((14f * dp).toInt(), (14f * dp).toInt(), (14f * dp).toInt(), (14f * dp).toInt())
        })
    }

    private fun addManagerChip(container: LinearLayout, label: String, active: Boolean, onClick: () -> Unit) {
        val dp = resources.displayMetrics.density
        container.addView(Button(this).apply {
            text = label
            isAllCaps = false
            textSize = 10.5f
            setTextColor(Color.WHITE)
            minimumHeight = 0
            minimumWidth = 0
            setBackgroundResource(if (active) R.drawable.bg_xora_btn_active else R.drawable.bg_xora_btn_glass)
            setPadding((10f * dp).toInt(), (4f * dp).toInt(), (10f * dp).toInt(), (4f * dp).toInt())
            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.WRAP_CONTENT,
                (28f * dp).toInt()
            ).apply { marginEnd = (6f * dp).toInt() }
            setOnClickListener { onClick() }
        })
    }

    private fun addManagerCard(
        container: LinearLayout,
        title: String,
        subtitle: String,
        badge: String,
        badgeActive: Boolean,
        actions: List<Pair<String, Pair<Boolean, () -> Unit>>>
    ) {
        val dp = resources.displayMetrics.density
        val card = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setBackgroundResource(R.drawable.bg_xora_row_card)
            setPadding((12f * dp).toInt(), (10f * dp).toInt(), (12f * dp).toInt(), (10f * dp).toInt())
            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
            ).apply { bottomMargin = (8f * dp).toInt() }
        }
        val top = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
        }
        val textCol = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            layoutParams = LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f)
        }
        textCol.addView(TextView(this).apply {
            text = title
            setTextColor(Color.WHITE)
            textSize = 12.5f
            setTypeface(null, Typeface.BOLD)
            maxLines = 1
        })
        textCol.addView(TextView(this).apply {
            text = subtitle
            setTextColor(Color.parseColor("#D4D4DC"))
            textSize = 10.5f
            maxLines = 2
        })
        top.addView(textCol)
        top.addView(TextView(this).apply {
            text = badge
            setTextColor(if (badgeActive) Color.parseColor("#FFD27A") else Color.parseColor("#E4E4EA"))
            textSize = 9.5f
            setTypeface(null, Typeface.BOLD)
            setBackgroundResource(if (badgeActive) R.drawable.bg_xora_part_ok else R.drawable.bg_xora_btn_glass)
            setPadding((8f * dp).toInt(), (3f * dp).toInt(), (8f * dp).toInt(), (3f * dp).toInt())
            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.WRAP_CONTENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
            ).apply { marginStart = (8f * dp).toInt() }
        })
        card.addView(top)

        if (actions.isNotEmpty()) {
            val btnRow = LinearLayout(this).apply {
                orientation = LinearLayout.HORIZONTAL
                gravity = Gravity.END
                layoutParams = LinearLayout.LayoutParams(
                    LinearLayout.LayoutParams.MATCH_PARENT,
                    LinearLayout.LayoutParams.WRAP_CONTENT
                ).apply { topMargin = (8f * dp).toInt() }
            }
            actions.forEach { (btnLabel, pair) ->
                val isPrimary = pair.first
                val handler = pair.second
                btnRow.addView(Button(this).apply {
                    text = btnLabel
                    isAllCaps = false
                    textSize = 10.5f
                    setTextColor(Color.WHITE)
                    minimumHeight = 0
                    minimumWidth = 0
                    setBackgroundResource(if (isPrimary) R.drawable.bg_xora_btn_active else R.drawable.bg_xora_btn_glass)
                    setPadding((10f * dp).toInt(), (4f * dp).toInt(), (10f * dp).toInt(), (4f * dp).toInt())
                    layoutParams = LinearLayout.LayoutParams(
                        LinearLayout.LayoutParams.WRAP_CONTENT,
                        (30f * dp).toInt()
                    ).apply { marginStart = (6f * dp).toInt() }
                    setOnClickListener { handler() }
                })
            }
            card.addView(btnRow)
        }
        container.addView(card)
    }

    companion object {
        private const val PREFS_NAME = "xora_launcher_ui_prefs"
        private const val KEY_CHIP_USERNAME = "xora_chip_username"
        private const val KEY_SHOW_WELCOME = "show_welcome_on_startup"
        private const val KEY_TOUCH_OVERLAY = "touch_overlay_default"
        private const val KEY_SELECTED_VERSION = "selected_version_id"
        private const val KEY_RUNTIME_ID = "default_runtime_id"
        private const val KEY_RENDERER_ID = "default_renderer_id"
        private const val KEY_RAM_MB = "default_ram_mb"
        private const val KEY_RES_W = "resolution_width"
        private const val KEY_RES_H = "resolution_height"
        private const val KEY_SESSION_COUNT = "play_session_count"
        private const val KEY_SESSION_MINUTES = "play_session_minutes"
        private const val KEY_LAST_VERSION = "last_played_version"
        private const val KEY_SESSIONS_JSON = "play_sessions_json_v1"
        private const val KEY_FULLSCREEN = "fullscreen_on_launch"
        private const val KEY_JVM_ARGS = "extra_jvm_args"
        private const val KEY_LANGUAGE = "ui_language"
    }
}
