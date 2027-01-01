package com.nexora.launcher.input

import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.io.FileOutputStream
import java.io.IOException
import java.util.Locale

data class ControlButtonItem(
    val t: String,
    val x: Float,
    val y: Float,
    val w: Float,
    val h: Float,
    val id: String = "",
    val type: String = "button",
    val key: String = "",
    val glfwKeycode: Int = 0,
    val mouseButton: Int = -1,
    val scale: Float = 1.0f,
    val rotation: Float = 0f,
    val opacity: Float = 0.78f,
    val visible: Boolean = true,
    val locked: Boolean = false,
    val triggerMode: String = "hold"
) {
    fun toJson(): JSONObject = JSONObject()
        .put("t", t)
        .put("x", x.toDouble())
        .put("y", y.toDouble())
        .put("w", w.toDouble())
        .put("h", h.toDouble())
        .put("id", id)
        .put("type", type)
        .put("key", key.ifBlank { t })
        .put("glfwKeycode", glfwKeycode)
        .put("mouseButton", if (mouseButton >= 0) mouseButton else JSONObject.NULL)
        .put("scale", scale.toDouble())
        .put("rotation", rotation.toDouble())
        .put("opacity", opacity.toDouble())
        .put("visible", visible)
        .put("locked", locked)
        .put("triggerMode", triggerMode)
}

data class ControlLayer(
    val n: String,
    val v: Int,
    val i: MutableList<ControlButtonItem>,
    val id: String = "",
    val locked: Boolean = false,
    val opacity: Float = 1.0f
) {
    fun toJson(): JSONObject {
        val items = JSONArray()
        for (btn in i) {
            items.put(btn.toJson())
        }
        return JSONObject()
            .put("id", id.ifBlank { n.lowercase(Locale.US).replace(Regex("[^a-z0-9_-]+"), "-") })
            .put("n", n)
            .put("name", n)
            .put("v", v)
            .put("visible", v != 0)
            .put("locked", locked)
            .put("opacity", opacity.toDouble())
            .put("i", items)
    }

    fun deepCopy(): ControlLayer = ControlLayer(
        n = n,
        v = v,
        i = i.map { it.copy() }.toMutableList(),
        id = id,
        locked = locked,
        opacity = opacity
    )
}

data class ControlLayout(
    val n: String,
    val by: String,
    val v: String,
    val d: String,
    val layers: MutableList<ControlLayer>,
    val id: String = ""
) {
    fun toJson(): JSONObject {
        val layerArr = JSONArray()
        val controlsArr = JSONArray()
        layers.forEachIndexed { idx, layer ->
            val layerId = layer.id.ifBlank { layer.n.lowercase(Locale.US).replace(Regex("[^a-z0-9_-]+"), "-") }
            layerArr.put(layer.toJson().put("order", idx))
            for ((bIdx, btn) in layer.i.withIndex()) {
                val safeW = (btn.w / 100f).coerceIn(0.03f, 0.6f)
                val safeH = (btn.h / 100f).coerceIn(0.05f, 0.5f)
                controlsArr.put(
                    JSONObject()
                        .put("id", btn.id.ifBlank { "ctrl_${layerId}_$bIdx" })
                        .put("name", btn.t)
                        .put("label", btn.t)
                        .put("key", btn.key.ifBlank { btn.t })
                        .put("type", btn.type)
                        .put("layerId", layerId)
                        .put("glfwKeycode", btn.glfwKeycode)
                        .put("mouseButton", if (btn.mouseButton >= 0) btn.mouseButton else JSONObject.NULL)
                        .put("x", ((btn.x + btn.w / 2f) / 100f).coerceIn(0f, 1f).toDouble())
                        .put("y", ((btn.y + btn.h / 2f) / 100f).coerceIn(0f, 1f).toDouble())
                        .put("width", safeW.toDouble())
                        .put("height", safeH.toDouble())
                        .put("scale", btn.scale.toDouble())
                        .put("rotation", btn.rotation.toDouble())
                        .put("opacity", btn.opacity.toDouble())
                        .put("visible", btn.visible)
                        .put("locked", btn.locked)
                        .put("triggerMode", btn.triggerMode)
                )
            }
        }
        val safeId = id.ifBlank { n.lowercase(Locale.US).replace(Regex("[^a-z0-9_-]+"), "-").ifBlank { "default" } }
        return JSONObject()
            .put("id", safeId)
            .put("layoutName", n)
            .put("version", 1)
            .put("n", n)
            .put("by", by)
            .put("v", v)
            .put("d", d)
            .put("layers", layerArr)
            .put("controls", controlsArr)
    }

    fun deepCopy(newName: String = n): ControlLayout = ControlLayout(
        n = newName,
        by = by,
        v = v,
        d = d,
        layers = layers.map { it.deepCopy() }.toMutableList(),
        id = if (newName == n) id else ""
    )

    fun totalButtons(): Int = layers.sumOf { it.i.size }
}

