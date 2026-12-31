package com.nexora.launcher.launch

import com.nexora.launcher.bridge.NativeBridge
import com.nexora.launcher.javaengine.JavaCoreEngine
import com.nexora.launcher.javaengine.JavaGameLaunchManager
import com.nexora.launcher.javaengine.JavaInstanceManager
import com.nexora.launcher.javaengine.JavaRuntimeManager
import org.json.JSONObject
import java.io.File

/**
 * Pure Java/Kotlin GameLaunchManager delegating directly to JavaGameLaunchManager
 * and the C++ libnexora_renderer.so JVM host.
 */
class GameLaunchManager {
    private val engine: JavaGameLaunchManager
        get() {
            val base = JavaCoreEngine.requireBaseDir()
            val internalDir = JavaCoreEngine.requireInternalDir()
            return JavaGameLaunchManager(
                minecraftRoot = File(base, ".minecraft"),
                runtimeManager = JavaRuntimeManager.forRuntimeRoot(JavaCoreEngine.runtimeRootDir()),
                instanceManager = JavaInstanceManager(File(internalDir, "instances"))
            )
        }

    fun buildPreflight(
        instanceId: String,
        accountUuid: String? = null,
        rendererId: String? = null,
        runtimeId: String? = null,
        width: Int = 1280,
        height: Int = 720,
        extraJvmArgs: String = "",
        requiresOfficialEntitlement: Boolean = false,
        allowExperimentalJava25: Boolean = false
    ): String = engine.buildPreflight(
        instanceId = instanceId,
        accountUuid = accountUuid,
        rendererId = rendererId,
        runtimeId = runtimeId,
        width = width,
        height = height,
        extraJvmArgs = extraJvmArgs,
        requiresOfficialEntitlement = requiresOfficialEntitlement,
        allowExperimentalJava25 = allowExperimentalJava25
    )

    fun launchInstance(
        instanceId: String,
        accountUuid: String? = null,
        rendererId: String? = null,
        runtimeId: String? = null,
        width: Int = 1280,
        height: Int = 720,
        extraJvmArgs: String = "",
        requiresOfficialEntitlement: Boolean = false,
        allowExperimentalJava25: Boolean = false
    ): String = engine.launchInstance(
        instanceId = instanceId,
        accountUuid = accountUuid,
        rendererId = rendererId,
        runtimeId = runtimeId,
        width = width,
        height = height,
        extraJvmArgs = extraJvmArgs,
        requiresOfficialEntitlement = requiresOfficialEntitlement,
        allowExperimentalJava25 = allowExperimentalJava25
    )

    fun stopGracefully(): Boolean = NativeBridge.safeStopMinecraft()

    fun forceStop(): Boolean = NativeBridge.safeForceStopMinecraft()

    fun getStatus(): String = NativeBridge.safeGetProcessStatus()

    fun pollNewLogs(): String = engine.pollNewLogs()

    fun scanLatestCrashReport(gameDir: String): String {
        val dir = File(gameDir, "crash-reports")
        val latest = dir.listFiles { f -> f.isFile && f.extension == "txt" }
            ?.maxByOrNull { it.lastModified() }
            ?: return JSONObject().put("ok", false).put("found", false).toString()
        return JSONObject()
            .put("ok", true)
            .put("found", true)
            .put("fileName", latest.name)
            .put("content", latest.readText(Charsets.UTF_8).take(8192))
            .toString()
    }
}
