package com.nexora.launcher

import android.annotation.SuppressLint
import android.content.Context
import android.content.Intent
import android.content.pm.ActivityInfo
import android.content.res.Configuration
import android.media.AudioManager
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.Process
import android.view.KeyEvent
import android.view.MotionEvent
import android.view.SurfaceHolder
import android.view.View
import android.widget.Button
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AppCompatActivity
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import androidx.lifecycle.lifecycleScope
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.view.Gravity
import android.view.inputmethod.InputMethodManager
import android.widget.FrameLayout
import android.widget.TextView
import com.nexora.launcher.bridge.NativeBridge
import com.nexora.launcher.databinding.ActivityGameBinding
import com.nexora.launcher.input.ControlAction
import com.nexora.launcher.input.ControlButtonItem
import com.nexora.launcher.input.ControlLayer
import com.nexora.launcher.input.ControlLayout
import com.nexora.launcher.input.ControlLayoutManager
import com.nexora.launcher.input.InputBridge
import com.nexora.launcher.javaengine.JavaGameLaunchManager
import com.nexora.launcher.javaengine.JavaInstanceManager
import com.nexora.launcher.javaengine.JavaRuntimeManager
import com.nexora.launcher.permissions.LauncherPermissions
import kotlin.math.roundToInt
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject
import java.io.File

/**
 * Dedicated Android Activity executing in the isolated `:game` process.
 *
 * Hosts the real OpenGL ES / EGL SurfaceView bound directly to libnexora_renderer.so,
 * runs the 9-step launch pipeline via native JavaGameLaunchManager, invokes real
 * Minecraft Java Edition via dlopen(libjvm.so) + JNI_CreateJavaVM, and shows virtual
 * touch controls ONLY while the Minecraft JVM process is actually running.
 */
class GameActivity : AppCompatActivity(), SurfaceHolder.Callback {

    companion object {
        const val EXTRA_INSTANCE_ID = "nexora.extra.INSTANCE_ID"
        const val EXTRA_ACCOUNT_UUID = "nexora.extra.ACCOUNT_UUID"
        const val EXTRA_RUNTIME_ID = "nexora.extra.RUNTIME_ID"
        const val EXTRA_RENDERER_ID = "nexora.extra.RENDERER_ID"
        const val EXTRA_REQUIRE_OFFICIAL = "nexora.extra.REQUIRE_OFFICIAL"
        const val EXTRA_ALLOW_JAVA25 = "nexora.extra.ALLOW_JAVA25"
        const val EXTRA_RESPAWN_COUNT = "nexora.extra.RESPAWN_COUNT"
        const val EXTRA_PREVIOUS_PID = "nexora.extra.PREVIOUS_PID"
        const val RESULT_RETRY = RESULT_FIRST_USER + 101

        private const val MAX_AUTO_RESPAWN_ON_STALE_PID = 1
        private const val PROCESS_KILL_DELAY_MS = 250L

        private const val GLFW_KEY_W = 87
        private const val GLFW_KEY_A = 65
        private const val GLFW_KEY_S = 83
        private const val GLFW_KEY_D = 68
        private const val GLFW_KEY_E = 69
        private const val GLFW_KEY_SPACE = 32
        private const val GLFW_KEY_ESCAPE = 256
        private const val GLFW_KEY_F3 = 292
        private const val GLFW_KEY_LEFT_SHIFT = 340

        private const val PREF_CONTROLS = "nexora_touch_layout"

        fun createIntent(
            context: Context,
            instanceId: String,
            accountUuid: String? = null,
            runtimeId: String? = null,
            rendererId: String? = null,
            requiresOfficialEntitlement: Boolean = false,
            allowExperimentalJava25: Boolean = false,
            respawnCount: Int = 0
        ): Intent = Intent(context, GameActivity::class.java).apply {
            putExtra(EXTRA_INSTANCE_ID, instanceId)
            putExtra(EXTRA_ACCOUNT_UUID, accountUuid)
            putExtra(EXTRA_RUNTIME_ID, runtimeId)
            putExtra(EXTRA_RENDERER_ID, rendererId)
            putExtra(EXTRA_REQUIRE_OFFICIAL, requiresOfficialEntitlement)
            putExtra(EXTRA_ALLOW_JAVA25, allowExperimentalJava25)
            putExtra(EXTRA_RESPAWN_COUNT, respawnCount)
        }
    }

    private lateinit var binding: ActivityGameBinding
    private lateinit var launchManager: JavaGameLaunchManager
    private val logBuffer = StringBuilder()

    @Volatile private var surfaceAttached = false
    @Volatile private var surfaceWidth = 1280
    @Volatile private var surfaceHeight = 720
    @Volatile private var gameRunning = false
    @Volatile private var controlsVisible = true
    @Volatile private var editLayoutMode = false
    @Volatile private var launchInProgress = false
    @Volatile private var jvmCreatedInProcess = false
    @Volatile private var retryRequested = false
    @Volatile private var terminateProcessOnFinish = false
    @Volatile private var lastExitCode = 0
    @Volatile private var lastErrorText = ""

    private var launchJob: Job? = null
    private var pollJob: Job? = null
    private var lastLookX = Float.NaN
    private var lastLookY = Float.NaN
    private var activeControlLayout: ControlLayout? = null
    private var activeControlLayoutIndex: Int = 0
    private var customLayoutLayer: FrameLayout? = null
    private var guiSubControlsHidden = false
    private val customNonGuiViews = mutableListOf<View>()
    private val customAllViews = mutableListOf<View>()

    private val stepLabels = mutableListOf(
        "[ ] 1. Check Minecraft installation",
        "[ ] 2. Check player account & profile",
        "[ ] 3. Check Android Java Runtime",
        "[ ] 4. Check libraries, natives & assets",
        "[ ] 5. Prepare OpenGL ES / renderer backend",
        "[ ] 6. Launch Minecraft Java Main Class",
        "[ ] 7. Initialize game loading",
        "[ ] 8. Enter real Minecraft Main Menu",
        "[ ] 9. Activate touch controls"
    )

    private var pendingLaunchAfterAudioPerms = false