data class ControlLayoutStore(
    val layouts: MutableList<ControlLayout>,
    val activeIndex: Int
) {
    val safeActiveIndex: Int
        get() = if (layouts.isEmpty()) 0 else activeIndex.coerceIn(0, layouts.lastIndex)

    val activeLayout: ControlLayout
        get() = layouts.getOrNull(safeActiveIndex) ?: ControlLayoutManager.createDefaultLayout()
}

sealed class ControlAction {
    data class Key(val glfwKeyCode: Int) : ControlAction()
    data class Mouse(val glfwButton: Int) : ControlAction()
    object ToggleGui : ControlAction()
    object ToggleIme : ControlAction()
}

/**
 * Persists and manages touch control layouts under `control_layouts/layouts_index.json`
 * using the same JSON schema as Xora Launcher's web Control Layout Editor so layouts can
 * be created, edited, imported, exported, and applied live inside `GameActivity`.
 *
 * Intentionally avoids colliding with `control_layouts/default.json`, which stores
 * `JavaCoreEngine`'s input profile settings.
 */
object ControlLayoutManager {
    private const val STORE_FILE_NAME = "layouts_index.json"

    // GLFW key constants
    private const val GLFW_KEY_SPACE = 32
    private const val GLFW_KEY_1 = 49
    private const val GLFW_KEY_2 = 50
    private const val GLFW_KEY_3 = 51
    private const val GLFW_KEY_4 = 52
    private const val GLFW_KEY_5 = 53
    private const val GLFW_KEY_6 = 54
    private const val GLFW_KEY_7 = 55
    private const val GLFW_KEY_8 = 56
    private const val GLFW_KEY_9 = 57
    private const val GLFW_KEY_A = 65
    private const val GLFW_KEY_D = 68
    private const val GLFW_KEY_E = 69
    private const val GLFW_KEY_F = 70
    private const val GLFW_KEY_Q = 81
    private const val GLFW_KEY_S = 83
    private const val GLFW_KEY_T = 84
    private const val GLFW_KEY_W = 87
    private const val GLFW_KEY_ESCAPE = 256
    private const val GLFW_KEY_ENTER = 257
    private const val GLFW_KEY_TAB = 258
    private const val GLFW_KEY_F1 = 290
    private const val GLFW_KEY_F3 = 292
    private const val GLFW_KEY_F5 = 294
    private const val GLFW_KEY_LEFT_SHIFT = 340
    private const val GLFW_KEY_LEFT_CONTROL = 341
    private const val GLFW_KEY_LEFT_ALT = 342

    val AVAILABLE_KEY_PRESETS: List<String> = listOf(
        "W", "A", "S", "D", "Space", "Shift", "Ctrl", "Alt",
        "E", "Q", "F", "T", "Tab", "Esc", "Enter",
        "F1", "F3", "F5", "PRI", "SEC",
        "1", "2", "3", "4", "5", "6", "7", "8", "9",
        "IME", "GUI"
    )

    private fun storeFile(layoutsDir: File): File = File(layoutsDir, STORE_FILE_NAME)

