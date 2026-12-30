package com.nexora.launcher.ui

import android.content.Context
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.DashPathEffect
import android.graphics.Paint
import android.graphics.Path
import android.graphics.RectF
import android.graphics.Typeface
import android.util.AttributeSet
import android.view.View

/**
 * Lightweight native Canvas chart rendering the Today bar chart or 7-day
 * Statistik polyline chart from HomeDashboard.tsx with zero third-party chart deps.
 */
class NexoraBarChartView @JvmOverloads constructor(
    context: Context,
    attrs: AttributeSet? = null,
    defStyleAttr: Int = 0
) : View(context, attrs, defStyleAttr) {

    private var values: FloatArray = floatArrayOf(0.12f, 0.25f, 0.45f, 0.18f, 0.12f)
    private var labels: Array<String> = arrayOf("00-05", "05-10", "10-14", "14-19", "19-24")

    private val barPaint = Paint(Paint.ANTI_ALIAS_FLAG)
    private val labelPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        color = Color.argb(175, 220, 252, 231)
        textAlign = Paint.Align.CENTER
        typeface = Typeface.MONOSPACE
    }
    private val barRect = RectF()
    private val barPath = Path()

    fun setData(normalizedHeights: FloatArray, bucketLabels: Array<String>) {
        values = normalizedHeights
        labels = bucketLabels
        invalidate()
    }

    override fun onDraw(canvas: Canvas) {
        super.onDraw(canvas)
        val w = width.toFloat()
        val h = height.toFloat()
        if (w <= 0f || h <= 0f || values.isEmpty()) return

        val dp = resources.displayMetrics.density
        labelPaint.textSize = 9.5f * dp
        val labelSpace = 16f * dp
        val chartH = (h - labelSpace).coerceAtLeast(10f)
        val gap = 8f * dp
        val barW = ((w - gap * (values.size - 1)) / values.size).coerceAtLeast(6f)
        val radius = 5f * dp

        for (i in values.indices) {
            val pct = values[i].coerceIn(0.08f, 1f)
            val left = i * (barW + gap)
            val top = chartH * (1f - pct)
            barRect.set(left, top, left + barW, chartH)
            barPaint.color = Color.parseColor("#8CE99A")
            barPaint.alpha = if (pct <= 0.13f) 76 else 242
            barPath.reset()
            barPath.addRoundRect(
                barRect,
                floatArrayOf(radius, radius, radius, radius, 0f, 0f, 0f, 0f),
                Path.Direction.CW
            )
            canvas.drawPath(barPath, barPaint)

            if (i < labels.size) {
                canvas.drawText(labels[i], left + barW * 0.5f, h - 3f * dp, labelPaint)
            }
        }
    }
}

class NexoraLineChartView @JvmOverloads constructor(
    context: Context,
    attrs: AttributeSet? = null,
    defStyleAttr: Int = 0
) : View(context, attrs, defStyleAttr) {

    private var values: FloatArray = floatArrayOf(0.1f, 0.25f, 0.15f, 0.55f, 0.35f, 0.7f, 0.45f)
    private var labels: Array<String> = arrayOf("Sen", "Sel", "Rab", "Kam", "Jum", "Sab", "Min")

    private val gridPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        color = Color.argb(40, 255, 255, 255)
        strokeWidth = 2f
        style = Paint.Style.STROKE
    }
    private val dashPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        color = Color.argb(26, 255, 255, 255)
        strokeWidth = 2f
        style = Paint.Style.STROKE
        pathEffect = DashPathEffect(floatArrayOf(8f, 8f), 0f)
    }
    private val linePaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        color = Color.parseColor("#8CE99A")
        style = Paint.Style.STROKE
        strokeCap = Paint.Cap.ROUND
        strokeJoin = Paint.Join.ROUND
    }
    private val dotFillPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        color = Color.parseColor("#173429")
        style = Paint.Style.FILL
    }
    private val dotStrokePaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        color = Color.parseColor("#8CE99A")
        style = Paint.Style.STROKE
    }
    private val labelPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        color = Color.argb(185, 220, 252, 231)
        textAlign = Paint.Align.CENTER
        typeface = Typeface.MONOSPACE
    }
    private val linePath = Path()

    fun setData(normalizedPoints: FloatArray, dayLabels: Array<String>) {
        values = normalizedPoints
        labels = dayLabels
        invalidate()
    }

    override fun onDraw(canvas: Canvas) {
        super.onDraw(canvas)
        val w = width.toFloat()
        val h = height.toFloat()
        if (w <= 0f || h <= 0f || values.size < 2) return

        val dp = resources.displayMetrics.density
        val padX = 14f * dp
        val topY = 12f * dp
        val bottomY = h - 20f * dp
        val usableW = (w - padX * 2).coerceAtLeast(10f)
        val usableH = (bottomY - topY).coerceAtLeast(10f)

        linePaint.strokeWidth = 3.5f * dp
        dotStrokePaint.strokeWidth = 2f * dp
        labelPaint.textSize = 9.5f * dp

        canvas.drawLine(padX, bottomY, w - padX, bottomY, gridPaint)
        canvas.drawLine(padX, topY + usableH * 0.5f, w - padX, topY + usableH * 0.5f, dashPaint)
        canvas.drawLine(padX, topY, w - padX, topY, dashPaint)

        linePath.reset()
        for (i in values.indices) {
            val x = padX + (i.toFloat() / (values.size - 1)) * usableW
            val y = bottomY - values[i].coerceIn(0f, 1f) * usableH
            if (i == 0) linePath.moveTo(x, y) else linePath.lineTo(x, y)
        }
        canvas.drawPath(linePath, linePaint)

        val dotR = 3.5f * dp
        for (i in values.indices) {
            val x = padX + (i.toFloat() / (values.size - 1)) * usableW
            val y = bottomY - values[i].coerceIn(0f, 1f) * usableH
            canvas.drawCircle(x, y, dotR, dotFillPaint)
            canvas.drawCircle(x, y, dotR, dotStrokePaint)
            if (i < labels.size) {
                canvas.drawText(labels[i], x, h - 4f * dp, labelPaint)
            }
        }
    }
}