    private val audioPermissionsLauncher = registerForActivityResult(
        ActivityResultContracts.RequestMultiplePermissions()
    ) { results ->
        val micGranted = LauncherPermissions.hasMicrophonePermission(this)
        appendLogLine(
            if (micGranted) "[AUDIO] Izin mikrofon aktif (siap jika Anda memasang mod voice chat)."
            else "[AUDIO] Izin mikrofon belum diberikan ($results); game tetap dijalankan tanpa voice chat."
        )
        if (pendingLaunchAfterAudioPerms) {
            pendingLaunchAfterAudioPerms = false
            startNineStepLaunch()
        }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        requestedOrientation = ActivityInfo.SCREEN_ORIENTATION_LANDSCAPE
        super.onCreate(savedInstanceState)
        volumeControlStream = AudioManager.STREAM_MUSIC
        enableImmersiveFullscreen()

        val app = application as NexoraApplication
        val baseDir = app.storageManager.baseDir
        launchManager = JavaGameLaunchManager(
            minecraftRoot = File(baseDir, ".minecraft"),
            runtimeManager = JavaRuntimeManager.forRuntimeRoot(app.storageManager.runtimeRootDir),
            instanceManager = JavaInstanceManager(File(app.storageManager.internalDataDir, "instances")),
            nativeTmpDir = app.storageManager.nativeTmpDir
        )

        binding = ActivityGameBinding.inflate(layoutInflater)
        setContentView(binding.root)

        // Respect user's launcher "Overlay Kontrol Sentuh" preference.
        controlsVisible = getSharedPreferences("xora_launcher_ui_prefs", MODE_PRIVATE)
            .getBoolean("touch_overlay_default", true)

        // Ensure virtual touch controls are hidden until the JVM is actually running.
        binding.touchControlsOverlay.visibility = View.GONE
        binding.runningTopBar.visibility = View.GONE

        restoreControlPositions()
        setupSurfaceAndControls()
        loadAndRenderActiveControlLayout()

        val missingAudioPerms = LauncherPermissions.gameAudioPermissionsToRequest(this)
        if (missingAudioPerms.isNotEmpty()) {
            pendingLaunchAfterAudioPerms = true
            updateLoadingStatus("Meminta izin mikrofon (opsional untuk voice chat)...")
            audioPermissionsLauncher.launch(missingAudioPerms)
        } else {
            appendLogLine("[AUDIO] Izin mikrofon aktif (siap jika Anda memasang mod voice chat).")
            startNineStepLaunch()
        }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        appendLogLine("[PROCESS] onNewIntent ignored for JVM creation (pid=${Process.myPid()}, jvmEverCreated=${hasJvmEverBeenCreated()})")
    }

    override fun onResume() {
        super.onResume()
        if (requestedOrientation != ActivityInfo.SCREEN_ORIENTATION_LANDSCAPE) {
            requestedOrientation = ActivityInfo.SCREEN_ORIENTATION_LANDSCAPE
        }
        enableImmersiveFullscreen()
    }

    override fun onPause() {
        InputBridge.releaseAll()
        lastLookX = Float.NaN
        lastLookY = Float.NaN
        super.onPause()
    }

    override fun onStop() {
        InputBridge.releaseAll()
        lastLookX = Float.NaN
        lastLookY = Float.NaN
        super.onStop()
    }