    fun createDefaultLayers(): MutableList<ControlLayer> {
        val tabLabels = listOf("Esc", "F3", "F5", "Tab", "T", "IME")
        val tabItems = tabLabels.mapIndexed { k: Int, label: String ->
            ControlButtonItem(
                t = label,
                x = (k % 3) * 10.55f,
                y = (k / 3) * 11f,
                w = 10.4f,
                h = 10.9f
            )
        }.toMutableList()

        val moveGrid = listOf("◤", "▲", "◥", "◀", "", "▶", "◣", "▼", "◢")
        val moveItems = moveGrid.mapIndexedNotNull { k: Int, label: String ->
            if (label.isEmpty()) null
            else ControlButtonItem(
                t = label,
                x = 7.4f + (k % 3) * 6.35f,
                y = 46.5f + (k / 3) * 13.8f,
                w = 6.2f,
                h = 13.6f
            )
        }.toMutableList()

        return mutableListOf(
            ControlLayer(
                n = "gui",
                v = 1,
                i = mutableListOf(ControlButtonItem("GUI", 89.7f, 0f, 10.3f, 11f))
            ),
            ControlLayer(n = "tab", v = 1, i = tabItems),
            ControlLayer(
                n = "control",
                v = 1,
                i = mutableListOf(
                    ControlButtonItem("Ctrl", 7.4f, 27.6f, 11.8f, 11f),
                    ControlButtonItem("Alt", 19.6f, 27.6f, 11.8f, 11f),
                    ControlButtonItem("PRI", 68.5f, 47.2f, 9.7f, 13.8f),
                    ControlButtonItem("SEC", 78.4f, 47.2f, 9.7f, 13.8f),
                    ControlButtonItem("□", 68.5f, 61f, 9.7f, 13.8f),
                    ControlButtonItem("■", 78.4f, 61f, 9.7f, 13.8f),
                    ControlButtonItem("E", 69.3f, 88f, 5.4f, 12f)
                )
            ),
            ControlLayer(n = "layer2", v = 1, i = mutableListOf()),
            ControlLayer(n = "move", v = 1, i = moveItems)
        )
    }

    fun createDefaultLayout(): ControlLayout = ControlLayout(
        n = "default",
        by = "Xora Launcher",
        v = "1.0",
        d = "Layout kontrol sentuh bawaan (WASD, aksi, menu cepat, dan tombol GUI)",
        layers = createDefaultLayers()
    )

    private fun parseButton(obj: JSONObject?): ControlButtonItem? {
        if (obj == null) return null
        val t = obj.optString("t", obj.optString("label", "")).trim()
        if (t.isEmpty()) return null
        val x = obj.optDouble("x", Double.NaN).toFloat()
        val y = obj.optDouble("y", Double.NaN).toFloat()
        val w = obj.optDouble("w", Double.NaN).toFloat()
        val h = obj.optDouble("h", Double.NaN).toFloat()
        if (!x.isFinite() || !y.isFinite() || !w.isFinite() || !h.isFinite()) return null
        val safeW = w.coerceIn(3f, 60f)
        val safeH = h.coerceIn(5f, 50f)
        return ControlButtonItem(
            t = t,
            x = x.coerceIn(0f, 100f - safeW),
            y = y.coerceIn(0f, 100f - safeH),
            w = safeW,
            h = safeH,
            id = obj.optString("id", ""),
            type = obj.optString("type", "button"),
            key = obj.optString("key", t),
            glfwKeycode = obj.optInt("glfwKeycode", 0),
            mouseButton = if (obj.isNull("mouseButton")) -1 else obj.optInt("mouseButton", -1),
            scale = obj.optDouble("scale", 1.0).toFloat().coerceIn(0.4f, 2.5f),
            rotation = obj.optDouble("rotation", 0.0).toFloat().coerceIn(-180f, 180f),
            opacity = obj.optDouble("opacity", 0.78).toFloat().coerceIn(0.1f, 1.0f),
            visible = obj.optBoolean("visible", true),
            locked = obj.optBoolean("locked", false),
            triggerMode = obj.optString("triggerMode", "hold")
        )
    }

