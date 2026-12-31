package com.nexora.launcher.version

import com.nexora.launcher.javaengine.JavaCoreEngine
import com.nexora.launcher.javaengine.JavaInstanceManager
import com.nexora.launcher.javaengine.MinecraftDownloadEngine
import org.json.JSONArray
import org.json.JSONObject
import java.io.File

/**
 * Pure Java/Kotlin facade for official Mojang Minecraft Java Edition version management,
 * delegated to [MinecraftDownloadEngine], plus isolated instance storage.
 */
class VersionManager {

    private val instanceManager: JavaInstanceManager
        get() = JavaInstanceManager(File(JavaCoreEngine.requireBaseDir(), "instances"))

    private val downloadEngine: MinecraftDownloadEngine
        get() = MinecraftDownloadEngine(
            minecraftRoot = File(JavaCoreEngine.requireBaseDir(), "minecraft"),
            cacheRoot = JavaCoreEngine.requireCacheDir()
        )

    fun getSnapshot(forceRefresh: Boolean = false): String =
        downloadEngine.fetchManifest(forceRefresh).toString()

    fun installVersion(versionId: String): String =
        downloadEngine.installVersion(
            versionId = versionId,
            abi = JavaCoreEngine.targetAbi(),
            assetScope = "full"
        ).toString(2)

    fun verifyVersion(versionId: String): String =
        downloadEngine.verifyVersion(
            versionId = versionId,
            abi = JavaCoreEngine.targetAbi()
        ).toString(2)

    fun repairVersion(versionId: String): String =
        downloadEngine.installVersion(
            versionId = versionId,
            abi = JavaCoreEngine.targetAbi(),
            assetScope = "full"
        ).toString(2)

    fun extractNatives(versionId: String): String =
        downloadEngine.extractNativesOnly(
            versionId = versionId,
            abi = JavaCoreEngine.targetAbi()
        ).toString(2)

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