    override fun onConfigurationChanged(newConfig: Configuration) {
        super.onConfigurationChanged(newConfig)
        if (requestedOrientation != ActivityInfo.SCREEN_ORIENTATION_LANDSCAPE) {
            requestedOrientation = ActivityInfo.SCREEN_ORIENTATION_LANDSCAPE
        }
        enableImmersiveFullscreen()
        val viewW = binding.gameSurfaceView.width
        val viewH = binding.gameSurfaceView.height
        if (viewW > 0 && viewH > 0) {
            surfaceWidth = viewW
            surfaceHeight = viewH
            if (NativeBridge.isJavaEngineReady() && surfaceAttached) {
                NativeBridge.safeResizeSurface(surfaceWidth, surfaceHeight)
                appendLogLine("[EGL] Configuration changed (orient=${newConfig.orientation}), resized to ${surfaceWidth}x${surfaceHeight}")
            }
        }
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

    private fun enableImmersiveFullscreen() {
        WindowCompat.setDecorFitsSystemWindows(window, false)
        val controller = WindowInsetsControllerCompat(window, window.decorView)
        controller.systemBarsBehavior =
            WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
        controller.hide(WindowInsetsCompat.Type.systemBars())
    }

    @SuppressLint("ClickableViewAccessibility")
    private fun setupSurfaceAndControls() {
        binding.gameSurfaceView.holder.addCallback(this)

        bindTouchKey(binding.btnKeyW, GLFW_KEY_W)
        bindTouchKey(binding.btnKeyA, GLFW_KEY_A)
        bindTouchKey(binding.btnKeyS, GLFW_KEY_S)
        bindTouchKey(binding.btnKeyD, GLFW_KEY_D)
        bindTouchKey(binding.btnKeySpace, GLFW_KEY_SPACE)
        bindTouchKey(binding.btnKeyShift, GLFW_KEY_LEFT_SHIFT)
        bindTouchKey(binding.btnKeyInventory, GLFW_KEY_E)
        bindTouchKey(binding.btnKeyEsc, GLFW_KEY_ESCAPE)
        bindTouchKey(binding.btnKeyF3, GLFW_KEY_F3)

        bindTouchMouseButton(binding.btnMouseLeft, 0)
        bindTouchMouseButton(binding.btnMouseRight, 1)

        binding.lookTouchPad.setOnTouchListener { _, event ->
            if (!gameRunning || editLayoutMode) return@setOnTouchListener false
            when (event.actionMasked) {
                MotionEvent.ACTION_DOWN -> {
                    lastLookX = event.x
                    lastLookY = event.y
                    true
                }
                MotionEvent.ACTION_MOVE -> {
                    if (!lastLookX.isNaN() && !lastLookY.isNaN()) {
                        val dx = (event.x - lastLookX).toDouble()
                        val dy = (event.y - lastLookY).toDouble()
                        InputBridge.dispatchRelativeLook(dx, dy)
                    }
                    lastLookX = event.x
                    lastLookY = event.y
                    true
                }
                MotionEvent.ACTION_UP, MotionEvent.ACTION_CANCEL -> {
                    lastLookX = Float.NaN
                    lastLookY = Float.NaN
                    true
                }
                else -> false
            }
        }

        enableDrag(binding.wasdCluster, "wasd")
        enableDrag(binding.actionCluster, "action")
        enableDrag(binding.utilityCluster, "utility")

        binding.btnToggleControls.setOnClickListener {
            controlsVisible = !controlsVisible
            binding.touchControlsOverlay.visibility =
                if (gameRunning && controlsVisible) View.VISIBLE else View.GONE
        }

        binding.btnToggleEditLayout.setOnClickListener {
            editLayoutMode = !editLayoutMode
            binding.btnToggleEditLayout.text = getString(
                if (editLayoutMode) R.string.action_lock_layout else R.string.action_edit_layout
            )
            val alpha = if (editLayoutMode) 0.95f else 0.85f
            binding.wasdCluster.alpha = alpha
            binding.actionCluster.alpha = alpha
            binding.utilityCluster.alpha = alpha
            for (v in customAllViews) {
                v.alpha = if (editLayoutMode) 0.96f else 0.86f
            }
            if (!editLayoutMode) {
                persistActiveCustomLayout()
            }
        }

        binding.btnRunningViewLog.setOnClickListener {
            binding.logDrawer.visibility =
                if (binding.logDrawer.visibility == View.VISIBLE) View.GONE else View.VISIBLE
        }
        binding.btnCloseLogDrawer.setOnClickListener {
            binding.logDrawer.visibility = View.GONE
        }
        binding.btnRunningExit.setOnClickListener {
            stopAndExit()
        }

        binding.btnErrorBack.setOnClickListener {
            stopAndExit()
        }
        binding.btnErrorViewLog.setOnClickListener {
            binding.logDrawer.visibility = View.VISIBLE
        }
        binding.btnErrorRetry.setOnClickListener {
            if (retryRequested || launchInProgress) return@setOnClickListener
            val errorSnapshot = binding.tvErrorSummary.text?.toString().orEmpty()
            val needsFreshProcess = hasJvmEverBeenCreated() ||
                errorSnapshot.contains("JVM_ALREADY_CREATED", ignoreCase = true) ||
                errorSnapshot.contains("sudah pernah dibuat", ignoreCase = true)
            if (needsFreshProcess) {
                requestFreshGameProcessRetry(
                    reason = "Memulai ulang proses :game baru agar JVM dibuat satu kali secara bersih...",
                    respawnCount = 0
                )
            } else {
                binding.errorOverlay.visibility = View.GONE
                binding.logDrawer.visibility = View.GONE
                logBuffer.clear()
                binding.tvLiveLogs.text = ""
                startNineStepLaunch()
            }
        }
    }

    @SuppressLint("ClickableViewAccessibility")
    private fun bindTouchKey(button: Button, glfwKey: Int) {
        button.setOnTouchListener { _, event ->
            if (!gameRunning || editLayoutMode) return@setOnTouchListener false
            when (event.actionMasked) {
                MotionEvent.ACTION_DOWN -> {
                    InputBridge.dispatchTouchOverlayButton(glfwKey, true)
                    button.isPressed = true
                    true
                }
                MotionEvent.ACTION_UP, MotionEvent.ACTION_CANCEL -> {
                    InputBridge.dispatchTouchOverlayButton(glfwKey, false)
                    button.isPressed = false
                    true
                }
                else -> false
            }
        }
    }

    @SuppressLint("ClickableViewAccessibility")
    private fun bindTouchMouseButton(button: Button, glfwButton: Int) {
        button.setOnTouchListener { _, event ->
            if (!gameRunning || editLayoutMode) return@setOnTouchListener false
            when (event.actionMasked) {
                MotionEvent.ACTION_DOWN -> {
                    InputBridge.dispatchMouseButtonWithSource(glfwButton, true, 0.0, 0.0, "touch_overlay")
                    button.isPressed = true
                    true
                }
                MotionEvent.ACTION_UP, MotionEvent.ACTION_CANCEL -> {
                    InputBridge.dispatchMouseButtonWithSource(glfwButton, false, 0.0, 0.0, "touch_overlay")
                    button.isPressed = false
                    true
                }
                else -> false
            }
        }
    }

    @SuppressLint("ClickableViewAccessibility")
    private fun enableDrag(container: View, key: String) {
        var dX = 0f
        var dY = 0f
        container.setOnTouchListener { v, event ->
            if (!editLayoutMode) return@setOnTouchListener false
            when (event.actionMasked) {
                MotionEvent.ACTION_DOWN -> {
                    dX = v.x - event.rawX
                    dY = v.y - event.rawY
                    true
                }
                MotionEvent.ACTION_MOVE -> {
                    v.x = event.rawX + dX
                    v.y = event.rawY + dY
                    true
                }
                MotionEvent.ACTION_UP -> {
                    getSharedPreferences(PREF_CONTROLS, MODE_PRIVATE).edit()
                        .putFloat("${key}_x", v.x)
                        .putFloat("${key}_y", v.y)
                        .apply()
                    true
                }
                else -> false
            }
        }
    }

    private fun restoreControlPositions() {
        val prefs = getSharedPreferences(PREF_CONTROLS, MODE_PRIVATE)
        listOf(
            "wasd" to binding.wasdCluster,
            "action" to binding.actionCluster,
            "utility" to binding.utilityCluster
        ).forEach { (key, view) ->
            if (prefs.contains("${key}_x") && prefs.contains("${key}_y")) {
                view.post {
                    view.x = prefs.getFloat("${key}_x", view.x)
                    view.y = prefs.getFloat("${key}_y", view.y)
                }
            }
        }
    }

    private fun loadAndRenderActiveControlLayout() {
        val app = application as NexoraApplication
        val store = ControlLayoutManager.loadAll(app.storageManager.controlLayoutsDir)
        activeControlLayoutIndex = store.safeActiveIndex
        val layout = store.activeLayout.deepCopy()
        activeControlLayout = layout

        val hasVisibleButtons = layout.layers.any { it.v != 0 && it.i.isNotEmpty() }
        if (!hasVisibleButtons) {
            binding.wasdCluster.visibility = View.VISIBLE
            binding.actionCluster.visibility = View.VISIBLE
            binding.utilityCluster.visibility = View.VISIBLE
            return
        }

        // Hide the legacy fixed clusters so they never overlap the active control layout.
        binding.wasdCluster.visibility = View.GONE
        binding.actionCluster.visibility = View.GONE
        binding.utilityCluster.visibility = View.GONE

        val layerHost = customLayoutLayer ?: FrameLayout(this).apply {
            layoutParams = FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT,
                FrameLayout.LayoutParams.MATCH_PARENT
            )
        }.also {
            customLayoutLayer = it
            binding.touchControlsOverlay.addView(it)
            it.addOnLayoutChangeListener { _, left, top, right, bottom, oldLeft, oldTop, oldRight, oldBottom ->
                val newW = right - left
                val newH = bottom - top
                val oldW = oldRight - oldLeft
                val oldH = oldBottom - oldTop
                if (newW > 0 && newH > 0 && (newW != oldW || newH != oldH)) {
                    activeControlLayout?.let { current -> renderCustomLayoutButtons(current) }
                }
            }
        }
        layerHost.post { renderCustomLayoutButtons(layout) }
    }