    private fun parseLayer(obj: JSONObject?): ControlLayer? {
        if (obj == null) return null
        val name = obj.optString("n", obj.optString("name", "")).trim()
        if (name.isEmpty()) return null
        val vis = if (obj.has("visible")) {
            if (obj.optBoolean("visible", true)) 1 else 0
        } else {
            if (obj.optInt("v", 1) == 0) 0 else 1
        }
        val rawItems = obj.optJSONArray("i") ?: JSONArray()
        val items = mutableListOf<ControlButtonItem>()
        for (idx in 0 until rawItems.length()) {
            parseButton(rawItems.optJSONObject(idx))?.let { items.add(it) }
        }
        return ControlLayer(
            n = name,
            v = vis,
            i = items,
            id = obj.optString("id", ""),
            locked = obj.optBoolean("locked", false),
            opacity = obj.optDouble("opacity", 1.0).toFloat().coerceIn(0.1f, 1.0f)
        )
    }

    fun parseLayoutObject(obj: JSONObject?): ControlLayout? {
        if (obj == null) return null

        // Support unified v2 schema: { layoutName, version: 1, controls: [...], layers?: [...] }
        val v2Controls = obj.optJSONArray("controls")
        val v2Name = obj.optString("layoutName", "").trim()
        if (v2Controls != null && v2Name.isNotEmpty()) {
            val layerMap = linkedMapOf<String, ControlLayer>()
            val rawLayers = obj.optJSONArray("layers")
            if (rawLayers != null) {
                for (idx in 0 until rawLayers.length()) {
                    val lObj = rawLayers.optJSONObject(idx) ?: continue
                    val lId = lObj.optString("id", "layer_$idx")
                    val lName = lObj.optString("name", lObj.optString("n", lId)).trim().ifBlank { lId }
                    val vis = if (lObj.optBoolean("visible", true)) 1 else 0
                    layerMap[lId] = ControlLayer(
                        n = lName,
                        v = vis,
                        i = mutableListOf(),
                        id = lId,
                        locked = lObj.optBoolean("locked", false),
                        opacity = lObj.optDouble("opacity", 1.0).toFloat().coerceIn(0.1f, 1.0f)
                    )
                }
            }
            if (layerMap.isEmpty()) {
                layerMap["control"] = ControlLayer(n = "CONTROL", v = 1, i = mutableListOf(), id = "control")
            }
            val defaultLayerId = layerMap.keys.first()
            for (idx in 0 until v2Controls.length()) {
                val c = v2Controls.optJSONObject(idx) ?: continue
                val label = c.optString("label", c.optString("key", "")).trim()
                if (label.isEmpty()) continue
                val cx = c.optDouble("x", 0.5).toFloat().coerceIn(0f, 1f)
                val cy = c.optDouble("y", 0.5).toFloat().coerceIn(0f, 1f)
                val cw = c.optDouble("width", 0.08).toFloat().coerceIn(0.03f, 0.6f)
                val ch = c.optDouble("height", 0.11).toFloat().coerceIn(0.05f, 0.5f)
                val pctW = (cw * 100f).coerceIn(3f, 60f)
                val pctH = (ch * 100f).coerceIn(5f, 50f)
                val pctX = (cx * 100f - pctW / 2f).coerceIn(0f, 100f - pctW)
                val pctY = (cy * 100f - pctH / 2f).coerceIn(0f, 100f - pctH)
                val lId = c.optString("layerId", defaultLayerId)
                val targetLayer = layerMap[lId] ?: layerMap[defaultLayerId]!!
                targetLayer.i.add(
                    ControlButtonItem(
                        t = label,
                        x = pctX,
                        y = pctY,
                        w = pctW,
                        h = pctH,
                        id = c.optString("id", "ctrl_$idx"),
                        type = c.optString("type", "button"),
                        key = c.optString("key", label),
                        glfwKeycode = c.optInt("glfwKeycode", 0),
                        mouseButton = if (c.isNull("mouseButton")) -1 else c.optInt("mouseButton", -1),
                        scale = c.optDouble("scale", 1.0).toFloat().coerceIn(0.4f, 2.5f),
                        rotation = c.optDouble("rotation", 0.0).toFloat().coerceIn(-180f, 180f),
                        opacity = c.optDouble("opacity", 0.78).toFloat().coerceIn(0.1f, 1.0f),
                        visible = c.optBoolean("visible", true),
                        locked = c.optBoolean("locked", false),
                        triggerMode = c.optString("triggerMode", "hold")
                    )
                )
            }
            return ControlLayout(
                n = v2Name,
                by = obj.optString("author", obj.optString("by", "Nexora Launcher")).ifBlank { "Nexora Launcher" },
                v = "2.0",
                d = obj.optString("description", obj.optString("d", "Unified v2 Control Layout")).ifBlank { "Unified v2 Control Layout" },
                layers = layerMap.values.toMutableList(),
                id = obj.optString("id", "")
            )
        }

        // Legacy v1 schema fallback: { n, layers: [{ n, v, i: [{ t, x, y, w, h }] }] }
        val name = obj.optString("n", "").trim()
        if (name.isEmpty()) return null
        val rawLayers = obj.optJSONArray("layers") ?: return null
        val layers = mutableListOf<ControlLayer>()
        for (idx in 0 until rawLayers.length()) {
            parseLayer(rawLayers.optJSONObject(idx))?.let { layers.add(it) }
        }
        if (layers.isEmpty()) return null
        return ControlLayout(
            n = name,
            by = obj.optString("by", "Saya").ifBlank { "Saya" },
            v = obj.optString("v", "1.0").ifBlank { "1.0" },
            d = obj.optString("d", "Tidak ada deskripsi").ifBlank { "Tidak ada deskripsi" },
            layers = layers,
            id = obj.optString("id", "")
        )
    }

