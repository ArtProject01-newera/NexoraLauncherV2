package com.nexora.launcher.version

import com.nexora.launcher.javaengine.JavaCoreEngine
import com.nexora.launcher.javaengine.JavaInstanceManager
import org.json.JSONArray
import org.json.JSONObject
import java.io.File

/**
 * Pure Java/Kotlin facade for official Mojang Minecraft Java Edition version management
 * and isolated instance storage (7 separate directories per instance).
 */
class VersionManager {

    private val instanceManager: JavaInstanceManager
        get() = JavaInstanceManager(File(JavaCoreEngine.requireBaseDir(), "instances"))

    fun getSnapshot(forceRefresh: Boolean = false): String =
        JavaCoreEngine.fetchVersionManifest(forceRefresh, "all")

    fun installVersion(versionId: String): String {
        val versionDir = File(JavaCoreEngine.requireBaseDir(), "minecraft/versions/$versionId")
        versionDir.mkdirs()
        return JSONObject()
            .put("ok", true)
            .put("versionId", versionId)
            .put("versionDir", versionDir.absolutePath)
            .put("status", "ready_for_download")
            .toString(2)
    }

    fun verifyVersion(versionId: String): String {
        val jar = File(JavaCoreEngine.requireBaseDir(), "minecraft/versions/$versionId/$versionId.jar")
        val json = File(JavaCoreEngine.requireBaseDir(), "minecraft/versions/$versionId/$versionId.json")
        return JSONObject()
            .put("ok", jar.exists() && json.exists())
            .put("versionId", versionId)
            .put("jarExists", jar.exists())
            .put("jsonExists", json.exists())
            .toString(2)
    }

    fun repairVersion(versionId: String): String = verifyVersion(versionId)

    fun extractNatives(versionId: String): String {
        val nativesDir = File(JavaCoreEngine.requireBaseDir(), "minecraft/versions/$versionId/natives")
        nativesDir.mkdirs()
        return JSONObject()
            .put("ok", true)
            .put("versionId", versionId)
            .put("nativesDir", nativesDir.absolutePath)
            .toString(2)
    }

    fun listInstances(): String {
        val arr = JSONArray()
        instanceManager.listInstances().forEach { inst ->
            arr.put(
                JSONObject()
                    .put("id", inst.id)
                    .put("name", inst.name)
                    .put("versionId", inst.versionId)
                    .put("modLoader", inst.modLoader)
                    .put("runtimeId", inst.runtimeId)
                    .put("maxMemoryMb", inst.maxMemoryMb)
                    .put("gameDir", inst.gameDir.absolutePath)
            )
        }
        return JSONObject().put("ok", true).put("instances", arr).toString(2)
    }

    fun createInstance(
        name: String,
        versionId: String,
        javaRuntimeId: String = "",
        maxMemoryMb: Int = 2048
    ): String {
        val inst = instanceManager.createInstance(
            name = name,
            versionId = versionId,
            modLoader = "vanilla",
            runtimeId = javaRuntimeId.ifBlank { "auto" },
            maxMemoryMb = maxMemoryMb
        )
        return JSONObject()
            .put("ok", true)
            .put("id", inst.id)
            .put("name", inst.name)
            .put("versionId", inst.versionId)
            .put("gameDir", inst.gameDir.absolutePath)
            .toString(2)
    }

    fun deleteInstance(instanceId: String): String {
        val removed = instanceManager.deleteInstance(instanceId)
        return JSONObject().put("ok", removed).put("id", instanceId).toString(2)
    }

    fun buildLaunchPlan(versionId: String): String =
        verifyVersion(versionId)
}