    @SuppressLint("ClickableViewAccessibility")
    private fun renderCustomLayoutButtons(layout: ControlLayout) {
        val host = customLayoutLayer ?: return
        val wPx = host.width.toFloat()
        val hPx = host.height.toFloat()
        if (wPx <= 0f || hPx <= 0f) return
        val dp = resources.displayMetrics.density

        host.removeAllViews()
        customNonGuiViews.clear()
        customAllViews.clear()

        val toggleStates = HashMap<String, Boolean>()

        layout.layers.forEachIndexed { layerIdx: Int, layer: ControlLayer ->
            if (layer.v == 0) return@forEachIndexed
            layer.i.forEachIndexed { btnIdx: Int, item: ControlButtonItem ->
                if (!item.visible) return@forEachIndexed
                val explicitActions: List<ControlAction> = when {
                    item.mouseButton >= 0 -> listOf(ControlAction.Mouse(item.mouseButton))
                    item.glfwKeycode > 0 -> listOf(ControlAction.Key(item.glfwKeycode))
                    else -> ControlLayoutManager.resolveActionsForLabel(item.key.ifBlank { item.t })
                        .ifEmpty { ControlLayoutManager.resolveActionsForLabel(item.t) }
                }
                val isGuiToggle = explicitActions.any { it is ControlAction.ToggleGui }
                val isAccent = item.t.equals("PRI", ignoreCase = true) ||
                    item.t.equals("ATK", ignoreCase = true) ||
                    item.t.equals("■", ignoreCase = true) ||
                    item.t.equals("Space", ignoreCase = true) ||
                    item.t.equals("JUMP", ignoreCase = true)
                val baseAlpha = (item.opacity * layer.opacity).coerceIn(0.15f, 1.0f)
                val controlKey = item.id.ifBlank { "btn_${layerIdx}_$btnIdx" }
                val pointerSource = "touch_btn_$controlKey"

                val btnView = TextView(this).apply {
                    text = item.t
                    gravity = Gravity.CENTER
                    setTextColor(Color.WHITE)
                    textSize = 11f
                    typeface = Typeface.DEFAULT_BOLD
                    alpha = if (editLayoutMode) 0.96f else baseAlpha
                    rotation = item.rotation
                    scaleX = item.scale
                    scaleY = item.scale
                    background = GradientDrawable().apply {
                        setColor(Color.parseColor(if (isAccent) "#B3E85D00" else "#99111117"))
                        cornerRadius = if (item.type == "joystick") 999f * dp else 8f * dp
                        setStroke(
                            (1f * dp).toInt(),
                            Color.parseColor(if (isAccent) "#CCFFB000" else "#66FFFFFF")
                        )
                    }
                    visibility = if (!isGuiToggle && guiSubControlsHidden) View.GONE else View.VISIBLE
                }
                val lp = FrameLayout.LayoutParams(
                    ((item.w / 100f) * wPx).roundToInt().coerceAtLeast((28f * dp).toInt()),
                    ((item.h / 100f) * hPx).roundToInt().coerceAtLeast((28f * dp).toInt())
                ).apply {
                    leftMargin = ((item.x / 100f) * wPx).roundToInt()
                    topMargin = ((item.y / 100f) * hPx).roundToInt()
                }
                btnView.layoutParams = lp

                var startRawX = 0f
                var startRawY = 0f
                var startX = item.x
                var startY = item.y

                btnView.setOnTouchListener { view, event ->
                    if (editLayoutMode) {
                        if (layer.locked || item.locked) return@setOnTouchListener false
                        when (event.actionMasked) {
                            MotionEvent.ACTION_DOWN -> {
                                startRawX = event.rawX
                                startRawY = event.rawY
                                val latest = layer.i.getOrNull(btnIdx) ?: item
                                startX = latest.x
                                startY = latest.y
                                view.bringToFront()
                                true
                            }
                            MotionEvent.ACTION_MOVE -> {
                                val dxPct = ((event.rawX - startRawX) / wPx) * 100f
                                val dyPct = ((event.rawY - startRawY) / hPx) * 100f
                                val latest = layer.i.getOrNull(btnIdx) ?: return@setOnTouchListener true
                                val nx = (startX + dxPct).coerceIn(0f, 100f - latest.w)
                                val ny = (startY + dyPct).coerceIn(0f, 100f - latest.h)
                                layer.i[btnIdx] = latest.copy(x = nx, y = ny)
                                val params = view.layoutParams as FrameLayout.LayoutParams
                                params.leftMargin = ((nx / 100f) * wPx).roundToInt()
                                params.topMargin = ((ny / 100f) * hPx).roundToInt()
                                view.layoutParams = params
                                true
                            }
                            MotionEvent.ACTION_UP, MotionEvent.ACTION_CANCEL -> {
                                persistActiveCustomLayout()
                                true
                            }
                            else -> false
                        }
                    } else {
                        if (!gameRunning) return@setOnTouchListener false
                        val pointerId = event.getPointerId(event.actionIndex)
                        val src = "${pointerSource}_p$pointerId"
                        if (item.triggerMode == "toggle") {
                            when (event.actionMasked) {
                                MotionEvent.ACTION_DOWN, MotionEvent.ACTION_POINTER_DOWN -> {
                                    val nextOn = !(toggleStates[controlKey] ?: false)
                                    toggleStates[controlKey] = nextOn
                                    view.alpha = if (nextOn) 1f else baseAlpha
                                    dispatchCustomActions(explicitActions, nextOn, "toggle_$controlKey")
                                    true
                                }
                                else -> false
                            }
                        } else {
                            when (event.actionMasked) {
                                MotionEvent.ACTION_DOWN, MotionEvent.ACTION_POINTER_DOWN -> {
                                    view.alpha = 1f
                                    view.scaleX = item.scale * 0.94f
                                    view.scaleY = item.scale * 0.94f
                                    dispatchCustomActions(explicitActions, true, src)
                                    true
                                }
                                MotionEvent.ACTION_UP, MotionEvent.ACTION_POINTER_UP, MotionEvent.ACTION_CANCEL -> {
                                    view.alpha = baseAlpha
                                    view.scaleX = item.scale
                                    view.scaleY = item.scale
                                    dispatchCustomActions(explicitActions, false, src)
                                    InputBridge.releaseBySource(src)
                                    true
                                }
                                else -> false
                            }
                        }
                    }
                }

                host.addView(btnView)
                customAllViews.add(btnView)
                if (!isGuiToggle) {
                    customNonGuiViews.add(btnView)
                }
            }
        }
    }

    private fun dispatchCustomActions(
        actions: List<ControlAction>,
        pressed: Boolean,
        source: String = "touch_overlay"
    ) {
        for (action in actions) {
            when (action) {
                is ControlAction.Key -> InputBridge.dispatchKeyWithSource(action.glfwKeyCode, pressed, 0, source)
                is ControlAction.Mouse -> InputBridge.dispatchMouseButtonWithSource(action.glfwButton, pressed, 0.0, 0.0, source)
                is ControlAction.ToggleGui -> {
                    if (!pressed) {
                        guiSubControlsHidden = !guiSubControlsHidden
                        val vis = if (guiSubControlsHidden) View.GONE else View.VISIBLE
                        for (v in customNonGuiViews) {
                            v.visibility = vis
                        }
                    }
                }
                is ControlAction.ToggleIme -> {
                    if (!pressed) {
                        val imm = getSystemService(Context.INPUT_METHOD_SERVICE) as? InputMethodManager
                        binding.gameSurfaceView.requestFocus()
                        imm?.toggleSoftInput(InputMethodManager.SHOW_FORCED, 0)
                    }
                }
            }
        }
    }

    private fun persistActiveCustomLayout() {
        val layout = activeControlLayout ?: return
        val app = application as NexoraApplication
        val dir = app.storageManager.controlLayoutsDir
        ControlLayoutManager.updateLayers(dir, activeControlLayoutIndex, layout.layers)
    }