    @Synchronized
    fun loadAll(layoutsDir: File): ControlLayoutStore {
        ensureDir(layoutsDir)
        val file = storeFile(layoutsDir)
        if (!file.exists()) {
            val seeded = ControlLayoutStore(
                layouts = mutableListOf(createDefaultLayout()),
                activeIndex = 0
            )
            saveAll(layoutsDir, seeded)
            return seeded
        }
        return try {
            val root = JSONObject(file.readText(Charsets.UTF_8))
            val arr = root.optJSONArray("layouts") ?: JSONArray()
            val parsed = mutableListOf<ControlLayout>()
            for (idx in 0 until arr.length()) {
                parseLayoutObject(arr.optJSONObject(idx))?.let { parsed.add(it) }
            }
            if (parsed.isEmpty()) {
                val seeded = ControlLayoutStore(mutableListOf(createDefaultLayout()), 0)
                saveAll(layoutsDir, seeded)
                seeded
            } else {
                val activeIdx = root.optInt("activeIndex", 0).coerceIn(0, parsed.lastIndex)
                ControlLayoutStore(parsed, activeIdx)
            }
        } catch (_: Exception) {
            val seeded = ControlLayoutStore(mutableListOf(createDefaultLayout()), 0)
            saveAll(layoutsDir, seeded)
            seeded
        }
    }

    @Synchronized
    fun saveAll(layoutsDir: File, store: ControlLayoutStore): Boolean {
        return try {
            ensureDir(layoutsDir)
            val safeList = if (store.layouts.isEmpty()) mutableListOf(createDefaultLayout()) else store.layouts
            val safeIdx = store.activeIndex.coerceIn(0, safeList.lastIndex)
            val arr = JSONArray()
            for (layout in safeList) {
                arr.put(layout.toJson())
            }
            val payload = JSONObject()
                .put("activeIndex", safeIdx)
                .put("layouts", arr)
                .toString(2)
            atomicWrite(storeFile(layoutsDir), payload)
            true
        } catch (_: SecurityException) {
            false
        } catch (_: IOException) {
            false
        }
    }

    fun getActiveLayout(layoutsDir: File): ControlLayout = loadAll(layoutsDir).activeLayout

