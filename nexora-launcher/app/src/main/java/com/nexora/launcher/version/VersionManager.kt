package com.nexora.launcher.version

import com.nexora.launcher.javaengine.JavaCoreEngine
import com.nexora.launcher.javaengine.JavaInstanceManager
import com.nexora.launcher.javaengine.MinecraftDownloadEngine
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.util.Locale

/**
 * Pure Java/Kotlin facade for official Mojang Minecraft Java Edition version management,
 * delegated to [MinecraftDownloadEngine], plus multi-version tracking, default version
 * selection, safe deletion, and isolated instance storage.
 */
class VersionManager {

    private val minecraftRoot: File
        get() = File(JavaCoreEngine.requireBaseDir(), ".minecraft")

    private val versionsDir: File
        get() = File(minecraftRoot, "versions")

    private val activeVersionFile: File
        get() = File(minecraftRoot, "active_version.json")

    private val instanceManager: JavaInstanceManager
        get() = JavaInstanceManager(File(JavaCoreEngine.requireInternalDir(), "instances"))

    private val downloadEngine: MinecraftDownloadEngine
        get() = MinecraftDownloadEngine(
            minecraftRoot = minecraftRoot,
            cacheRoot = JavaCoreEngine.requireCacheDir()
        )

    /**
     * Returns official Mojang manifest snapshot enriched with category counts,
     * installed versions, and the current default version ID.
     */
    fun getSnapshot(forceRefresh: Boolean = false): String =
        getVersionCatalog(typeFilter = "all", query = "", forceRefresh = forceRefresh)

    fun getVersionCatalog(
        typeFilter: String = "all",
        query: String = "",
        forceRefresh: Boolean = false,
        sort: String = "newest"
    ): String {
        val manifest = downloadEngine.fetchManifest(forceRefresh)
        val versions = manifest.optJSONArray("versions") ?: JSONArray()
        val installedList = readInstalledRecords()
        val installedIds = installedList.map { it.optString("versionId") }.toSet()
        val defaultId = getDefaultVersionId()

        var releaseCount = 0
        var snapshotCount = 0
        var oldBetaCount = 0
        var oldAlphaCount = 0
        var otherCount = 0

        val normalizedFilter = typeFilter.trim().lowercase(Locale.US)
        val normalizedQuery = query.trim().lowercase(Locale.US)
        val filteredList = mutableListOf<JSONObject>()

        for (i in 0 until versions.length()) {
            val item = versions.optJSONObject(i) ?: continue
            val id = item.optString("id")
            val type = item.optString("type").lowercase(Locale.US)
            when (type) {
                "release" -> releaseCount++
                "snapshot" -> snapshotCount++
                "old_beta" -> oldBetaCount++
                "old_alpha" -> oldAlphaCount++
                else -> otherCount++
            }
            val matchesType = when (normalizedFilter) {
                "", "all" -> true
                "installed" -> installedIds.contains(id)
                "other" -> type != "release" && type != "snapshot"
                else -> type == normalizedFilter
            }
            val matchesQuery = normalizedQuery.isEmpty() ||
                id.lowercase(Locale.US).contains(normalizedQuery) ||
                type.contains(normalizedQuery)
            if (matchesType && matchesQuery) {
                val enriched = JSONObject(item.toString())
                enriched.put("installed", installedIds.contains(id))
                val javaReq = com.nexora.launcher.javaengine.LoaderCatalogClient.inferJavaReqForMc(id, minecraftRoot)
                enriched.put("requiredJavaMajor", javaReq.major)
                filteredList.add(enriched)
            }
        }
        val sortedList = if (sort.equals("oldest", ignoreCase = true)) {
            filteredList.sortedBy { it.optString("releaseTime", "") }
        } else {
            filteredList.sortedByDescending { it.optString("releaseTime", "") }
        }
        val filtered = JSONArray().apply { sortedList.forEach { put(it) } }

        val counts = JSONObject()
            .put("all", versions.length())
            .put("release", releaseCount)
            .put("snapshot", snapshotCount)
            .put("old_beta", oldBetaCount)
            .put("old_alpha", oldAlphaCount)
            .put("other", otherCount)
            .put("installed", installedList.size)

        return JSONObject()
            .put("ok", true)
            .put("source", MinecraftDownloadEngine.MOJANG_MANIFEST_URL)
            .put("latest", manifest.optJSONObject("latest") ?: JSONObject())
            .put("counts", counts)
            .put("sort", if (sort.equals("oldest", ignoreCase = true)) "oldest" else "newest")
            .put("versions", filtered)
            .put("installedVersions", JSONArray(installedList))
            .put("activeVersionId", defaultId ?: JSONObject.NULL)
            .toString(2)
    }

    private fun readInstalledRecords(): List<JSONObject> {
        if (!versionsDir.exists()) return emptyList()
        val results = mutableListOf<JSONObject>()
        versionsDir.listFiles()?.forEach { dir ->
            if (!dir.isDirectory) return@forEach
            val manifestFile = File(dir, "install-manifest.json")
            if (!manifestFile.exists()) return@forEach
            val rec = runCatching { JSONObject(manifestFile.readText(Charsets.UTF_8)) }.getOrNull() ?: return@forEach
            val versionId = rec.optString("versionId", dir.name)
            val jsonOk = File(dir, "$versionId.json").exists()
            val jarFile = File(dir, "$versionId.jar")
            val expectedSize = rec.optLong("clientJarSize", 0L)
            val jarOk = jarFile.exists() && jarFile.length() > 0L && (expectedSize <= 0L || jarFile.length() == expectedSize)
            val status = when {
                !jsonOk && !jarFile.exists() -> "missing"
                !jsonOk || !jarOk -> "corrupted"
                rec.optString("assetScope") == "core" -> "partial"
                (rec.optJSONArray("corruptedFiles")?.length() ?: 0) > 0 -> "corrupted"
                else -> rec.optString("integrityStatus", "installed")
            }
            rec.put("integrityStatus", status)
            rec.put("readyToLaunch", status == "installed")
            results.add(rec)
        }
        return results.sortedByDescending { it.optLong("lastVerifiedAt", 0L) }
    }