    override fun surfaceCreated(holder: SurfaceHolder) {
        val surface = holder.surface
        val frame = holder.surfaceFrame
        val w = frame.width()
        val h = frame.height()
        if (surface == null || !surface.isValid) {
            surfaceAttached = false
            appendLogLine("[OPENGL_INIT_ERROR] SurfaceView created with null or invalid Surface.")
            return
        }
        if (w <= 0 || h <= 0) {
            // Wait for surfaceChanged to provide positive window dimensions before creating EGL surface.
            surfaceAttached = false
            appendLogLine("[EGL] SurfaceView created with empty bounds (${w}x${h}); waiting for surfaceChanged.")
            return
        }
        surfaceWidth = w
        surfaceHeight = h
        if (NativeBridge.isJavaEngineReady()) {
            surfaceAttached = NativeBridge.safeAttachSurface(surface, surfaceWidth, surfaceHeight)
            val status = runCatching { JSONObject(NativeBridge.safeGetRendererStatus()) }.getOrNull()
            if (surfaceAttached) {
                surfaceWidth = status?.optInt("surfaceWidth", surfaceWidth)?.takeIf { it > 0 } ?: surfaceWidth
                surfaceHeight = status?.optInt("surfaceHeight", surfaceHeight)?.takeIf { it > 0 } ?: surfaceHeight
                val glInfo = status?.optString("glRenderer", "").orEmpty().ifBlank { "EGL" }
                val glVer = status?.optString("glVersion", "").orEmpty()
                appendLogLine("[EGL] SurfaceView attached (${surfaceWidth}x${surfaceHeight}, $glInfo $glVer)")
            } else {
                val err = status?.optString("lastError", "").orEmpty()
                    .ifBlank { "NativeBridge.safeAttachSurface returned false" }
                appendLogLine("[OPENGL_INIT_ERROR] $err")
            }
        } else {
            surfaceAttached = false
            appendLogLine("[OPENGL_INIT_ERROR] Native library unavailable: ${NativeBridge.loadError ?: "unknown"}")
        }
    }

    override fun surfaceChanged(holder: SurfaceHolder, format: Int, width: Int, height: Int) {
        if (width <= 0 || height <= 0) {
            appendLogLine("[EGL] Ignoring non-positive surfaceChanged size: ${width}x${height}")
            return
        }
        surfaceWidth = width
        surfaceHeight = height
        if (!NativeBridge.isJavaEngineReady()) {
            surfaceAttached = false
            return
        }
        if (!surfaceAttached) {
            val surface = holder.surface
            if (surface != null && surface.isValid) {
                surfaceAttached = NativeBridge.safeAttachSurface(surface, surfaceWidth, surfaceHeight)
                val status = runCatching { JSONObject(NativeBridge.safeGetRendererStatus()) }.getOrNull()
                if (surfaceAttached) {
                    surfaceWidth = status?.optInt("surfaceWidth", surfaceWidth)?.takeIf { it > 0 } ?: surfaceWidth
                    surfaceHeight = status?.optInt("surfaceHeight", surfaceHeight)?.takeIf { it > 0 } ?: surfaceHeight
                    appendLogLine("[EGL] SurfaceView attached in surfaceChanged (${surfaceWidth}x${surfaceHeight})")
                } else {
                    val err = status?.optString("lastError", "").orEmpty().ifBlank { "attach failed in surfaceChanged" }
                    appendLogLine("[OPENGL_INIT_ERROR] $err")
                }
            }
            return
        }
        NativeBridge.safeResizeSurface(surfaceWidth, surfaceHeight)
        val status = runCatching { JSONObject(NativeBridge.safeGetRendererStatus()) }.getOrNull()
        val stillAttached = status?.optBoolean("surfaceAttached", false) ?: false
        val ctxActive = status?.optBoolean("contextActive", false) ?: false
        if (!stillAttached || !ctxActive) {
            surfaceAttached = false
            val err = status?.optString("lastError", "").orEmpty().ifBlank { "EGL surface/context lost on resize" }
            appendLogLine("[OPENGL_INIT_ERROR] $err")
        } else {
            surfaceWidth = status?.optInt("surfaceWidth", surfaceWidth)?.takeIf { it > 0 } ?: surfaceWidth
            surfaceHeight = status?.optInt("surfaceHeight", surfaceHeight)?.takeIf { it > 0 } ?: surfaceHeight
            appendLogLine("[EGL] SurfaceView resized (${surfaceWidth}x${surfaceHeight})")
        }
    }

    override fun surfaceDestroyed(holder: SurfaceHolder) {
        InputBridge.releaseAll()
        lastLookX = Float.NaN
        lastLookY = Float.NaN
        surfaceAttached = false
        NativeBridge.safeDetachSurface()
        appendLogLine("[EGL] SurfaceView destroyed and detached.")
    }

    override fun dispatchKeyEvent(event: KeyEvent): Boolean {
        if (gameRunning && InputBridge.dispatchKeyEvent(event)) {
            return true
        }
        return super.dispatchKeyEvent(event)
    }

    override fun dispatchGenericMotionEvent(event: MotionEvent): Boolean {
        if (gameRunning && InputBridge.dispatchMotionEvent(event)) {
            return true
        }
        return super.dispatchGenericMotionEvent(event)
    }

    override fun onTouchEvent(event: MotionEvent): Boolean {
        if (gameRunning && !editLayoutMode && InputBridge.dispatchMotionEvent(event)) {
            return true
        }
        return super.onTouchEvent(event)
    }