    fun setActiveIndex(layoutsDir: File, index: Int): ControlLayoutStore {
        val current = loadAll(layoutsDir)
        val next = current.copy(activeIndex = index.coerceIn(0, current.layouts.lastIndex))
        saveAll(layoutsDir, next)
        return next
    }

    private fun uniqueName(existing: List<ControlLayout>, desired: String): String {
        val base = desired.trim().ifBlank { "layout baru" }
        var candidate = base
        var suffix = 2
        while (existing.any { it.n.equals(candidate, ignoreCase = true) }) {
            candidate = "$base $suffix"
            suffix++
        }
        return candidate
    }

    fun createLayout(
        layoutsDir: File,
        name: String,
        author: String = "Saya",
        desc: String = "Layout kustom",
        template: ControlLayout? = null
    ): ControlLayoutStore {
        val current = loadAll(layoutsDir)
        val finalName = uniqueName(current.layouts, name)
        val newItem = if (template != null) {
            template.deepCopy(newName = finalName)
        } else {
            ControlLayout(
                n = finalName,
                by = author.trim().ifBlank { "Saya" },
                v = "1.0",
                d = desc.trim().ifBlank { "Tidak ada deskripsi" },
                layers = createDefaultLayers()
            )
        }
        current.layouts.add(newItem)
        val next = ControlLayoutStore(current.layouts, current.layouts.lastIndex)
        saveAll(layoutsDir, next)
        return next
    }

    fun updateMeta(
        layoutsDir: File,
        index: Int,
        name: String,
        author: String,
        version: String,
        desc: String
    ): ControlLayoutStore {
        val current = loadAll(layoutsDir)
        if (index !in current.layouts.indices) return current
        val existing = current.layouts[index]
        current.layouts[index] = existing.copy(
            n = name.trim().ifBlank { existing.n },
            by = author.trim().ifBlank { existing.by },
            v = version.trim().ifBlank { existing.v },
            d = desc.trim().ifBlank { "Tidak ada deskripsi" }
        )
        saveAll(layoutsDir, current)
        return current
    }

    fun updateLayers(
        layoutsDir: File,
        index: Int,
        updatedLayers: List<ControlLayer>
    ): ControlLayoutStore {
        val current = loadAll(layoutsDir)
        if (index !in current.layouts.indices) return current
        val existing = current.layouts[index]
        current.layouts[index] = existing.copy(
            layers = updatedLayers.map { it.deepCopy() }.toMutableList()
        )
        saveAll(layoutsDir, current)
        return current
    }

    fun deleteLayout(layoutsDir: File, index: Int): ControlLayoutStore {
        val current = loadAll(layoutsDir)
        if (current.layouts.size <= 1 || index !in current.layouts.indices) return current
        current.layouts.removeAt(index)
        val nextIdx = current.safeActiveIndex.coerceIn(0, current.layouts.lastIndex)
        val next = ControlLayoutStore(current.layouts, nextIdx)
        saveAll(layoutsDir, next)
        return next
    }

    fun exportLayoutJson(layout: ControlLayout): String = layout.toJson().toString(2)

    fun importLayoutJson(layoutsDir: File, rawJson: String): Result<ControlLayoutStore> = runCatching {
        val parsed = parseLayoutObject(JSONObject(rawJson))
            ?: throw IllegalArgumentException("Format file layout JSON tidak valid.")
        val current = loadAll(layoutsDir)
        val finalName = uniqueName(current.layouts, parsed.n)
        current.layouts.add(parsed.deepCopy(newName = finalName))
        val next = ControlLayoutStore(current.layouts, current.layouts.lastIndex)
        saveAll(layoutsDir, next)
        next
    }