    fun listInstalledVersions(): String = JSONObject()
        .put("ok", true)
        .put("activeVersionId", getDefaultVersionId() ?: JSONObject.NULL)
        .put("installed", JSONArray(readInstalledRecords()))
        .toString(2)

    fun getDefaultVersionId(): String? {
        if (!activeVersionFile.exists()) return null
        return runCatching {
            JSONObject(activeVersionFile.readText(Charsets.UTF_8)).optString("versionId").takeIf { it.isNotBlank() }
        }.getOrNull()
    }

    fun setDefaultVersion(versionId: String): String {
        val safeId = MinecraftDownloadEngine.assertSafeVersionId(versionId)
        val match = readInstalledRecords().firstOrNull { it.optString("versionId") == safeId }
            ?: return JSONObject()
                .put("ok", false)
                .put("error", "Versi Minecraft $safeId belum terinstal.")
                .toString(2)
        val payload = JSONObject()
            .put("versionId", safeId)
            .put("updatedAt", System.currentTimeMillis())
        JavaCoreEngine.atomicWrite(activeVersionFile, payload.toString(2))
        return JSONObject()
            .put("ok", true)
            .put("activeVersionId", safeId)
            .put("version", match)
            .toString(2)
    }

    fun deleteVersion(versionId: String): String {
        val safeId = MinecraftDownloadEngine.assertSafeVersionId(versionId)
        downloadEngine.cancelActiveDownload()
        val versionDir = MinecraftDownloadEngine.resolveInside(versionsDir, safeId)
        var freedBytes = 0L
        var removed = false
        if (versionDir.exists()) {
            freedBytes = versionDir.walkTopDown().filter { it.isFile }.sumOf { it.length() }
            removed = versionDir.deleteRecursively()
        }
        if (getDefaultVersionId() == safeId) {
            val remaining = readInstalledRecords()
            val preferred = remaining.firstOrNull { it.optString("integrityStatus") == "installed" }
                ?: remaining.firstOrNull()
            if (preferred != null) {
                setDefaultVersion(preferred.optString("versionId"))
            } else if (activeVersionFile.exists()) {
                activeVersionFile.delete()
            }
        }
        return JSONObject()
            .put("ok", removed)
            .put("removed", removed)
            .put("versionId", safeId)
            .put("freedBytes", freedBytes)
            .put("activeVersionId", getDefaultVersionId() ?: JSONObject.NULL)
            .put("installed", JSONArray(readInstalledRecords()))
            .toString(2)
    }

    fun installVersion(versionId: String): String {
        val res = downloadEngine.installVersion(
            versionId = versionId,
            abi = JavaCoreEngine.targetAbi(),
            assetScope = "full"
        )
        if (res.optBoolean("ok", false) && getDefaultVersionId() == null) {
            setDefaultVersion(versionId)
        }
        return res.toString(2)
    }

    fun verifyVersion(versionId: String): String =
        downloadEngine.verifyVersion(
            versionId = versionId,
            abi = JavaCoreEngine.targetAbi()
        ).toString(2)

    fun repairVersion(versionId: String): String =
        downloadEngine.installVersion(
            versionId = versionId,
            abi = JavaCoreEngine.targetAbi(),
            assetScope = "full",
            forceReinstall = false
        ).toString(2)

    fun reinstallVersion(versionId: String): String =
        downloadEngine.installVersion(
            versionId = versionId,
            abi = JavaCoreEngine.targetAbi(),
            assetScope = "full",
            forceReinstall = true
        ).toString(2)

    fun getInstallHistory(): String {
        val items = readInstalledRecords().map { rec ->
            JSONObject()
                .put("versionId", rec.optString("versionId"))
                .put("type", rec.optString("type", "release"))
                .put("integrityStatus", rec.optString("integrityStatus", "installed"))
                .put("readyToLaunch", rec.optBoolean("readyToLaunch", false))
                .put("lastVerifiedAt", rec.optLong("lastVerifiedAt", 0L))
        }
        return JSONObject().put("ok", true).put("history", JSONArray(items)).toString(2)
    }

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
                    .put("modLoaderVersion", inst.modLoaderVersion ?: JSONObject.NULL)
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
        maxMemoryMb: Int = 2048,
        modLoader: String = "vanilla",
        modLoaderVersion: String? = null
    ): String {
        val inst = instanceManager.createInstance(
            name = name,
            versionId = versionId,
            modLoader = modLoader,
            modLoaderVersion = modLoaderVersion,
            runtimeId = javaRuntimeId.ifBlank { "auto" },
            maxMemoryMb = maxMemoryMb
        )
        return JSONObject()
            .put("ok", true)
            .put("id", inst.id)
            .put("name", inst.name)
            .put("versionId", inst.versionId)
            .put("modLoader", inst.modLoader)
            .put("modLoaderVersion", inst.modLoaderVersion ?: JSONObject.NULL)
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