    private fun startNineStepLaunch() {
        if (launchInProgress || retryRequested || terminateProcessOnFinish) {
            appendLogLine("[PROCESS] Ignoring duplicate startNineStepLaunch() call (pid=${Process.myPid()}).")
            return
        }
        if (hasJvmEverBeenCreated()) {
            val respawnCount = intent.getIntExtra(EXTRA_RESPAWN_COUNT, 0)
            if (respawnCount < MAX_AUTO_RESPAWN_ON_STALE_PID) {
                requestFreshGameProcessRetry(
                    reason = "Stale :game process detected (pid=${Process.myPid()}); respawning clean :game process...",
                    respawnCount = respawnCount + 1
                )
            } else {
                markStep(5, "FAIL")
                showError(
                    "JavaVM Already Created",
                    "[JVM_ALREADY_CREATED] JavaVM sudah pernah dibuat di proses :game ini (pid=${Process.myPid()}). Ketuk Retry untuk memulai proses :game baru."
                )
            }
            return
        }

        launchInProgress = true
        launchJob?.cancel()
        pollJob?.cancel()
        gameRunning = false
        lastExitCode = 0
        lastErrorText = ""
        binding.loadingOverlay.visibility = View.VISIBLE
        binding.errorOverlay.visibility = View.GONE
        binding.touchControlsOverlay.visibility = View.GONE
        binding.runningTopBar.visibility = View.GONE

        resetSteps()
        val instanceId = intent.getStringExtra(EXTRA_INSTANCE_ID).orEmpty()
        val accountUuid = intent.getStringExtra(EXTRA_ACCOUNT_UUID)
        val runtimeId = intent.getStringExtra(EXTRA_RUNTIME_ID)
        val rendererId = intent.getStringExtra(EXTRA_RENDERER_ID)
        val requireOfficial = intent.getBooleanExtra(EXTRA_REQUIRE_OFFICIAL, false)
        val allowJava25 = intent.getBooleanExtra(EXTRA_ALLOW_JAVA25, false)
        appendLogLine("[PROCESS] Starting launch pipeline in :game pid=${Process.myPid()} instance=$instanceId")

        launchJob = lifecycleScope.launch {
            if (!NativeBridge.isJavaEngineReady()) {
                launchInProgress = false
                markStep(0, "FAIL")
                showError(
                    "Native Loading Error",
                    "Native libraries failed to load: ${NativeBridge.loadError ?: "unknown error"}"
                )
                return@launch
            }
            if (instanceId.isBlank()) {
                launchInProgress = false
                markStep(0, "FAIL")
                showError("Missing Libraries", "No Minecraft instance ID provided to GameActivity.")
                return@launch
            }

            updateLoadingStatus("Running strict native preflight checks...")
            val preflightRaw = withContext(Dispatchers.IO) {
                launchManager.buildPreflight(
                    instanceId = instanceId,
                    accountUuid = accountUuid,
                    rendererId = rendererId,
                    runtimeId = runtimeId,
                    width = surfaceWidth,
                    height = surfaceHeight,
                    requiresOfficialEntitlement = requireOfficial,
                    allowExperimentalJava25 = allowJava25
                )
            }
            appendLogLine("[PREFLIGHT] $preflightRaw")

            val preflightObj = runCatching { JSONObject(preflightRaw) }.getOrNull()
            if (preflightObj == null || !preflightObj.optBoolean("ok", false)) {
                launchInProgress = false
                markStep(0, "FAIL")
                showError("Minecraft Crash", "Preflight JSON failed: $preflightRaw")
                return@launch
            }

            val report = preflightObj.getJSONObject("data")
            val blocking = report.optJSONArray("blocking_reasons") ?: JSONArray()
            if (!report.optBoolean("ready_to_launch", false)) {
                launchInProgress = false
                val summary = joinJsonArray(blocking).ifBlank { "Launch prerequisites not satisfied." }
                val category = classifyError(summary)
                applyPreflightStepStatuses(report.optJSONArray("checks"))
                showError(category, summary)
                return@launch
            }

            markStep(0, "OK")
            markStep(1, "OK")
            markStep(2, "OK")
            markStep(3, "OK")

            // Step 5: verify real Android Surface + EGL context readiness
            updateLoadingStatus("Waiting for EGL / OpenGL ES surface...")
            var waitCount = 0
            while (!surfaceAttached && waitCount < 60) {
                delay(50)
                waitCount++
            }
            val renStatus = runCatching { JSONObject(NativeBridge.safeGetRendererStatus()) }.getOrNull()
            val nativeSurfaceOk = renStatus?.optBoolean("surfaceAttached", false) ?: false
            val nativeContextOk = renStatus?.optBoolean("contextActive", false) ?: false
            if (!surfaceAttached || !nativeSurfaceOk || !nativeContextOk) {
                launchInProgress = false
                markStep(4, "FAIL")
                val errDetail = renStatus?.optString("lastError", "").orEmpty()
                    .ifBlank { "SurfaceView EGL window or OpenGL ES context was not ready before launching JVM." }
                appendLogLine("[OPENGL_INIT_ERROR] $errDetail")
                showError("OpenGL Initialization Error", errDetail)
                return@launch
            }
            surfaceWidth = renStatus?.optInt("surfaceWidth", surfaceWidth)?.takeIf { it > 0 } ?: surfaceWidth
            surfaceHeight = renStatus?.optInt("surfaceHeight", surfaceHeight)?.takeIf { it > 0 } ?: surfaceHeight
            val renBackend = renStatus?.optString("loadedBackendId", "").orEmpty().ifBlank { "system-egl" }
            val renGl = renStatus?.optString("glVersion", "").orEmpty().ifBlank { "unknown" }
            val renGpu = renStatus?.optString("glRenderer", "").orEmpty().ifBlank { "unknown" }
            appendLogLine("[EGL] Ready: ${surfaceWidth}x${surfaceHeight} backend=$renBackend GL=$renGl renderer=$renGpu")
            markStep(4, "OK")

            // Step 6: Launch real Minecraft Java Main Class via libjvm.so
            markStep(5, "RUN")
            updateLoadingStatus("Booting Java Runtime and Minecraft Main Class...")
            val launchResult = withContext(Dispatchers.IO) {
                launchManager.launchInstance(
                    instanceId = instanceId,
                    accountUuid = accountUuid,
                    rendererId = rendererId,
                    runtimeId = runtimeId,
                    width = surfaceWidth,
                    height = surfaceHeight,
                    requiresOfficialEntitlement = requireOfficial,
                    allowExperimentalJava25 = allowJava25
                )
            }
            val launchObj = runCatching { JSONObject(launchResult) }.getOrNull()
            val diagText = launchObj?.optString("launch_diagnostics", "").orEmpty()
            if (diagText.isNotBlank()) {
                appendLogLine("[DIAG]\n$diagText")
            }
            appendLogLine("[LAUNCH] $launchResult")

            val started = launchObj?.optBoolean("started", false) == true
            val ok = launchObj?.optBoolean("ok", started) == true
            if (launchObj == null || !started || !ok) {
                launchInProgress = false
                markStep(5, "FAIL")
                val errFromField = launchObj?.optString("error", "").orEmpty()
                val errFromReasons = launchObj?.optJSONArray("blocking_reasons")?.let { joinJsonArray(it) }.orEmpty()
                val errText = when {
                    errFromField.isNotBlank() -> errFromField
                    errFromReasons.isNotBlank() -> errFromReasons
                    else -> launchResult.ifBlank { "Minecraft JVM failed to start (empty launch response)." }
                }
                if (errText.contains("JVM_ALREADY_CREATED", ignoreCase = true) ||
                    errText.contains("sudah pernah dibuat", ignoreCase = true)
                ) {
                    jvmCreatedInProcess = true
                    terminateProcessOnFinish = true
                }
                appendLogLine("[STEP_6_FAIL] $errText")
                showError(classifyError(errText), errText)
                return@launch
            }
            updateLoadingStatus("Launch worker started — creating JVM & resolving mainClass...")
            startProcessPolling()
        }
    }