    /**
     * Maps a control button label (including diagonal movement arrows and mouse labels)
     * into real GLFW keyboard/mouse actions or special launcher UI actions.
     */
    fun resolveActionsForLabel(rawLabel: String): List<ControlAction> {
        val label = rawLabel.trim()
        val lower = label.lowercase(Locale.US)
        return when (lower) {
            "gui" -> listOf(ControlAction.ToggleGui)
            "ime" -> listOf(ControlAction.ToggleIme)
            "pri", "atk", "lmb", "left" -> listOf(ControlAction.Mouse(0))
            "sec", "use", "rmb", "right" -> listOf(ControlAction.Mouse(1))
            "mmb", "mid" -> listOf(ControlAction.Mouse(2))
            "▲", "w", "up" -> listOf(ControlAction.Key(GLFW_KEY_W))
            "▼", "s", "down" -> listOf(ControlAction.Key(GLFW_KEY_S))
            "◀", "a", "left_move" -> listOf(ControlAction.Key(GLFW_KEY_A))
            "▶", "d", "right_move" -> listOf(ControlAction.Key(GLFW_KEY_D))
            "◤" -> listOf(ControlAction.Key(GLFW_KEY_W), ControlAction.Key(GLFW_KEY_A))
            "◥" -> listOf(ControlAction.Key(GLFW_KEY_W), ControlAction.Key(GLFW_KEY_D))
            "◣" -> listOf(ControlAction.Key(GLFW_KEY_S), ControlAction.Key(GLFW_KEY_A))
            "◢" -> listOf(ControlAction.Key(GLFW_KEY_S), ControlAction.Key(GLFW_KEY_D))
            "■", "space", "jump" -> listOf(ControlAction.Key(GLFW_KEY_SPACE))
            "□", "shift", "shft", "sneak" -> listOf(ControlAction.Key(GLFW_KEY_LEFT_SHIFT))
            "ctrl", "sprint" -> listOf(ControlAction.Key(GLFW_KEY_LEFT_CONTROL))
            "alt" -> listOf(ControlAction.Key(GLFW_KEY_LEFT_ALT))
            "e", "inv", "e (inv)" -> listOf(ControlAction.Key(GLFW_KEY_E))
            "q", "drop" -> listOf(ControlAction.Key(GLFW_KEY_Q))
            "f", "swap" -> listOf(ControlAction.Key(GLFW_KEY_F))
            "t", "chat" -> listOf(ControlAction.Key(GLFW_KEY_T))
            "tab" -> listOf(ControlAction.Key(GLFW_KEY_TAB))
            "esc", "escape" -> listOf(ControlAction.Key(GLFW_KEY_ESCAPE))
            "enter" -> listOf(ControlAction.Key(GLFW_KEY_ENTER))
            "f1" -> listOf(ControlAction.Key(GLFW_KEY_F1))
            "f3" -> listOf(ControlAction.Key(GLFW_KEY_F3))
            "f5" -> listOf(ControlAction.Key(GLFW_KEY_F5))
            "1" -> listOf(ControlAction.Key(GLFW_KEY_1))
            "2" -> listOf(ControlAction.Key(GLFW_KEY_2))
            "3" -> listOf(ControlAction.Key(GLFW_KEY_3))
            "4" -> listOf(ControlAction.Key(GLFW_KEY_4))
            "5" -> listOf(ControlAction.Key(GLFW_KEY_5))
            "6" -> listOf(ControlAction.Key(GLFW_KEY_6))
            "7" -> listOf(ControlAction.Key(GLFW_KEY_7))
            "8" -> listOf(ControlAction.Key(GLFW_KEY_8))
            "9" -> listOf(ControlAction.Key(GLFW_KEY_9))
            else -> emptyList()
        }
    }

    private fun ensureDir(dir: File) {
        try {
            if (!dir.exists()) dir.mkdirs()
        } catch (_: SecurityException) {
            // Ignored; caller handles missing/read-only directory safely.
        } catch (_: IOException) {
            // Ignored.
        }
    }

    private fun atomicWrite(file: File, content: String) {
        val parent = file.parentFile ?: return
        if (!parent.exists()) parent.mkdirs()
        val tmp = File(parent, "${file.name}.tmp")
        FileOutputStream(tmp).use { fos ->
            fos.write(content.toByteArray(Charsets.UTF_8))
            fos.fd.sync()
        }
        if (file.exists()) {
            file.delete()
        }
        if (!tmp.renameTo(file)) {
            tmp.copyTo(file, overwrite = true)
            tmp.delete()
        }
    }
}
