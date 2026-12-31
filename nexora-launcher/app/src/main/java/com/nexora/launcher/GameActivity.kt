package com.nexora.launcher

import android.annotation.SuppressLint
import android.content.Context
import android.content.Intent
import android.content.pm.ActivityInfo
import android.content.res.Configuration
import android.os.Bundle
import android.view.KeyEvent
import android.view.MotionEvent
import android.view.SurfaceHolder
import android.view.View
import android.widget.Button
import androidx.appcompat.app.AppCompatActivity
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import androidx.lifecycle.lifecycleScope
import com.nexora.launcher.bridge.NativeBridge
import com.nexora.launcher.databinding.ActivityGameBinding
import com.nexora.launcher.input.InputBridge
import com.nexora.launcher.javaengine.JavaGameLaunchManager
import com.nexora.launcher.javaengine.JavaInstanceManager
import com.nexora.launcher.javaengine.JavaRuntimeManager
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
            allowExperimentalJava25: Boolean = false
        ): Intent = Intent(context, GameActivity::class.java).apply {
            putExtra(EXTRA_INSTANCE_ID, instanceId)
            putExtra(EXTRA_ACCOUNT_UUID, accountUuid)
            putExtra(EXTRA_RUNTIME_ID, runtimeId)
            putExtra(EXTRA_RENDERER_ID, rendererId)
            putExtra(EXTRA_REQUIRE_OFFICIAL, requiresOfficialEntitlement)
            putExtra(EXTRA_ALLOW_JAVA25, allowExperimentalJava25)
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

    private var launchJob: Job? = null
    private var pollJob: Job? = null
    private var lastLookX = Float.NaN
    private var lastLookY = Float.NaN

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

    override fun onCreate(savedInstanceState: Bundle?) {
        requestedOrientation = ActivityInfo.SCREEN_ORIENTATION_LANDSCAPE
        super.onCreate(savedInstanceState)
        enableImmersiveFullscreen()

        val app = application as NexoraApplication
        val baseDir = app.storageManager.baseDir
        launchManager = JavaGameLaunchManager(
            minecraftRoot = File(baseDir, "minecraft"),
            runtimeManager = JavaRuntimeManager(File(baseDir, "runtime")),
            instanceManager = JavaInstanceManager(File(baseDir, "instances"))
        )

        binding = ActivityGameBinding.inflate(layoutInflater)
        setContentView(binding.root)

        // Ensure virtual touch controls are hidden until the JVM is actually running.
        binding.touchControlsOverlay.visibility = View.GONE
        binding.runningTopBar.visibility = View.GONE

        restoreControlPositions()
        setupSurfaceAndControls()
        startNineStepLaunch()
    }

    override fun onResume() {
        super.onResume()
        if (requestedOrientation != ActivityInfo.SCREEN_ORIENTATION_LANDSCAPE) {
            requestedOrientation = ActivityInfo.SCREEN_ORIENTATION_LANDSCAPE
        }
        enableImmersiveFullscreen()
    }

    override fun onConfigurationChanged(newConfig: Configuration) {
        super.onConfigurationChanged(newConfig)
        if (requestedOrientation != ActivityInfo.SCREEN_ORIENTATION_LANDSCAPE) {
            requestedOrientation = ActivityInfo.SCREEN_ORIENTATION_LANDSCAPE
        }
        enableImmersiveFullscreen()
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
            binding.errorOverlay.visibility = View.GONE
            binding.logDrawer.visibility = View.GONE
            logBuffer.clear()
            binding.tvLiveLogs.text = ""
            startNineStepLaunch()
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

    override fun surfaceCreated(holder: SurfaceHolder) {
        val frame = holder.surfaceFrame
        surfaceWidth = frame.width().coerceAtLeast(320)
        surfaceHeight = frame.height().coerceAtLeast(240)
        if (NativeBridge.isJavaEngineReady()) {
            surfaceAttached = NativeBridge.nativeAttachSurface(
                holder.surface,
                surfaceWidth,
                surfaceHeight
            )
            appendLogLine(
                if (surfaceAttached) {
                    "[EGL] SurfaceView attached (${surfaceWidth}x${surfaceHeight})"
                } else {
                    "[OPENGL_INIT_ERROR] NativeBridge.nativeAttachSurface returned false"
                }
            )
        }
    }

    override fun surfaceChanged(holder: SurfaceHolder, format: Int, width: Int, height: Int) {
        surfaceWidth = width.coerceAtLeast(320)
        surfaceHeight = height.coerceAtLeast(240)
        if (NativeBridge.isJavaEngineReady() && surfaceAttached) {
            NativeBridge.nativeResizeSurface(surfaceWidth, surfaceHeight)
        }
    }

    override fun surfaceDestroyed(holder: SurfaceHolder) {
        surfaceAttached = false
        if (NativeBridge.isJavaEngineReady()) {
            NativeBridge.nativeDetachSurface()
        }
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
        launchJob?.cancel()
        pollJob?.cancel()
        gameRunning = false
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

        launchJob = lifecycleScope.launch {
            if (!NativeBridge.isJavaEngineReady()) {
                markStep(0, "FAIL")
                showError(
                    "Native Loading Error",
                    "Native libraries failed to load: ${NativeBridge.loadError ?: "unknown error"}"
                )
                return@launch
            }
            if (instanceId.isBlank()) {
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
                markStep(0, "FAIL")
                showError("Minecraft Crash", "Preflight JSON failed: $preflightRaw")
                return@launch
            }

            val report = preflightObj.getJSONObject("data")
            val blocking = report.optJSONArray("blocking_reasons") ?: JSONArray()
            if (!report.optBoolean("ready_to_launch", false)) {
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

            // Step 5: verify graphics surface / OpenGL ES readiness
            updateLoadingStatus("Waiting for EGL / OpenGL ES surface...")
            var waitCount = 0
            while (!surfaceAttached && waitCount < 40) {
                delay(50)
                waitCount++
            }
            if (!surfaceAttached) {
                markStep(4, "FAIL")
                showError(
                    "OpenGL Initialization Error",
                    "SurfaceView EGL window was not attached before launching JVM."
                )
                return@launch
            }
            markStep(4, "OK")

            // Step 6: Launch real Minecraft Java Main Class via libjvm.so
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
            appendLogLine("[LAUNCH] $launchResult")

            val launchObj = runCatching { JSONObject(launchResult) }.getOrNull()
            if (launchObj == null || !launchObj.optBoolean("ok", false)) {
                markStep(5, "FAIL")
                val errText = launchObj?.optString("error", launchResult) ?: launchResult
                showError(classifyError(errText), errText)
                return@launch
            }
            markStep(5, "OK")
            markStep(6, "RUN")
            updateLoadingStatus("Minecraft JVM started — waiting for real window & logs...")
            startProcessPolling()
        }
    }

    private fun startProcessPolling() {
        pollJob?.cancel()
        pollJob = lifecycleScope.launch {
            while (isActive) {
                val (statusRaw, logsRaw) = withContext(Dispatchers.IO) {
                    launchManager.getStatus() to launchManager.pollNewLogs()
                }
                val logObj = runCatching { JSONObject(logsRaw) }.getOrNull()
                val chunk = logObj?.optString("logs", "").orEmpty()
                if (chunk.isNotBlank()) {
                    appendLogLine(chunk.trimEnd())
                    if (chunk.contains("Setting user:") || chunk.contains("OpenAL initialized") || chunk.contains("Created:") || chunk.contains("Sound engine started")) {
                        markStep(6, "OK")
                        markStep(7, "OK")
                    }
                }

                val statusObj = runCatching { JSONObject(statusRaw) }.getOrNull()
                val procState = statusObj?.optString("state", "idle").orEmpty()
                val lastErr = statusObj?.optString("lastError", "").orEmpty()
                val crashReason = statusObj?.optString("crashReason", "").orEmpty()

                when (procState) {
                    "running" -> {
                        if (!gameRunning) {
                            gameRunning = true
                            markStep(6, "OK")
                            markStep(8, "OK")
                            binding.loadingOverlay.visibility = View.GONE
                            binding.errorOverlay.visibility = View.GONE
                            binding.runningTopBar.visibility = View.VISIBLE
                            binding.touchControlsOverlay.visibility =
                                if (controlsVisible) View.VISIBLE else View.GONE
                        }
                    }
                    "crashed" -> {
                        gameRunning = false
                        binding.touchControlsOverlay.visibility = View.GONE
                        binding.runningTopBar.visibility = View.GONE
                        val detail = crashReason.ifBlank { lastErr.ifBlank { "Minecraft JVM process crashed." } }
                        showError(classifyError(detail), detail)
                        break
                    }
                    "exited" -> {
                        gameRunning = false
                        binding.touchControlsOverlay.visibility = View.GONE
                        binding.runningTopBar.visibility = View.GONE
                        val exitCode = statusObj?.optInt("exitCode", 0) ?: 0
                        if (exitCode != 0) {
                            val detail = lastErr.ifBlank { "Process exited with code $exitCode" }
                            showError(classifyError(detail), detail)
                        } else {
                            finish()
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

    private fun stopAndExit() {
        pollJob?.cancel()
        launchJob?.cancel()
        if (NativeBridge.isJavaEngineReady()) {
            launchManager.stopGracefully()
            launchManager.forceStop()
        }
        finish()
    }

    override fun onDestroy() {
        pollJob?.cancel()
        launchJob?.cancel()
        if (surfaceAttached && NativeBridge.isJavaEngineReady()) {
            NativeBridge.nativeDetachSurface()
        }
        super.onDestroy()
    }
}