    private fun startProcessPolling() {
        pollJob?.cancel()
        var step6MarkedOk = false
        var step7MarkedOk = false
        var step8MarkedOk = false
        var step9MarkedOk = false
        pollJob = lifecycleScope.launch {
            while (isActive) {
                val (statusRaw, logsRaw) = withContext(Dispatchers.IO) {
                    launchManager.getStatus() to launchManager.pollNewLogs()
                }
                val logObj = runCatching { JSONObject(logsRaw) }.getOrNull()
                val chunk = logObj?.optString("logs", "").orEmpty()
                if (chunk.isNotBlank()) {
                    appendLogLine(chunk.trimEnd())
                    if (!step7MarkedOk && (
                            chunk.contains("Setting user:") ||
                            chunk.contains("LWJGL Version:") ||
                            chunk.contains("Backend library:") ||
                            chunk.contains("Reloading ResourceManager") ||
                            chunk.contains("Environment: authHost=")
                        )
                    ) {
                        step7MarkedOk = true
                        markStep(6, "OK")
                        updateLoadingStatus("Minecraft game loading initialized...")
                    }
                    if (!step8MarkedOk && (
                            chunk.contains("OpenAL initialized") ||
                            chunk.contains("Sound engine started") ||
                            (chunk.contains("Created:") && chunk.contains("textures-atlas")) ||
                            chunk.contains("Narrator library for") ||
                            chunk.contains("Minecraft main menu detected")
                        )
                    ) {
                        if (!step7MarkedOk) {
                            step7MarkedOk = true
                            markStep(6, "OK")
                        }
                        step8MarkedOk = true
                        markStep(7, "OK")
                        updateLoadingStatus("Minecraft Main Menu detected.")
                    }
                }

                val statusObj = runCatching { JSONObject(statusRaw) }.getOrNull()
                val procState = statusObj?.optString("state", "idle").orEmpty()
                val jvmAlive = statusObj?.optBoolean("jvmAlive", false) ?: false
                val jvmEverCreated = statusObj?.optBoolean("jvmEverCreated", false) ?: false
                if (jvmAlive || jvmEverCreated) {
                    jvmCreatedInProcess = true
                    terminateProcessOnFinish = true
                }
                val mainInvoked = statusObj?.optBoolean("mainInvoked", false) ?: false
                val gameInitDetected = statusObj?.optBoolean("gameInitDetected", false) ?: false
                val mainMenuDetected = statusObj?.optBoolean("mainMenuDetected", false) ?: false
                val lastErr = statusObj?.optString("lastError", "").orEmpty()
                val crashReason = statusObj?.optString("crashReason", "").orEmpty()

                if (mainInvoked && !step6MarkedOk) {
                    step6MarkedOk = true
                    markStep(5, "OK")
                    if (!step7MarkedOk) {
                        markStep(6, "RUN")
                    }
                    updateLoadingStatus("Minecraft mainClass.main() invoked — waiting for game init...")
                }
                if (gameInitDetected && !step7MarkedOk) {
                    step7MarkedOk = true
                    if (!step6MarkedOk) {
                        step6MarkedOk = true
                        markStep(5, "OK")
                    }
                    markStep(6, "OK")
                    if (!step8MarkedOk) {
                        markStep(7, "RUN")
                    }
                }
                if (mainMenuDetected && !step8MarkedOk) {
                    step8MarkedOk = true
                    if (!step6MarkedOk) {
                        step6MarkedOk = true
                        markStep(5, "OK")
                    }
                    if (!step7MarkedOk) {
                        step7MarkedOk = true
                        markStep(6, "OK")
                    }
                    markStep(7, "OK")
                }

                when (procState) {
                    "running" -> {
                        if (!gameRunning && mainInvoked) {
                            gameRunning = true
                            binding.errorOverlay.visibility = View.GONE
                            binding.runningTopBar.visibility = View.VISIBLE
                            if (controlsVisible) {
                                binding.touchControlsOverlay.visibility = View.VISIBLE
                                if (!step9MarkedOk) {
                                    step9MarkedOk = true
                                    markStep(8, "OK")
                                }
                            } else {
                                binding.touchControlsOverlay.visibility = View.GONE
                            }
                        }
                        // Hide loading overlay only once game initialization or Main Menu is genuinely reached
                        if ((step7MarkedOk || step8MarkedOk) && binding.loadingOverlay.visibility == View.VISIBLE) {
                            binding.loadingOverlay.visibility = View.GONE
                        }
                    }
                    "crashed" -> {
                        launchInProgress = false
                        gameRunning = false
                        terminateProcessOnFinish = true
                        lastExitCode = statusObj?.optInt("exitCode", 1) ?: 1
                        binding.touchControlsOverlay.visibility = View.GONE
                        binding.runningTopBar.visibility = View.GONE
                        val detail = crashReason.ifBlank { lastErr.ifBlank { "Minecraft JVM process crashed." } }
                        lastErrorText = detail
                        if (!step6MarkedOk) {
                            markStep(5, "FAIL")
                        } else if (!step7MarkedOk) {
                            markStep(6, "FAIL")
                        } else if (!step8MarkedOk) {
                            markStep(7, "FAIL")
                        }
                        appendLogLine("[PROCESS_CRASHED] exitCode=$lastExitCode pid=${Process.myPid()} $detail")
                        showError(classifyError(detail), detail)
                        break
                    }
                    "exited" -> {
                        launchInProgress = false
                        gameRunning = false
                        terminateProcessOnFinish = true
                        binding.touchControlsOverlay.visibility = View.GONE
                        binding.runningTopBar.visibility = View.GONE
                        val exitCode = statusObj?.optInt("exitCode", 0) ?: 0
                        lastExitCode = exitCode
                        if (exitCode != 0 || lastErr.isNotBlank() || !step7MarkedOk) {
                            if (!step6MarkedOk) {
                                markStep(5, "FAIL")
                            } else if (!step7MarkedOk) {
                                markStep(6, "FAIL")
                            }
                            val detail = lastErr.ifBlank {
                                if (exitCode != 0) "Process exited with code $exitCode"
                                else "Minecraft exited before initializing game loading (exitCode=$exitCode). Check logs above."
                            }
                            lastErrorText = detail
                            appendLogLine("[PROCESS_EXITED] exitCode=$exitCode pid=${Process.myPid()} $detail")
                            showError(classifyError(detail), detail)
                        } else {
                            // Normal exit: cleanly finish and kill :game PID so the next Play gets a fresh JVM.
                            finish()
                            scheduleProcessTermination(PROCESS_KILL_DELAY_MS)
                        }
                        break
                    }
                }
                delay(250)
            }
        }
    }

    private fun applyPreflightStepStatuses(checks: JSONArray?) {
        if (checks == null) return
        for (i in 0 until checks.length()) {
            val c = checks.optJSONObject(i) ?: continue
            val name = c.optString("name", "").lowercase()
            val status = if (c.optString("status") == "pass") "OK" else "FAIL"
            when {
                name.contains("instance") -> markStep(0, status)
                name.contains("account") -> markStep(1, status)
                name.contains("openjdk") || name.contains("runtime") -> markStep(2, status)
                name.contains("jar") || name.contains("librar") || name.contains("native") -> markStep(3, status)
                name.contains("renderer") || name.contains("opengl") -> markStep(4, status)
            }
        }
    }

    private fun resetSteps() {
        stepLabels[0] = "[ ] 1. Check Minecraft installation"
        stepLabels[1] = "[ ] 2. Check player account & profile"
        stepLabels[2] = "[ ] 3. Check Android Java Runtime"
        stepLabels[3] = "[ ] 4. Check libraries, natives & assets"
        stepLabels[4] = "[ ] 5. Prepare OpenGL ES / renderer backend"
        stepLabels[5] = "[ ] 6. Launch Minecraft Java Main Class"
        stepLabels[6] = "[ ] 7. Initialize game loading"
        stepLabels[7] = "[ ] 8. Enter real Minecraft Main Menu"
        stepLabels[8] = "[ ] 9. Activate touch controls"
        binding.tvLoadingStepsList.text = stepLabels.joinToString("\n")
    }

    private fun markStep(index: Int, state: String) {
        if (index !in stepLabels.indices) return
        val marker = when (state) {
            "OK" -> "[OK]"
            "FAIL" -> "[FAIL]"
            "RUN" -> "[...]"
            else -> "[ ]"
        }
        val cleanText = stepLabels[index].replaceFirst(Regex("^\\[[^]]*]"), marker)
        stepLabels[index] = cleanText
        binding.tvLoadingStepsList.text = stepLabels.joinToString("\n")
    }

    private fun updateLoadingStatus(text: String) {
        binding.tvLoadingStep.text = text
    }

