package com.nexora.launcher

import android.animation.Animator
import android.animation.AnimatorListenerAdapter
import android.animation.ValueAnimator
import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.content.pm.ActivityInfo
import android.content.res.Configuration
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Color
import android.graphics.Outline
import android.graphics.RenderEffect
import android.graphics.Shader
import android.graphics.Typeface
import android.os.Build
import android.os.Bundle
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
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.ProgressBar
import android.widget.SeekBar
import android.widget.TextView
import androidx.activity.result.contract.ActivityResultContracts
import androidx.activity.viewModels
import androidx.appcompat.app.AlertDialog
import androidx.appcompat.app.AppCompatActivity
import androidx.core.content.ContextCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import androidx.lifecycle.lifecycleScope
import com.nexora.launcher.bridge.NativeBridge
import com.nexora.launcher.databinding.ActivityMainBinding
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
import kotlinx.coroutines.Dispatchers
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
    private var currentLanguage: String = "id"
    private var currentResolutionW: Int = 1280
    private var currentResolutionH: Int = 720
    private var currentRamMb: Int = 2048
    private var bannerCornerRadiusPx: Float = 0f
    private var rendererIds: List<String> = listOf("gl4es", "mobileglues", "kopper_zink", "krypton", "virglrenderer", "freedreno", "panfrost")
    private val runtimeIds = listOf("internal-8", "internal-17", "internal-21", "internal-25")
    private var suppressSpinnerCallbacks = true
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

        val app = application as NexoraApplication
        viewModel.bootstrap(app.engineInitResponse)
        queueManager = app.queueManager
        realSetupManager = queueManager.setupManager

        setupBannerClippingAndBlur()
        loadLocalPreferences()
        setupSpinners()
        bindControls(app)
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
            AccSubView.MENU -> binding.accDrawer.accViewMenu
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
        binding.dashContent.cbTouchOverlay.isChecked = prefs.getBoolean(KEY_TOUCH_OVERLAY, true)
        binding.dashContent.cbFullscreenLaunch.isChecked = prefs.getBoolean(KEY_FULLSCREEN, true)
        binding.dashContent.etJvmArgs.setText(prefs.getString(KEY_JVM_ARGS, "") ?: "")
        currentLanguage = prefs.getString(KEY_LANGUAGE, "id") ?: "id"
        binding.dashContent.btnToggleLanguage.text = if (currentLanguage == "en") "English" else "Indonesia"
        binding.dashContent.tvStatAbi.text = abi
        binding.dashContent.tvAboutMeta.text =
            "Xora UI v2 · Engine ${JavaCoreEngine.ENGINE_VERSION} · $abi · com.nexora.launcher"
        binding.welcomeOverlay.tvWelcomeAbiFooter.text = "${abi.uppercase(Locale.US)} · Xora v1.0"

        val maxRamMb = if (abi == "armeabi-v7a") 1536 else 8192
        val maxSteps = ((maxRamMb - 256) / 128).coerceAtLeast(1)
        binding.dashContent.seekRamMb.max = maxSteps
        val progress = ((currentRamMb.coerceIn(256, maxRamMb) - 256) / 128).coerceIn(0, maxSteps)
        binding.dashContent.seekRamMb.progress = progress
        binding.dashContent.tvRamValue.text = "$currentRamMb MB / $maxRamMb MB ($abi)"
        updateResolutionStyles()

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

    private fun computeDirSize(dir: File): Long {
        if (!dir.exists()) return 0L
        var total = 0L
        runCatching {
            dir.walkTopDown().maxDepth(5).filter { it.isFile }.forEach { total += it.length() }
        }
        return total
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
                runCatching {
                    JavaCoreEngine.updateConfig(JSONObject().put("defaultRuntimeId", selectedId).toString())
                }
                showToast("Java Runtime diubah ke $selectedId")
            }

            override fun onNothingSelected(parent: AdapterView<*>?) = Unit
        }

        binding.dashContent.spinnerRenderer.onItemSelectedListener = object : AdapterView.OnItemSelectedListener {
            override fun onItemSelected(parent: AdapterView<*>?, view: View?, position: Int, id: Long) {
                (view as? TextView)?.setTextColor(Color.WHITE)
                if (suppressSpinnerCallbacks) return
                val selectedId = rendererIds.getOrElse(position) { "gl4es" }
                prefs.edit().putString(KEY_RENDERER_ID, selectedId).apply()
                runCatching {
                    JavaCoreEngine.updateConfig(JSONObject().put("defaultRendererId", selectedId).toString())
                }
                showToast("Renderer diubah ke $selectedId")
            }

            override fun onNothingSelected(parent: AdapterView<*>?) = Unit
        }

        binding.dashContent.seekRamMb.setOnSeekBarChangeListener(object : SeekBar.OnSeekBarChangeListener {
            override fun onProgressChanged(seekBar: SeekBar?, progress: Int, fromUser: Boolean) {
                val abi = JavaCoreEngine.targetAbi()
                val maxRamMb = if (abi == "armeabi-v7a") 1536 else 8192
                currentRamMb = (256 + progress * 128).coerceIn(256, maxRamMb)
                binding.dashContent.tvRamValue.text = "$currentRamMb MB / $maxRamMb MB ($abi)"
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
        binding.accDrawer.btnAccManageOfficial.setOnClickListener {
            selectDashTab(DashTab.ACCOUNTS)
            refreshAccountsUI()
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
        binding.btnVerOpenFullManager.setOnClickListener {
            openManager(ManagerMode.VERSIONS, DashTab.CONTENT)
        }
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

        // Game Options Tab (HTML .gopt rail + cards)
        binding.dashContent.goptRailRenderer.setOnClickListener { selectGameOptSection("renderer") }
        binding.dashContent.goptRailGame.setOnClickListener { selectGameOptSection("game") }
        binding.dashContent.goptRailJava.setOnClickListener { selectGameOptSection("java") }
        binding.dashContent.goptRailControls.setOnClickListener { selectDashTab(DashTab.DISPLAY) }
        binding.dashContent.goptRailAll.setOnClickListener { selectGameOptSection("all") }
        binding.dashContent.btnGoptNoteClose.setOnClickListener {
            binding.dashContent.goptNoteBanner.visibility = View.GONE
        }
        binding.dashContent.btnRes720.setOnClickListener { setResolution(1280, 720) }
        binding.dashContent.btnRes900.setOnClickListener { setResolution(1600, 900) }
        binding.dashContent.btnRes1080.setOnClickListener { setResolution(1920, 1080) }
        binding.dashContent.btnRes2400.setOnClickListener { setResolution(2400, 1080) }
        binding.dashContent.btnOptTestJvm.setOnClickListener {
            viewModel.testSelectedRuntimeJvm()
            openWorkbench("Live JVM Boot Test")
        }
        binding.dashContent.btnOpenRuntimesDetail.setOnClickListener {
            openManager(ManagerMode.RUNTIMES, DashTab.GAME_OPTIONS)
        }
        binding.dashContent.btnOpenRenderersDetail.setOnClickListener {
            openManager(ManagerMode.RENDERERS, DashTab.GAME_OPTIONS)
        }
        selectGameOptSection("renderer")

        // Accounts Tab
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

        // Content Tab — real interactive managers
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

        // Interactive Manager Controls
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
        }
        binding.dashContent.cbTouchOverlay.setOnCheckedChangeListener { _, isChecked ->
            prefs.edit().putBoolean(KEY_TOUCH_OVERLAY, isChecked).apply()
            showToast(if (isChecked) "Overlay sentuh aktif saat bermain" else "Overlay sentuh disembunyikan default")
        }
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
            currentLanguage = if (currentLanguage == "id") "en" else "id"
            prefs.edit().putString(KEY_LANGUAGE, currentLanguage).apply()
            binding.dashContent.btnToggleLanguage.text = if (currentLanguage == "en") "English" else "Indonesia"
            runCatching {
                JavaCoreEngine.updateConfig(JSONObject().put("language", currentLanguage).toString())
            }
            showToast(if (currentLanguage == "en") "Language set to English" else "Bahasa diatur ke Indonesia")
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
            viewModel.testSelectedRuntimeJvm()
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

    private fun refreshDrawerTasks() {
        val dp = resources.displayMetrics.density
        val container = binding.accDrawer.accTasksContainer
        container.removeAllViews()
        val dl = lastDownloadState
        val hasLiveDlRow = dl.versionId.isNotBlank() && (dl.active || dl.completed || dl.failed)
        val queue = runCatching {
            JSONObject(JavaCoreEngine.getDownloadQueue()).optJSONArray("queue") ?: JSONArray()
        }.getOrElse { JSONArray() }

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
        val showAll = section == "all"
        binding.dashContent.goptSecRenderer.visibility = if (showAll || section == "renderer") View.VISIBLE else View.GONE
        binding.dashContent.goptSecGame.visibility = if (showAll || section == "game") View.VISIBLE else View.GONE
        binding.dashContent.goptSecJava.visibility = if (showAll || section == "java") View.VISIBLE else View.GONE

        val rails = listOf(
            binding.dashContent.goptRailRenderer to "renderer",
            binding.dashContent.goptRailGame to "game",
            binding.dashContent.goptRailJava to "java",
            binding.dashContent.goptRailAll to "all"
        )
        rails.forEach { (view, key) ->
            view.setBackgroundResource(if (key == section) R.drawable.bg_xora_rail_btn_active else android.R.color.transparent)
        }
        binding.dashContent.goptRailControls.setBackgroundResource(android.R.color.transparent)

        val (title, sub) = when (section) {
            "game" -> "Game & Memori" to "Alokasi RAM JVM dan argumen tambahan."
            "java" -> "Java Runtime" to "Pilih slot OpenJDK terisolasi untuk Minecraft."
            "all" -> "Semua Pengaturan" to "Ringkasan lengkap perender, RAM, dan Java Runtime."
            else -> "Perender & Tampilan" to "Backend grafis, resolusi landscape, dan layar penuh."
        }
        binding.dashContent.tvGoptSectionTitle.text = title
        binding.dashContent.tvGoptSectionSub.text = sub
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
        binding.dashContent.tvResolutionLabel.text = "Resolusi Landscape (${currentResolutionW}×${currentResolutionH})"
        val map = listOf(
            Triple(binding.dashContent.btnRes720, 1280, 720),
            Triple(binding.dashContent.btnRes900, 1600, 900),
            Triple(binding.dashContent.btnRes1080, 1920, 1080),
            Triple(binding.dashContent.btnRes2400, 2400, 1080)
        )
        map.forEach { (btn, w, h) ->
            val active = currentResolutionW == w && currentResolutionH == h
            btn.setBackgroundResource(if (active) R.drawable.bg_mc_menu_btn_active else R.drawable.bg_mc_menu_btn)
        }
    }

    private fun setStageState(next: StageState) {
        if (stageState == next) return
        stageState = next

        binding.panelMenuScroll.visibility = if (next == StageState.VER) View.GONE else View.VISIBLE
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

        // Show/hide home tags & account chip
        val showTags = isHome || isAcc
        val showChip = isHome || isAcc
        val quickDur = if (animate && !isReducedMotion()) 240L else 0L
        binding.tagXoraVersion.animate().alpha(if (showTags) 1f else 0f).setDuration(quickDur).start()
        binding.tagMcVersion.animate().alpha(if (showTags) 1f else 0f).setDuration(quickDur).start()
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
        binding.tvCapsuleVersionSub.text = when {
            hasVersion -> "Ukuran ± ${estimateSizeMb(selectedVersionId)} MB"
            else -> "Pilih & unduh versi Minecraft"
        }
        binding.tagMcVersion.text = if (hasVersion) "Minecraft $selectedVersionId" else "Belum ada versi"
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
            binding.verInstancesList.addView(
                createPickerRow(inst.name, inst.versionId, active, dp) {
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
            val badge = if (installed) "Terpasang" else rel.releaseTime.take(4)
            binding.verReleasesList.addView(
                createPickerRow("Java ${rel.id}", badge, active, dp) {
                    selectedVersionId = rel.id
                    selectedInstance = installedInstances.firstOrNull { it.versionId == rel.id }
                    prefs.edit().putString(KEY_SELECTED_VERSION, selectedVersionId).apply()
                    updateCapsuleTexts()
                    showToast(
                        if (selectedInstance != null) "Instance ${selectedInstance!!.name} dipilih"
                        else "Java ${rel.id} dipilih · Ketuk Play untuk unduh"
                    )
                    setStageState(StageState.SET)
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
        if (!NativeBridge.isJavaEngineReady()) {
            openWorkbench("Native Loading Error")
            binding.dashContent.tvStatus.text = "Native Loading Error"
            binding.dashContent.tvOutput.text =
                "Java Engine native bridge unavailable: ${NativeBridge.loadError ?: "libnexora_renderer.so missing"}"
            showToast("Native bridge belum tersedia di build ini")
            return
        }
        val app = application as NexoraApplication
        val instanceMgr = JavaInstanceManager(File(app.storageManager.internalDataDir, "instances"))
        lifecycleScope.launch {
            val instanceId = withContext(Dispatchers.IO) {
                selectedInstance?.id ?: instanceMgr.listInstances().firstOrNull()?.id.orEmpty()
            }
            if (instanceId.isBlank()) {
                openWorkbench("Missing Minecraft Instance")
                binding.dashContent.tvStatus.text = "Missing Minecraft Instance"
                binding.dashContent.tvOutput.text =
                    "Install an official Minecraft version and create an instance before pressing PLAY."
                return@launch
            }
            val intent = GameActivity.createIntent(
                context = this@MainActivity,
                instanceId = instanceId,
                runtimeId = viewModel.state.value.selectedRuntimeId,
                rendererId = prefs.getString(KEY_RENDERER_ID, "gl4es")
            )
            startActivity(intent)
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

    private fun openManager(mode: ManagerMode, backTab: DashTab) {
        previousTabBeforeManager = backTab
        activeManagerMode = mode
        activeTab = DashTab.MANAGER
        mgrSearchQuery = ""
        binding.dashContent.etMgrSearch.setText("")
        binding.dashContent.tvMgrNotice.visibility = View.GONE
        updateMenuTabStyles()
        showWorkspaceTab(DashTab.MANAGER)
        if (stageState != StageState.DASH) {
            setStageState(StageState.DASH)
        }
        refreshActiveManager(forceRefresh = false)
    }

    private fun showManagerNotice(msg: String?) {
        if (msg.isNullOrBlank()) {
            binding.dashContent.tvMgrNotice.visibility = View.GONE
        } else {
            binding.dashContent.tvMgrNotice.text = msg
            binding.dashContent.tvMgrNotice.visibility = View.VISIBLE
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
                    renderDownloadsManager()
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
            val container = binding.dashContent.mgrListContainer
            container.removeAllViews()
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
            val container = binding.dashContent.mgrListContainer
            container.removeAllViews()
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
            val container = binding.dashContent.mgrListContainer
            container.removeAllViews()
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
            val container = binding.dashContent.mgrListContainer
            container.removeAllViews()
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
                                runCatching { RuntimeManager().runLiveJvmTest(id) }.getOrDefault("Test JVM gagal")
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
