package com.nexora.launcher.input

import android.annotation.SuppressLint
import android.app.Activity
import android.app.Dialog
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.view.Gravity
import android.view.MotionEvent
import android.view.View
import android.view.ViewGroup
import android.view.Window
import android.widget.Button
import android.widget.EditText
import android.widget.FrameLayout
import android.widget.HorizontalScrollView
import android.widget.LinearLayout
import android.widget.TextView
import android.widget.Toast
import androidx.appcompat.app.AlertDialog
import androidx.appcompat.widget.AppCompatButton
import kotlin.math.roundToInt

/**
 * Full-screen landscape touch control layout editor for the Android APK.
 * Mirrors Xora Launcher's web KontrolLayoutEditor with layer tabs, drag-to-move,
 * snap-to-grid, add/resize/rename/delete buttons, reset default, and direct save.
 */
class ControlLayoutEditorDialog(
    private val activity: Activity,
    private val layout: ControlLayout,
    private val onSave: (List<ControlLayer>) -> Unit
) {
    private val workingLayers: MutableList<ControlLayer> = layout.layers.map { it.deepCopy() }.toMutableList()
    private var activeLayerIdx: Int = 0
    private var selectedBtnIdx: Int = -1
    private var snapToGrid: Boolean = true
    private var panelsOpen: Boolean = true

    private lateinit var dialog: Dialog
    private lateinit var canvasContainer: FrameLayout
    private lateinit var layerTabsRow: LinearLayout
    private lateinit var toolbarPanel: LinearLayout
    private lateinit var selectionRow: LinearLayout
    private lateinit var tvSelectedInfo: TextView
    private lateinit var btnToggleSnap: Button
    private lateinit var btnToggleLayerVis: Button
    private lateinit var btnCollapse: Button

    fun show() {
        val dp = activity.resources.displayMetrics.density
        dialog = Dialog(activity, android.R.style.Theme_Black_NoTitleBar_Fullscreen)
        dialog.requestWindowFeature(Window.FEATURE_NO_TITLE)

        val root = FrameLayout(activity).apply {
            setBackgroundColor(Color.parseColor("#0D0D12"))
            layoutParams = ViewGroup.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT
            )
        }

        // Background alignment grid canvas
        root.addView(GridBackgroundView(activity), FrameLayout.LayoutParams(
            FrameLayout.LayoutParams.MATCH_PARENT,
            FrameLayout.LayoutParams.MATCH_PARENT
        ))

        // Interactive button placement canvas
        canvasContainer = FrameLayout(activity).apply {
            layoutParams = FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT,
                FrameLayout.LayoutParams.MATCH_PARENT
            )
            setOnClickListener {
                selectedBtnIdx = -1
                updateSelectionBar()
                renderCanvasButtons()
            }
        }
        root.addView(canvasContainer)

        // Top floating toolbar toggle button (always accessible)
        val topHeader = LinearLayout(activity).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            layoutParams = FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.WRAP_CONTENT,
                FrameLayout.LayoutParams.WRAP_CONTENT,
                Gravity.TOP or Gravity.CENTER_HORIZONTAL
            ).apply {
                topMargin = (8f * dp).toInt()
            }
        }

        btnCollapse = makePillButton("Panel ▲", accent = false, dp = dp) {
            panelsOpen = !panelsOpen
            toolbarPanel.visibility = if (panelsOpen) View.VISIBLE else View.GONE
            btnCollapse.text = if (panelsOpen) "Panel ▲" else "Panel ▼"
        }
        topHeader.addView(btnCollapse)

        topHeader.addView(makePillButton("Simpan", accent = true, dp = dp) {
            onSave(workingLayers.map { it.deepCopy() })
            Toast.makeText(activity, "Layout '${layout.n}' disimpan", Toast.LENGTH_SHORT).show()
            dialog.dismiss()
        }.apply {
            (layoutParams as? LinearLayout.LayoutParams)?.marginStart = (6f * dp).toInt()
        })

        topHeader.addView(makePillButton("Tutup", accent = false, dp = dp) {
            dialog.dismiss()
        }.apply {
            (layoutParams as? LinearLayout.LayoutParams)?.marginStart = (6f * dp).toInt()
        })

        // Collapsible bottom/center editing panel
        toolbarPanel = LinearLayout(activity).apply {
            orientation = LinearLayout.VERTICAL
            background = GradientDrawable().apply {
                setColor(Color.parseColor("#D818151C"))
                cornerRadius = 14f * dp
                setStroke((1f * dp).toInt(), Color.parseColor("#55FFFFFF"))
            }
            setPadding((10f * dp).toInt(), (8f * dp).toInt(), (10f * dp).toInt(), (8f * dp).toInt())
            layoutParams = FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.WRAP_CONTENT,
                FrameLayout.LayoutParams.WRAP_CONTENT,
                Gravity.BOTTOM or Gravity.CENTER_HORIZONTAL
            ).apply {
                bottomMargin = (10f * dp).toInt()
                leftMargin = (16f * dp).toInt()
                rightMargin = (16f * dp).toInt()
            }
        }

        // Row 1: Layer selector tabs
        val layerScroll = HorizontalScrollView(activity).apply {
            isHorizontalScrollBarEnabled = false
        }
        layerTabsRow = LinearLayout(activity).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
        }
        layerScroll.addView(layerTabsRow)
        toolbarPanel.addView(layerScroll)

        // Row 2: Layer actions (+ Tombol, Vis, Snap, Reset)
        val actionScroll = HorizontalScrollView(activity).apply {
            isHorizontalScrollBarEnabled = false
            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.WRAP_CONTENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
            ).apply { topMargin = (6f * dp).toInt() }
        }
        val actionRow = LinearLayout(activity).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
        }

        actionRow.addView(makePillButton("+ Tombol", accent = true, dp = dp) {
            showAddButtonPicker()
        })
        btnToggleLayerVis = makePillButton("Tampil", accent = false, dp = dp) {
            val layer = currentLayer() ?: return@makePillButton
            workingLayers[activeLayerIdx] = layer.copy(v = if (layer.v == 0) 1 else 0)
            selectedBtnIdx = -1
            refreshUi()
        }.apply {
            (layoutParams as? LinearLayout.LayoutParams)?.marginStart = (6f * dp).toInt()
        }
        actionRow.addView(btnToggleLayerVis)

        btnToggleSnap = makePillButton("Snap: ON", accent = false, dp = dp) {
            snapToGrid = !snapToGrid
            btnToggleSnap.text = if (snapToGrid) "Snap: ON" else "Snap: OFF"
        }.apply {
            (layoutParams as? LinearLayout.LayoutParams)?.marginStart = (6f * dp).toInt()
        }
        actionRow.addView(btnToggleSnap)

        actionRow.addView(makePillButton("Reset Default", accent = false, dp = dp) {
            AlertDialog.Builder(activity)
                .setTitle("Reset ke layout bawaan?")
                .setMessage("Semua perubahan lapisan pada editor ini akan dikembalikan ke tombol standar Xora Launcher.")
                .setPositiveButton("Reset") { _, _ ->
                    workingLayers.clear()
                    workingLayers.addAll(ControlLayoutManager.createDefaultLayers())
                    activeLayerIdx = 0
                    selectedBtnIdx = -1
                    refreshUi()
                }
                .setNegativeButton("Batal", null)
                .show()
        }.apply {
            (layoutParams as? LinearLayout.LayoutParams)?.marginStart = (6f * dp).toInt()
        })
        actionScroll.addView(actionRow)
        toolbarPanel.addView(actionScroll)

        // Row 3: Selected button quick controls
        selectionRow = LinearLayout(activity).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            visibility = View.GONE
            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.WRAP_CONTENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
            ).apply { topMargin = (6f * dp).toInt() }
        }
        tvSelectedInfo = TextView(activity).apply {
            setTextColor(Color.parseColor("#FFD27A"))
            textSize = 11f
            typeface = Typeface.MONOSPACE
            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.WRAP_CONTENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
            ).apply { marginEnd = (8f * dp).toInt() }
        }
        selectionRow.addView(tvSelectedInfo)
        selectionRow.addView(makePillButton("W-", accent = false, dp = dp) { resizeSelected(-1.5f, 0f) })
        selectionRow.addView(makePillButton("W+", accent = false, dp = dp) { resizeSelected(1.5f, 0f) }.apply {
            (layoutParams as? LinearLayout.LayoutParams)?.marginStart = (4f * dp).toInt()
        })
        selectionRow.addView(makePillButton("H-", accent = false, dp = dp) { resizeSelected(0f, -1.5f) }.apply {
            (layoutParams as? LinearLayout.LayoutParams)?.marginStart = (4f * dp).toInt()
        })
        selectionRow.addView(makePillButton("H+", accent = false, dp = dp) { resizeSelected(0f, 1.5f) }.apply {
            (layoutParams as? LinearLayout.LayoutParams)?.marginStart = (4f * dp).toInt()
        })
        selectionRow.addView(makePillButton("Label", accent = false, dp = dp) { renameSelectedButton() }.apply {
            (layoutParams as? LinearLayout.LayoutParams)?.marginStart = (4f * dp).toInt()
        })
        selectionRow.addView(makePillButton("Hapus", accent = false, dp = dp) {
            val layer = currentLayer() ?: return@makePillButton
            if (selectedBtnIdx in layer.i.indices) {
                layer.i.removeAt(selectedBtnIdx)
                selectedBtnIdx = -1
                refreshUi()
            }
        }.apply {
            setTextColor(Color.parseColor("#FCA5A5"))
            (layoutParams as? LinearLayout.LayoutParams)?.marginStart = (4f * dp).toInt()
        })
        toolbarPanel.addView(selectionRow)

        root.addView(topHeader)
        root.addView(toolbarPanel)

        dialog.setContentView(root)
        dialog.show()

        canvasContainer.post {
            refreshUi()
        }
    }

    private fun currentLayer(): ControlLayer? = workingLayers.getOrNull(activeLayerIdx)

    private fun refreshUi() {
        renderLayerTabs()
        updateSelectionBar()
        renderCanvasButtons()
    }

    private fun renderLayerTabs() {
        val dp = activity.resources.displayMetrics.density
        layerTabsRow.removeAllViews()
        workingLayers.forEachIndexed { idx, layer ->
            val active = idx == activeLayerIdx
            val eye = if (layer.v == 0) " (off)" else ""
            val btn = makePillButton("${layer.n}$eye [${layer.i.size}]", accent = active, dp = dp) {
                activeLayerIdx = idx
                selectedBtnIdx = -1
                refreshUi()
            }
            if (idx > 0) {
                (btn.layoutParams as? LinearLayout.LayoutParams)?.marginStart = (5f * dp).toInt()
            }
            layerTabsRow.addView(btn)
        }
        val cur = currentLayer()
        btnToggleLayerVis.text = if (cur?.v == 0) "Lapisan: OFF" else "Lapisan: ON"
    }

    private fun updateSelectionBar() {
        val layer = currentLayer()
        val btn = layer?.i?.getOrNull(selectedBtnIdx)
        if (btn == null) {
            selectionRow.visibility = View.GONE
            return
        }
        selectionRow.visibility = View.VISIBLE
        tvSelectedInfo.text = "${btn.t} (${btn.w.roundToInt()}×${btn.h.roundToInt()}%)"
    }

    private fun resizeSelected(dw: Float, dh: Float) {
        val layer = currentLayer() ?: return
        val btn = layer.i.getOrNull(selectedBtnIdx) ?: return
        val newW = (btn.w + dw).coerceIn(4f, 45f)
        val newH = (btn.h + dh).coerceIn(6f, 40f)
        layer.i[selectedBtnIdx] = btn.copy(
            w = newW,
            h = newH,
            x = btn.x.coerceIn(0f, 100f - newW),
            y = btn.y.coerceIn(0f, 100f - newH)
        )
        updateSelectionBar()
        renderCanvasButtons()
    }

    private fun renameSelectedButton() {
        val layer = currentLayer() ?: return
        val btn = layer.i.getOrNull(selectedBtnIdx) ?: return
        val input = EditText(activity).apply {
            setText(btn.t)
            hint = "Label / Tombol (mis. W, E, Space, PRI, SEC)"
        }
        AlertDialog.Builder(activity)
            .setTitle("Ubah label tombol")
            .setView(input)
            .setPositiveButton("Simpan") { _, _ ->
                val newLabel = input.text?.toString()?.trim().orEmpty()
                if (newLabel.isNotEmpty() && selectedBtnIdx in layer.i.indices) {
                    layer.i[selectedBtnIdx] = layer.i[selectedBtnIdx].copy(t = newLabel)
                    updateSelectionBar()
                    renderCanvasButtons()
                }
            }
            .setNegativeButton("Batal", null)
            .show()
    }

    private fun showAddButtonPicker() {
        val layer = currentLayer() ?: return
        val presets = ControlLayoutManager.AVAILABLE_KEY_PRESETS.toTypedArray()
        AlertDialog.Builder(activity)
            .setTitle("Tambah tombol ke lapisan '${layer.n}'")
            .setItems(presets) { _, which ->
                val label = presets[which]
                val w = if (label.length >= 4) 10.5f else 7.2f
                val h = 11.5f
                val newItem = ControlButtonItem(
                    t = label,
                    x = ((100f - w) / 2f),
                    y = ((100f - h) / 2f),
                    w = w,
                    h = h
                )
                layer.i.add(newItem)
                selectedBtnIdx = layer.i.lastIndex
                refreshUi()
            }
            .setNegativeButton("Batal", null)
            .show()
    }

    @SuppressLint("ClickableViewAccessibility")
    private fun renderCanvasButtons() {
        val canvasW = canvasContainer.width.toFloat()
        val canvasH = canvasContainer.height.toFloat()
        if (canvasW <= 0f || canvasH <= 0f) return
        val dp = activity.resources.displayMetrics.density
        canvasContainer.removeAllViews()

        workingLayers.forEachIndexed { layerIdx, layer ->
            if (layer.v == 0) return@forEachIndexed
            val isEditableLayer = layerIdx == activeLayerIdx
            layer.i.forEachIndexed { btnIdx, item ->
                val isSelected = isEditableLayer && btnIdx == selectedBtnIdx
                val btnView = TextView(activity).apply {
                    text = item.t
                    gravity = Gravity.CENTER
                    setTextColor(Color.WHITE)
                    textSize = 11f
                    typeface = Typeface.DEFAULT_BOLD
                    alpha = if (isEditableLayer) 1f else 0.35f
                    background = GradientDrawable().apply {
                        setColor(
                            when {
                                isSelected -> Color.parseColor("#CCF97316")
                                isEditableLayer -> Color.parseColor("#B318151C")
                                else -> Color.parseColor("#6618151C")
                            }
                        )
                        cornerRadius = 8f * dp
                        setStroke(
                            ((if (isSelected) 2f else 1f) * dp).toInt(),
                            Color.parseColor(if (isSelected) "#FFFFB000" else "#88FFFFFF")
                        )
                    }
                }
                val lp = FrameLayout.LayoutParams(
                    ((item.w / 100f) * canvasW).roundToInt().coerceAtLeast((28f * dp).toInt()),
                    ((item.h / 100f) * canvasH).roundToInt().coerceAtLeast((28f * dp).toInt())
                ).apply {
                    leftMargin = ((item.x / 100f) * canvasW).roundToInt()
                    topMargin = ((item.y / 100f) * canvasH).roundToInt()
                }
                btnView.layoutParams = lp

                if (isEditableLayer) {
                    var startRawX = 0f
                    var startRawY = 0f
                    var startX = item.x
                    var startY = item.y
                    btnView.setOnTouchListener { view, event ->
                        when (event.actionMasked) {
                            MotionEvent.ACTION_DOWN -> {
                                startRawX = event.rawX
                                startRawY = event.rawY
                                val latest = layer.i.getOrNull(btnIdx) ?: item
                                startX = latest.x
                                startY = latest.y
                                selectedBtnIdx = btnIdx
                                updateSelectionBar()
                                view.bringToFront()
                                true
                            }
                            MotionEvent.ACTION_MOVE -> {
                                val dxPct = ((event.rawX - startRawX) / canvasW) * 100f
                                val dyPct = ((event.rawY - startRawY) / canvasH) * 100f
                                var nx = (startX + dxPct).coerceIn(0f, 100f - item.w)
                                var ny = (startY + dyPct).coerceIn(0f, 100f - item.h)
                                if (snapToGrid) {
                                    nx = (nx / 1.0f).roundToInt() * 1.0f
                                    ny = (ny / 1.0f).roundToInt() * 1.0f
                                }
                                val latest = layer.i.getOrNull(btnIdx) ?: return@setOnTouchListener true
                                layer.i[btnIdx] = latest.copy(
                                    x = nx.coerceIn(0f, 100f - latest.w),
                                    y = ny.coerceIn(0f, 100f - latest.h)
                                )
                                val params = view.layoutParams as FrameLayout.LayoutParams
                                params.leftMargin = ((layer.i[btnIdx].x / 100f) * canvasW).roundToInt()
                                params.topMargin = ((layer.i[btnIdx].y / 100f) * canvasH).roundToInt()
                                view.layoutParams = params
                                true
                            }
                            MotionEvent.ACTION_UP, MotionEvent.ACTION_CANCEL -> {
                                renderCanvasButtons()
                                updateSelectionBar()
                                true
                            }
                            else -> false
                        }
                    }
                }
                canvasContainer.addView(btnView)
            }
        }
    }

    private fun makePillButton(
        label: String,
        accent: Boolean,
        dp: Float,
        onClick: () -> Unit
    ): AppCompatButton = AppCompatButton(activity).apply {
        text = label
        isAllCaps = false
        textSize = 11f
        typeface = Typeface.DEFAULT_BOLD
        setTextColor(Color.WHITE)
        background = GradientDrawable().apply {
            setColor(Color.parseColor(if (accent) "#FFE85D00" else "#802A2633"))
            cornerRadius = 8f * dp
            setStroke((1f * dp).toInt(), Color.parseColor(if (accent) "#99FFB000" else "#44FFFFFF"))
        }
        stateListAnimator = null
        minWidth = 0
        minHeight = 0
        minimumWidth = 0
        minimumHeight = 0
        setPadding((10f * dp).toInt(), (5f * dp).toInt(), (10f * dp).toInt(), (5f * dp).toInt())
        layoutParams = LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.WRAP_CONTENT,
            (32f * dp).toInt()
        )
        setOnClickListener { onClick() }
    }

    private class GridBackgroundView(context: android.content.Context) : View(context) {
        private val linePaint = Paint().apply {
            color = Color.parseColor("#18FFFFFF")
            strokeWidth = 1f
        }
        private val centerPaint = Paint().apply {
            color = Color.parseColor("#33FFB000")
            strokeWidth = 2f
        }

        override fun onDraw(canvas: Canvas) {
            super.onDraw(canvas)
            val w = width.toFloat()
            val h = height.toFloat()
            for (i in 1 until 10) {
                val x = (w * i) / 10f
                val y = (h * i) / 10f
                canvas.drawLine(x, 0f, x, h, if (i == 5) centerPaint else linePaint)
                canvas.drawLine(0f, y, w, y, if (i == 5) centerPaint else linePaint)
            }
        }
    }
}