    private fun showError(category: String, summary: String) {
        launchInProgress = false
        lastErrorText = summary
        persistCrashReport(category, summary)
        binding.loadingOverlay.visibility = View.GONE
        binding.touchControlsOverlay.visibility = View.GONE
        binding.runningTopBar.visibility = View.GONE
        binding.errorOverlay.visibility = View.VISIBLE
        binding.tvErrorCategory.text = category
        binding.tvErrorSummary.text = summary
        binding.tvErrorLog.text = logBuffer.toString().ifBlank { summary }
    }

    private fun appendLogLine(line: String) {
        logBuffer.append(line).append('\n')
        if (logBuffer.length > 64_000) {
            logBuffer.delete(0, logBuffer.length - 48_000)
        }
        val snapshot = logBuffer.toString()
        binding.tvLiveLogs.text = snapshot
        binding.tvErrorLog.text = snapshot
        binding.logScrollView.post {
            binding.logScrollView.fullScroll(View.FOCUS_DOWN)
        }
    }

    private fun classifyError(raw: String): String {
        val t = raw.lowercase()
        return when {
            t.contains("jvm_already_created") || t.contains("sudah pernah dibuat") -> "JavaVM Already Created"
            t.contains("outofmemoryerror") || t.contains("out of memory") -> "Out of Memory"
            t.contains("entitlement") || t.contains("auth") || t.contains("account") || t.contains("oauth") -> "Authentication Error"
            t.contains("egl") || t.contains("opengl") || t.contains("renderer") || t.contains("gles") || t.contains("surface") -> "OpenGL Initialization Error"
            t.contains("unsatisfiedlinkerror") || t.contains("dlopen") || t.contains("native") -> "Native Loading Error"
            t.contains("missing") || t.contains("classnotfoundexception") || t.contains("noclassdeffounderror") || t.contains("library") || t.contains("jar") -> "Missing Libraries"
            t.contains("libjvm") || t.contains("java runtime") || t.contains("openjdk") || t.contains("jni_createjavavm") -> "Java Runtime Error"
            else -> "Minecraft Crash"
        }
    }

    private fun joinJsonArray(arr: JSONArray): String {
        val parts = mutableListOf<String>()
        for (i in 0 until arr.length()) {
            val s = arr.optString(i, "")
            if (s.isNotBlank()) parts.add(s)
        }
        return parts.joinToString("\n")
    }

    private fun hasJvmEverBeenCreated(): Boolean {
        if (jvmCreatedInProcess) return true
        if (!NativeBridge.isJavaEngineReady()) return false
        val statusObj = runCatching { JSONObject(NativeBridge.safeGetProcessStatus()) }.getOrNull() ?: return false
        val ever = statusObj.optBoolean("jvmEverCreated", false) || statusObj.optBoolean("jvmAlive", false)
        if (ever) jvmCreatedInProcess = true
        return ever
    }

    private fun persistCrashReport(category: String, summary: String) {
        runCatching {
            val app = application as NexoraApplication
            val logsDir = File(app.storageManager.internalDataDir, "logs")
            if (!logsDir.exists()) logsDir.mkdirs()
            val payload = JSONObject()
                .put("timestampMs", System.currentTimeMillis())
                .put("pid", Process.myPid())
                .put("exitCode", lastExitCode)
                .put("category", category)
                .put("summary", summary)
                .put("jvmEverCreated", jvmCreatedInProcess)
                .put("instanceId", intent.getStringExtra(EXTRA_INSTANCE_ID).orEmpty())
                .put("runtimeId", intent.getStringExtra(EXTRA_RUNTIME_ID).orEmpty())
                .put("rendererId", intent.getStringExtra(EXTRA_RENDERER_ID).orEmpty())
            File(logsDir, "last_crash.json").writeText(payload.toString(2))
            File(logsDir, "last_crash.log").writeText(logBuffer.toString().ifBlank { summary })
        }
    }

    private fun requestFreshGameProcessRetry(reason: String, respawnCount: Int) {
        if (retryRequested) return
        retryRequested = true
        launchInProgress = false
        terminateProcessOnFinish = true
        InputBridge.releaseAll()
        pollJob?.cancel()
        launchJob?.cancel()
        appendLogLine("[RETRY] $reason (oldPid=${Process.myPid()}, respawnCount=$respawnCount)")

        val retryData = Intent().apply {
            putExtra(EXTRA_INSTANCE_ID, intent.getStringExtra(EXTRA_INSTANCE_ID).orEmpty())
            putExtra(EXTRA_ACCOUNT_UUID, intent.getStringExtra(EXTRA_ACCOUNT_UUID))
            putExtra(EXTRA_RUNTIME_ID, intent.getStringExtra(EXTRA_RUNTIME_ID))
            putExtra(EXTRA_RENDERER_ID, intent.getStringExtra(EXTRA_RENDERER_ID))
            putExtra(EXTRA_REQUIRE_OFFICIAL, intent.getBooleanExtra(EXTRA_REQUIRE_OFFICIAL, false))
            putExtra(EXTRA_ALLOW_JAVA25, intent.getBooleanExtra(EXTRA_ALLOW_JAVA25, false))
            putExtra(EXTRA_RESPAWN_COUNT, respawnCount)
            putExtra(EXTRA_PREVIOUS_PID, Process.myPid())
        }
        setResult(RESULT_RETRY, retryData)
        if (NativeBridge.isJavaEngineReady()) {
            runCatching { launchManager.stopGracefully() }
        }
        finish()
        scheduleProcessTermination(PROCESS_KILL_DELAY_MS)
    }

    @Volatile private var killScheduled = false

    private fun scheduleProcessTermination(delayMs: Long) {
        if (killScheduled) return
        killScheduled = true
        Handler(Looper.getMainLooper()).postDelayed({
            if (NativeBridge.isJavaEngineReady()) {
                runCatching { launchManager.forceStop() }
            }
            Process.killProcess(Process.myPid())
        }, delayMs)
    }

    private fun stopAndExit() {
        InputBridge.releaseAll()
        pollJob?.cancel()
        launchJob?.cancel()
        val shouldKillProcess = hasJvmEverBeenCreated() || terminateProcessOnFinish
        terminateProcessOnFinish = shouldKillProcess
        var waitedForGraceful = false
        if (NativeBridge.isJavaEngineReady()) {
            val stoppedGracefully = launchManager.stopGracefully()
            if (!stoppedGracefully) {
                launchManager.forceStop()
            } else {
                waitedForGraceful = true
            }
        }
        finish()
        if (shouldKillProcess) {
            scheduleProcessTermination(if (waitedForGraceful) 1500L else PROCESS_KILL_DELAY_MS)
        }
    }

    override fun onDestroy() {
        InputBridge.releaseAll()
        pollJob?.cancel()
        launchJob?.cancel()
        if (surfaceAttached) {
            surfaceAttached = false
            NativeBridge.safeDetachSurface()
        }
        val shouldKill = isFinishing && (terminateProcessOnFinish || jvmCreatedInProcess)
        super.onDestroy()
        if (shouldKill) {
            scheduleProcessTermination(PROCESS_KILL_DELAY_MS)
        }
    }
}
