package com.nexora.launcher

import android.animation.Animator
import android.animation.AnimatorListenerAdapter
import android.animation.ValueAnimator
import android.content.Context
import android.graphics.BitmapFactory
import android.graphics.Color
import android.graphics.Outline
import android.graphics.RenderEffect
import android.graphics.Shader
import android.graphics.Typeface
import android.os.Build
import android.os.Bundle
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
import androidx.appcompat.app.AppCompatActivity
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import androidx.lifecycle.lifecycleScope
import com.nexora.launcher.bridge.NativeBridge
import com.nexora.launcher.databinding.ActivityMainBinding
import com.nexora.launcher.javaengine.JavaCoreEngine
import com.nexora.launcher.javaengine.JavaInstance
import com.nexora.launcher.javaengine.JavaInstanceManager
import com.nexora.launcher.javaengine.RealSetupManager
import com.nexora.launcher.javaengine.RealSetupSnapshot
import com.nexora.launcher.javaengine.RealSetupStatus
import com.nexora.launcher.javaengine.SetupComponentState
import com.nexora.launcher.ui.LauncherSection
import com.nexora.launcher.ui.LauncherViewModel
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
    private enum class DashTab { DASHBOARD, GAME_OPTIONS, ACCOUNTS, CONTENT, DISPLAY, WORKBENCH }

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
    private var selectedVersionId: String = "1.21.4"
    private var installedInstances: List<JavaInstance> = emptyList()
    private var selectedInstance: JavaInstance? = null
    private var mojangReleases: List<MojangReleaseItem> = emptyList()
    private var currentResolutionW: Int = 1280
    private var currentResolutionH: Int = 720
    private var currentRamMb: Int = 2048
    private var bannerCornerRadiusPx: Float = 0f
    private var rendererIds: List<String> = listOf("gl4es", "mobileglues", "kopper_zink", "krypton", "virglrenderer", "freedreno", "panfrost")
    private val runtimeIds = listOf("internal-8", "internal-17", "internal-21", "internal-25")
    private var suppressSpinnerCallbacks = true
    private var toastHideRunnable: Runnable? = null
    private lateinit var realSetupManager: RealSetupManager
    private var latestSetupSnapshot: RealSetupSnapshot? = null
    private var setupReady = false
    private var pendingExternalProvider: String = "Microsoft"

    private val openDocumentLauncher = registerForActivityResult(
        ActivityResultContracts.OpenDocument()
    ) { uri ->
        if (uri != null) {
            val app = application as NexoraApplication
            viewModel.importFile(uri, app.storageManager)
            openWorkbench("File Import (SAF)")
        }
    }

    private val pickSkinLauncher = registerForActivityResult(
        ActivityResultContracts.OpenDocument()
    ) { uri ->
        if (uri != null) {
            lifecycleScope.launch {
                val bmp = withContext(Dispatchers.IO) {
                    runCatching {
                        contentResolver.openInputStream(uri)?.use { stream ->
                            BitmapFactory.decodeStream(stream)
                        }
                    }.getOrNull()
                }
                if (bmp != null) {
                    binding.accDrawer.xoraSkinPreview.setSkinBitmap(bmp)
                    showToast("Skin berhasil dimuat")
                } else {
                    showToast("File skin tidak bisa dibaca, pilih PNG lain")
                }
            }
        }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableImmersiveFullscreen()

        binding = ActivityMainBinding.inflate(layoutInflater)
        setContentView(binding.root)

        val app = application as NexoraApplication
        viewModel.bootstrap(app.engineInitResponse)
        realSetupManager = RealSetupManager(this, app.storageManager.baseDir)

        setupBannerClippingAndBlur()
        loadLocalPreferences()
        setupSpinners()
        bindControls(app)
        observeState()

        binding.mcStage.post {
            applyStageLayout(StageState.HOME, animate = false)
            updateCapsuleTexts()
            updateMenuTabStyles()
            updateDashboardMetrics()
            runLoadingSequence(app)
        }
    }

    override fun onDestroy() {
        activeAnimator?.cancel()
        toastHideRunnable?.let { binding.tvToast.removeCallbacks(it) }
        super.onDestroy()
    }

    override fun onWindowFocusChanged(hasFocus: Boolean) {
        super.onWindowFocusChanged(hasFocus)
        if (hasFocus) {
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

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            binding.xoraBlurBg.setRenderEffect(
                RenderEffect.createBlurEffect(28f, 28f, Shader.TileMode.CLAMP)
            )
        }
    }

    private fun formatBytesCompact(bytes: Long): String {
        if (bytes <= 0L) return "0 B"
        return when {
            bytes < 1024L -> "$bytes B"
            bytes < 1024L * 1024L -> String.format(Locale.US, "%.1f KB", bytes / 1024.0)
            bytes < 1024L * 1024L * 1024L -> String.format(Locale.US, "%.1f MB", bytes / (1024.0 * 1024.0))
            else -> String.format(Locale.US, "%.2f GB", bytes / (1024.0 * 1024.0 * 1024.0))
        }
    }

    private fun refreshRealSetup(forceRefresh: Boolean) {
        binding.setupOverlay.btnSetupRecheck.isEnabled = false
        binding.setupOverlay.tvSetupHeaderSummary.text = "Memeriksa file dan metadata resmi…"
        lifecycleScope.launch {
            val snap = runCatching {
                withContext(Dispatchers.IO) {
                    realSetupManager.inspect(selectedVersionId, forceRefresh)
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
        setupReady = snapshot.allRequiredInstalled
        val compat = snapshot.compatibility
        val dp = resources.displayMetrics.density

        binding.setupOverlay.tvSetupHeaderSummary.text =
            "${snapshot.installedRequiredCount}/${snapshot.totalRequiredCount} wajib terpasang · Java ${compat.requiredJavaMajor} · MC ${compat.mcVersion}"

        val onlineText = if (compat.internetConnected) "Terhubung" else "Offline"
        binding.setupOverlay.tvSetupCompatInfo.text =
            "ABI: ${compat.selectedAbi} · Android ${compat.androidVersion} (API ${compat.sdkInt})\n" +
            "CPU: ${compat.cpuArch} · Bebas: ${formatBytesCompact(compat.freeStorageBytes)}\n" +
            "Koneksi: $onlineText"

        if (!compat.catalogError.isNullOrBlank()) {
            binding.setupOverlay.tvSetupErrorBanner.visibility = View.VISIBLE
            binding.setupOverlay.tvSetupErrorBanner.text = compat.catalogError
        } else if (!compat.enoughStorage) {
            binding.setupOverlay.tvSetupErrorBanner.visibility = View.VISIBLE
            binding.setupOverlay.tvSetupErrorBanner.text = "Ruang penyimpanan hampir penuh untuk komponen wajib."
        } else {
            binding.setupOverlay.tvSetupErrorBanner.visibility = View.GONE
        }

        binding.setupOverlay.pbSetupTotal.progress = snapshot.overallProgressPct
        binding.setupOverlay.tvSetupTotalLabel.text = when {
            snapshot.allRequiredInstalled -> "Semua komponen wajib siap"
            snapshot.isInstallingAny -> "Memasang ${snapshot.overallProgressPct}% (${formatBytesCompact(snapshot.totalBytesDownloaded)} / ${formatBytesCompact(snapshot.totalBytesExpected)})"
            else -> "${snapshot.installedRequiredCount}/${snapshot.totalRequiredCount} wajib · ${formatBytesCompact(snapshot.totalBytesExpected)}"
        }

        binding.setupOverlay.btnSetupInstallRequired.text = if (snapshot.isInstallingAny) "Batalkan" else "Instal semua"
        binding.setupOverlay.btnSetupInstallRequired.isEnabled = snapshot.isInstallingAny || (!snapshot.allRequiredInstalled && compat.internetConnected)

        binding.setupOverlay.btnSetupInstallAll.isEnabled = snapshot.allRequiredInstalled && !snapshot.isInstallingAny
        binding.setupOverlay.btnSetupInstallAll.alpha = if (snapshot.allRequiredInstalled && !snapshot.isInstallingAny) 1f else 0.45f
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
        val isActive = comp.status in setOf(
            RealSetupStatus.DOWNLOADING,
            RealSetupStatus.VERIFYING,
            RealSetupStatus.EXTRACTING,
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

        val reqTag = if (comp.required) " · WAJIB" else ""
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
        if (!isOk) {
            val actionBtn = Button(this).apply {
                text = when {
                    isActive -> "Batal"
                    isFailed -> "Coba lagi"
                    comp.status == RealSetupStatus.UPDATE_AVAILABLE -> "Perbarui"
                    else -> "Instal"
                }
                textSize = 9.5f
                isAllCaps = false
                setTextColor(Color.WHITE)
                setBackgroundResource(if (isActive || isFailed) R.drawable.bg_xora_part else R.drawable.bg_mc_play_btn)
                isEnabled = isActive || comp.compatible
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

        val sizeLabel = if (comp.totalBytes > 0L) formatBytesCompact(comp.totalBytes) else "Ukuran saat unduh"
        val progressDetail = when {
            isActive && comp.status == RealSetupStatus.DOWNLOADING -> {
                val spd = if (comp.speedBytesPerSec > 0L) " · ${formatBytesCompact(comp.speedBytesPerSec)}/d" else ""
                val eta = comp.etaSeconds?.let { " · ±${it}d" } ?: ""
                "${comp.status.label} ${comp.progressPct}% (${formatBytesCompact(comp.downloadedBytes)}/$sizeLabel)$spd$eta"
            }
            isActive -> "${comp.status.label}…"
            isOk -> "Terpasang · $sizeLabel${if (comp.checksumVerified) " · Verifikasi OK" else ""}"
            else -> "${comp.status.label} · $sizeLabel"
        }

        val statusTv = TextView(this).apply {
            text = progressDetail
            setTextColor(
                when {
                    isOk -> Color.parseColor("#FFD27A")
                    isFailed -> Color.parseColor("#FF9E9E")
                    isActive -> Color.parseColor("#FFB000")
                    else -> Color.parseColor("#CCFFFFFF")
                }
            )
            textSize = 9.5f
            maxLines = 2
            setPadding(0, (3f * dp).toInt(), 0, 0)
        }
        body.addView(statusTv)

        if (!comp.error.isNullOrBlank()) {
            val errTv = TextView(this).apply {
                text = comp.error
                setTextColor(Color.parseColor("#FFB4B4"))
                textSize = 9f
                maxLines = 2
            }
            body.addView(errTv)
        } else if (isOk && !comp.runtimeTestNote.isNullOrBlank()) {
            val noteTv = TextView(this).apply {
                text = comp.runtimeTestNote
                setTextColor(Color.parseColor("#99FFFFFF"))
                textSize = 8.5f
                maxLines = 1
            }
            body.addView(noteTv)
        }

        val bar = ProgressBar(this, null, android.R.attr.progressBarStyleHorizontal).apply {
            max = 100
            progress = comp.progressPct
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

    private fun startInstallSingleComponent(componentId: String) {
        lifecycleScope.launch(Dispatchers.IO) {
            runCatching {
                realSetupManager.installComponent(componentId, selectedVersionId) { snap ->
                    runOnUiThread { renderSetupSnapshot(snap) }
                }
            }.onFailure { err ->
                runOnUiThread {
                    showToast(err.message ?: "Gagal memasang komponen.")
                }
            }
        }
    }

    private fun startRetrySingleComponent(componentId: String) {
        lifecycleScope.launch(Dispatchers.IO) {
            runCatching {
                realSetupManager.retryComponent(componentId, selectedVersionId) { snap ->
                    runOnUiThread { renderSetupSnapshot(snap) }
                }
            }.onFailure { err ->
                runOnUiThread {
                    showToast(err.message ?: "Gagal memperbaiki komponen.")
                }
            }
        }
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
        val snap = latestSetupSnapshot
        if (snap != null && snap.isInstallingAny) {
            realSetupManager.cancelAll()
            return
        }
        lifecycleScope.launch(Dispatchers.IO) {
            realSetupManager.installAllRequired(selectedVersionId) { updated ->
                runOnUiThread { renderSetupSnapshot(updated) }
            }
        }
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
            .setDuration(360)
            .withEndAction {
                binding.setupOverlay.root.visibility = View.GONE
                binding.setupOverlay.root.scaleX = 1f
                binding.setupOverlay.root.scaleY = 1f
                binding.setupOverlay.root.alpha = 1f
            }
            .start()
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
        selectedVersionId = prefs.getString(KEY_SELECTED_VERSION, "1.21.4") ?: "1.21.4"

        val savedRuntime = prefs.getString(KEY_RUNTIME_ID, defaultRuntime) ?: defaultRuntime
        viewModel.selectRuntime(savedRuntime)

        val showWelcome = prefs.getBoolean(KEY_SHOW_WELCOME, true)
        binding.welcomeOverlay.cbSkipWelcome.isChecked = !showWelcome
        binding.dashContent.cbShowWelcome.isChecked = showWelcome
        binding.dashContent.cbTouchOverlay.isChecked = prefs.getBoolean(KEY_TOUCH_OVERLAY, true)
        binding.dashContent.tvStatAbi.text = abi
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
                val instMgr = JavaInstanceManager(File(app.storageManager.baseDir, "instances"))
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
            selectedInstance = instances.firstOrNull { it.versionId == selectedVersionId } ?: instances.firstOrNull()
            if (selectedInstance != null) {
                selectedVersionId = selectedInstance!!.versionId
            }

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
                    realSetupManager.inspect(selectedVersionId, forceRefresh = false)
                }
            }.getOrNull()

            if (setupSnapshot == null || !setupSnapshot.allRequiredInstalled) {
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

        // Menu Tabs
        binding.tabBtnDashboard.setOnClickListener { selectDashTab(DashTab.DASHBOARD) }
        binding.tabBtnGameOptions.setOnClickListener { selectDashTab(DashTab.GAME_OPTIONS) }
        binding.tabBtnAccounts.setOnClickListener {
            selectDashTab(DashTab.ACCOUNTS)
            refreshAccountsUI()
        }
        binding.tabBtnContent.setOnClickListener { selectDashTab(DashTab.CONTENT) }
        binding.tabBtnDisplay.setOnClickListener { selectDashTab(DashTab.DISPLAY) }

        // Dashboard Tab actions
        binding.dashContent.btnDashInstallFirst.setOnClickListener {
            populateVersionPicker()
            setStageState(StageState.VER)
        }

        // Game Options Tab
        binding.dashContent.btnRes720.setOnClickListener { setResolution(1280, 720) }
        binding.dashContent.btnRes900.setOnClickListener { setResolution(1600, 900) }
        binding.dashContent.btnRes1080.setOnClickListener { setResolution(1920, 1080) }
        binding.dashContent.btnRes2400.setOnClickListener { setResolution(2400, 1080) }
        binding.dashContent.btnOptTestJvm.setOnClickListener {
            viewModel.testSelectedRuntimeJvm()
            openWorkbench("Live JVM Boot Test")
        }
        binding.dashContent.btnOpenRuntimesDetail.setOnClickListener {
            viewModel.selectSection(LauncherSection.RUNTIMES)
            openWorkbench("Java Runtime Manager")
        }
        binding.dashContent.btnOpenRenderersDetail.setOnClickListener {
            viewModel.selectSection(LauncherSection.GRAPHICS)
            openWorkbench("Graphics & Renderer Probe")
        }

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

        // Content Tab
        binding.dashContent.cardMods.setOnClickListener {
            viewModel.scanContent("mods")
            openWorkbench("Mods Manager")
        }
        binding.dashContent.cardResourcePacks.setOnClickListener {
            viewModel.scanContent("resourcepacks")
            openWorkbench("Resource Packs")
        }
        binding.dashContent.cardShaders.setOnClickListener {
            viewModel.scanContent("shaderpacks")
            openWorkbench("Shader Manager")
        }
        binding.dashContent.cardModpacks.setOnClickListener {
            viewModel.scanContent("modpacks")
            openWorkbench("Modpack Manager")
        }
        binding.dashContent.cardDownloads.setOnClickListener {
            viewModel.refreshDownloads()
            openWorkbench("Download Manager")
        }
        binding.dashContent.cardVersionInstaller.setOnClickListener {
            viewModel.selectSection(LauncherSection.VERSIONS)
            openWorkbench("Mojang Version Installer")
        }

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
            viewModel.selectSection(LauncherSection.LOGS)
            openWorkbench("Logs & Crash Reports")
        }
        binding.dashContent.btnOpenWelcomeAgain.setOnClickListener {
            binding.welcomeOverlay.root.alpha = 0f
            binding.welcomeOverlay.root.visibility = View.VISIBLE
            binding.welcomeOverlay.root.animate().alpha(1f).setDuration(220).start()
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
    }

    private fun refreshDrawerTasks() {
        val dp = resources.displayMetrics.density
        val container = binding.accDrawer.accTasksContainer
        container.removeAllViews()
        val queue = runCatching {
            JSONObject(JavaCoreEngine.getDownloadQueue()).optJSONArray("queue") ?: JSONArray()
        }.getOrElse { JSONArray() }

        if (queue.length() == 0) {
            container.addView(TextView(this).apply {
                text = getString(R.string.xora_no_tasks)
                setTextColor(Color.parseColor("#D4D4DC"))
                textSize = 12f
            })
            return
        }

        for (i in 0 until minOf(queue.length(), 10)) {
            val obj = queue.optJSONObject(i) ?: continue
            val label = obj.optString("label", obj.optString("fileName", "Tugas unduhan"))
            val pct = obj.optInt("progress", 0).coerceIn(0, 100)
            val status = obj.optString("status", "queued")
            val row = LinearLayout(this).apply {
                orientation = LinearLayout.VERTICAL
                setBackgroundResource(R.drawable.bg_xora_part)
                setPadding((12f * dp).toInt(), (10f * dp).toInt(), (12f * dp).toInt(), (10f * dp).toInt())
                layoutParams = LinearLayout.LayoutParams(
                    LinearLayout.LayoutParams.MATCH_PARENT,
                    LinearLayout.LayoutParams.WRAP_CONTENT
                ).apply { bottomMargin = (8f * dp).toInt() }
            }
            row.addView(TextView(this).apply {
                text = label
                setTextColor(Color.WHITE)
                textSize = 12f
                setTypeface(null, Typeface.BOLD)
                maxLines = 1
            })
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
                text = if (status == "completed") "Unduhan selesai" else "Mengunduh $pct%"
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
        if (tab == DashTab.DASHBOARD) updateDashboardMetrics()
    }

    private fun updateMenuTabStyles() {
        val pairs = listOf(
            binding.tabBtnDashboard to (stageState == StageState.DASH && activeTab == DashTab.DASHBOARD),
            binding.tabBtnGameOptions to (stageState == StageState.DASH && activeTab == DashTab.GAME_OPTIONS),
            binding.tabBtnAccounts to (stageState == StageState.DASH && activeTab == DashTab.ACCOUNTS),
            binding.tabBtnContent to (stageState == StageState.DASH && activeTab == DashTab.CONTENT),
            binding.tabBtnDisplay to (stageState == StageState.DASH && activeTab == DashTab.DISPLAY)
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
        val pad = 16f * dp
        val gearSize = 50f * dp

        val isSetOrVer = state == StageState.SET || state == StageState.VER
        val isHome = state == StageState.HOME
        val isAcc = state == StageState.ACC

        val bannerTarget = when (state) {
            StageState.HOME, StageState.ACC -> RectSpec(0f, 0f, stageW, stageH, 1f, 28f * dp)
            StageState.SET, StageState.VER -> RectSpec(pad, pad, stageW * 0.635f - pad * 1.5f, stageH - pad * 2f, 1f, 22f * dp)
            StageState.DASH -> RectSpec(0f, 0f, stageW, stageH, 0f, 28f * dp)
        }

        val capWHome = 232f * dp
        val capHHome = 60f * dp
        val capTarget = when (state) {
            StageState.HOME, StageState.ACC -> RectSpec((stageW - capWHome) * 0.5f, stageH - 86f * dp, capWHome, capHHome, 1f)
            StageState.SET, StageState.VER -> RectSpec(pad + 16f * dp, stageH - 96f * dp, (stageW * 0.635f - pad * 1.5f) - 32f * dp, 72f * dp, 1f)
            StageState.DASH -> RectSpec(pad + 16f * dp, stageH - 76f * dp, 240f * dp, 64f * dp, 0f)
        }

        val panelTarget = when (state) {
            StageState.HOME, StageState.ACC -> RectSpec(stageW - gearSize - pad, pad, gearSize, gearSize, 0f)
            StageState.SET, StageState.VER -> RectSpec(stageW * 0.635f + pad * 0.5f, pad, stageW * 0.365f - pad * 1.5f, stageH - pad * 2f, 1f)
            StageState.DASH -> RectSpec(pad, pad, 212f * dp, stageH - pad * 2f, 1f)
        }

        val gearTarget = when (state) {
            StageState.HOME, StageState.ACC -> RectSpec(stageW - gearSize - pad, pad, gearSize, gearSize, 1f, gearRotation = 0f)
            StageState.SET, StageState.VER -> RectSpec(stageW - gearSize - pad - 10f * dp, pad + 8f * dp, gearSize, gearSize, 1f, gearRotation = 720f)
            StageState.DASH -> RectSpec(pad + 212f * dp - gearSize - 10f * dp, pad + 8f * dp, gearSize, gearSize, 1f, gearRotation = 1080f)
        }

        val dashLeft = pad + 212f * dp + 12f * dp
        val dashTarget = when (state) {
            StageState.DASH -> RectSpec(dashLeft, pad, stageW - dashLeft - pad, stageH - pad * 2f, 1f, dashTx = 0f)
            else -> RectSpec(dashLeft, pad, stageW - dashLeft - pad, stageH - pad * 2f, 0f, dashTx = 56f * dp)
        }

        val dlBarTarget = RectSpec(
            left = capTarget.left + 12f * dp,
            top = capTarget.top + capTarget.height + 6f * dp,
            width = (capTarget.width - 24f * dp).coerceAtLeast(120f * dp),
            height = 20f * dp,
            alpha = 0f
        )

        // Toggle capsule internal layout
        binding.mcCapsuleInfo.visibility = if (isSetOrVer) View.VISIBLE else View.GONE
        binding.mcCapsuleDlBox.visibility = if (isSetOrVer) View.VISIBLE else View.GONE
        binding.mcCapsule.setBackgroundResource(
            if (isSetOrVer) R.drawable.bg_mc_glass_capsule_expanded else R.drawable.bg_mc_glass_capsule
        )
        binding.tvPlayBtnLabel.visibility = if (isSetOrVer) View.GONE else View.VISIBLE
        val playLp = binding.btnPlayCapsule.layoutParams as LinearLayout.LayoutParams
        playLp.width = if (isSetOrVer) (56f * dp).toInt() else (216f * dp).toInt()
        playLp.height = if (isSetOrVer) (56f * dp).toInt() else (48f * dp).toInt()
        binding.btnPlayCapsule.layoutParams = playLp

        // Show/hide home tags & account chip
        val showTags = isHome || isAcc
        val showChip = isHome || isAcc
        binding.tagXoraVersion.animate().alpha(if (showTags) 1f else 0f).setDuration(240).start()
        binding.tagMcVersion.animate().alpha(if (showTags) 1f else 0f).setDuration(240).start()
        binding.chipAccount.animate().alpha(if (showChip) 1f else 0f).setDuration(240).start()
        binding.chipAccount.isClickable = showChip

        // Slide-in account drawer
        val drawerLp = binding.accDrawer.root.layoutParams as FrameLayout.LayoutParams
        val targetDrawerLeft = if (isAcc) (8f * dp).toInt() else (-300f * dp).toInt()
        if (isAcc) binding.accDrawer.root.visibility = View.VISIBLE
        val startDrawerLeft = drawerLp.leftMargin
        ValueAnimator.ofInt(startDrawerLeft, targetDrawerLeft).apply {
            duration = if (animate) 420L else 0L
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

        if (!animate) {
            setFrameSpec(binding.mcBanner, bannerTarget)
            bannerCornerRadiusPx = bannerTarget.radiusPx
            binding.mcBanner.invalidateOutline()
            setFrameSpec(binding.mcCapsule, capTarget)
            setFrameSpec(binding.dlBarContainer, dlBarTarget)
            setFrameSpec(binding.mcPanel, panelTarget)
            setFrameSpec(binding.btnGear, gearTarget)
            binding.btnGear.rotation = gearTarget.gearRotation
            setFrameSpec(binding.mcDashWorkspace, dashTarget)
            binding.mcDashWorkspace.translationX = dashTarget.dashTx
            binding.mcPanel.visibility = if (isHome || isAcc) View.INVISIBLE else View.VISIBLE
            binding.mcDashWorkspace.visibility = if (state == StageState.DASH) View.VISIBLE else View.INVISIBLE
            return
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
        val inst = selectedInstance
        val matched = inst != null && inst.versionId == selectedVersionId
        binding.tvCapsuleVersionTitle.text = if (matched) inst!!.name else "Java $selectedVersionId"
        binding.tvCapsuleVersionSub.text = "Ukuran ± ${estimateSizeMb(selectedVersionId)} MB"
        binding.tagMcVersion.text = "Minecraft $selectedVersionId"
        binding.tvPlayBtnLabel.text = getString(R.string.mc_play)
        binding.tvPanelPlayLabel.text = if (matched) "Main ${inst!!.versionId}" else "Pasang $selectedVersionId"
        binding.tvCapsuleDlLabel.text = if (matched) "Sudah diunduh" else "Belum diunduh"
        binding.pbCapsuleDl.progress = if (matched) 100 else 0
    }

    private fun handlePlayOrInstallClick() {
        val inst = selectedInstance
        if (inst != null && inst.versionId == selectedVersionId) {
            recordPlaySession(inst.versionId)
            launchSelectedInstance()
        } else {
            viewModel.installMinecraftVersion(selectedVersionId)
            openWorkbench("Version Installer · MC $selectedVersionId")
            showToast("Menyiapkan instalasi Minecraft $selectedVersionId...")
        }
    }

    private fun loadMojangReleasesInBackground() {
        lifecycleScope.launch {
            val releases = withContext(Dispatchers.IO) {
                runCatching {
                    val raw = JavaCoreEngine.fetchVersionManifest(false, "release")
                    val arr = JSONObject(raw).optJSONArray("versions") ?: JSONArray()
                    (0 until minOf(arr.length(), 20)).map { i ->
                        val o = arr.getJSONObject(i)
                        MojangReleaseItem(o.optString("id"), o.optString("releaseTime"))
                    }
                }.getOrDefault(emptyList())
            }
            if (releases.isNotEmpty()) {
                mojangReleases = releases
                if (stageState == StageState.VER) populateVersionPicker()
            }
        }
    }

    private fun populateVersionPicker() {
        val dp = resources.displayMetrics.density
        binding.verInstancesList.removeAllViews()
        binding.tvVerInstancesHeader.visibility = if (installedInstances.isNotEmpty()) View.VISIBLE else View.GONE
        binding.tvVerInstancesHeader.text = "Instance Terpasang (${installedInstances.size})"

        installedInstances.forEach { inst ->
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
        val list = if (mojangReleases.isNotEmpty()) mojangReleases else listOf(
            MojangReleaseItem("1.21.4", "2024"),
            MojangReleaseItem("1.21.1", "2024"),
            MojangReleaseItem("1.20.6", "2024"),
            MojangReleaseItem("1.20.1", "2023"),
            MojangReleaseItem("1.19.4", "2023"),
            MojangReleaseItem("1.18.2", "2022"),
            MojangReleaseItem("1.17.1", "2021"),
            MojangReleaseItem("1.16.5", "2021"),
            MojangReleaseItem("1.12.2", "2017"),
            MojangReleaseItem("1.8.9", "2015"),
            MojangReleaseItem("1.7.10", "2014")
        )
        list.forEach { rel ->
            val installed = installedInstances.any { it.versionId == rel.id }
            val active = selectedVersionId == rel.id
            val badge = if (installed) "Installed" else rel.releaseTime.take(4)
            binding.verReleasesList.addView(
                createPickerRow("Java ${rel.id}", badge, active, dp) {
                    selectedVersionId = rel.id
                    selectedInstance = installedInstances.firstOrNull { it.versionId == rel.id }
                    prefs.edit().putString(KEY_SELECTED_VERSION, selectedVersionId).apply()
                    updateCapsuleTexts()
                    showToast(
                        if (selectedInstance != null) "Instance ${selectedInstance!!.name} dipilih"
                        else "Java ${rel.id} dipilih · Ketuk Play"
                    )
                    setStageState(StageState.SET)
                }
            )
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
            val (activeAcct, combinedText) = withContext(Dispatchers.IO) {
                val acct = runCatching {
                    val raw = JavaCoreEngine.getActiveAccount()
                    if (raw == "null") null else JSONObject(raw)
                }.getOrNull()
                val text = runCatching {
                    "--- Active ---\n${JavaCoreEngine.getActiveAccount()}\n\n" +
                        "--- Offline Accounts ---\n${JavaCoreEngine.listOfflineAccounts()}\n\n" +
                        "--- Microsoft Accounts ---\n${JavaCoreEngine.listMicrosoftAccounts()}"
                }.getOrElse { it.message.orEmpty() }
                Pair(acct, text)
            }
            updateAccountSummaryViews(activeAcct)
            refreshWelcomeMeta(activeAcct)
            binding.dashContent.tvAccountStatusOutput.text = combinedText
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

    private fun recordPlaySession(versionId: String) {
        val count = prefs.getInt(KEY_SESSION_COUNT, 0) + 1
        val minutes = prefs.getInt(KEY_SESSION_MINUTES, 0) + 5
        prefs.edit()
            .putInt(KEY_SESSION_COUNT, count)
            .putInt(KEY_SESSION_MINUTES, minutes)
            .putString(KEY_LAST_VERSION, versionId)
            .apply()
    }

    private fun updateDashboardMetrics() {
        val sessions = prefs.getInt(KEY_SESSION_COUNT, 0)
        val minutes = prefs.getInt(KEY_SESSION_MINUTES, 0)
        val dlCount = runCatching {
            JSONObject(JavaCoreEngine.getDownloadQueue()).optJSONArray("queue")?.length() ?: 0
        }.getOrDefault(0)

        binding.dashContent.tvTodayCount.text = "$sessions aktivitas tercatat"
        binding.dashContent.tvTodayFooter.text =
            if (minutes > 0) "$minutes mnt dimainkan · Ketuk Play untuk bermain"
            else "Belum ada sesi hari ini · Tekan Play untuk mulai"
        binding.dashContent.tvStatTotalTime.text = "$minutes mnt"
        binding.dashContent.tvStatSessions.text = sessions.toString()
        binding.dashContent.tvStatAbi.text = JavaCoreEngine.targetAbi()
        binding.dashContent.tvStatInstancesDownloads.text = "${installedInstances.size} · $dlCount"
        binding.dashContent.tvCardDownloadsDesc.text = "$dlCount tugas dalam antrean HTTPS"

        val dayFormat = SimpleDateFormat("EEE", Locale("id", "ID"))
        val cal = Calendar.getInstance()
        val dayLabels = Array(7) { "" }
        val dayValues = FloatArray(7) { 0.14f }
        for (i in 6 downTo 0) {
            dayLabels[i] = dayFormat.format(cal.time).take(3)
            dayValues[i] = if (i == 6 && sessions > 0) (0.35f + minOf(sessions, 5) * 0.12f) else 0.12f + ((i % 3) * 0.09f)
            cal.add(Calendar.DAY_OF_YEAR, -1)
        }
        binding.dashContent.chartWeeklyLine.setData(dayValues, dayLabels)

        val buckets = floatArrayOf(0.16f, 0.24f, if (sessions > 0) 0.78f else 0.18f, if (dlCount > 0) 0.54f else 0.16f, 0.22f)
        binding.dashContent.chartTodayBars.setData(buckets, arrayOf("00-05", "05-10", "10-14", "14-19", "19-24"))

        val dp = resources.displayMetrics.density
        binding.dashContent.dashMostPlayedContainer.removeAllViews()
        if (installedInstances.isEmpty()) {
            binding.dashContent.dashMostPlayedContainer.addView(TextView(this).apply {
                text = "Belum ada instance Minecraft terpasang.\nKetuk '+ Install' untuk memilih versi."
                setTextColor(Color.parseColor("#E4E4EA"))
                textSize = 11.5f
                setPadding(0, (6f * dp).toInt(), 0, (6f * dp).toInt())
            })
        } else {
            installedInstances.take(4).forEach { inst ->
                binding.dashContent.dashMostPlayedContainer.addView(
                    createPickerRow(inst.versionId, inst.modLoader, selectedInstance?.id == inst.id, dp) {
                        selectedInstance = inst
                        selectedVersionId = inst.versionId
                        updateCapsuleTexts()
                        setStageState(StageState.SET)
                    }
                )
            }
        }
    }

    private fun launchSelectedInstance() {
        if (!NativeBridge.isJavaEngineReady()) {
            openWorkbench("Native Loading Error")
            binding.dashContent.tvStatus.text = "Native Loading Error"
            binding.dashContent.tvOutput.text =
                "Java Engine native bridge unavailable: ${NativeBridge.loadError ?: "libnexora_renderer.so missing"}"
            showToast("Native bridge belum tersedia di build ini")
            return
        }
        val app = application as NexoraApplication
        val instanceMgr = JavaInstanceManager(File(app.storageManager.baseDir, "instances"))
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
            }
        }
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
    }
}
