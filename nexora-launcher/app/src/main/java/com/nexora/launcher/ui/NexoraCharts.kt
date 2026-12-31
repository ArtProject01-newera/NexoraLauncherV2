package com.nexora.launcher.ui

import android.animation.ValueAnimator
import android.content.Context
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.DashPathEffect
import android.graphics.Paint
import android.graphics.Path
import android.graphics.PathMeasure
import android.graphics.RectF
import android.graphics.Typeface
import android.provider.Settings
import android.util.AttributeSet
import android.view.View
import android.view.animation.PathInterpolator

/**
 * Lightweight native Canvas chart rendering the Today bar chart or 7-day
 * Statistik polyline chart matching the Xora Launcher amber prototype.
 * Supports smooth grow/draw animations and respects system reduced-motion.
 */
class NexoraBarChartView @JvmOverloads constructor(
    context: Context,
    attrs: AttributeSet? = null,
    defStyleAttr: Int = 0
) : View(context, attrs, defStyleAttr) {

    private var values: FloatArray = floatArrayOf(0f, 0f, 0f, 0f, 0f)
    private var labels: Array<String> = arrayOf("00-05", "05-10", "10-14", "14-19", "19-24")
    private var revealProgress: Float = 1f
    private var revealAnimator: ValueAnimator? = null
    private val growInterpolator = PathInterpolator(0.2f, 0.9f, 0.25f, 1.15f)

    private val barPaint = Paint(Paint.ANTI_ALIAS_FLAG)
    private val labelPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        color = Color.argb(190, 255, 255, 255)
        textAlign = Paint.Align.CENTER
        typeface = Typeface.MONOSPACE
    }
    private val barRect = RectF()
    private val barPath = Path()

    fun setData(normalizedHeights: FloatArray, bucketLabels: Array<String>, animate: Boolean = false) {
        values = normalizedHeights
        labels = bucketLabels
        revealAnimator?.cancel()
        if (animate && !isReducedMotionEnabled(context)) {
            revealProgress = 0f
            revealAnimator = ValueAnimator.ofFloat(0f, 1f).apply {
                duration = 700L
                startDelay = 120L
                interpolator = growInterpolator
                addUpdateListener { anim ->
                    revealProgress = (anim.animatedValue as Float).coerceIn(0f, 1.1f)
                    invalidate()
                }
                start()
            }
        } else {
            revealProgress = 1f
            invalidate()
        }
    }

    override fun onDetachedFromWindow() {
        revealAnimator?.cancel()
        super.onDetachedFromWindow()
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
            val raw = values[i].coerceIn(0f, 1f)
            val baseHeight = if (raw <= 0.01f) 0.08f else raw.coerceIn(0.14f, 1f)
            val pct = (baseHeight * revealProgress).coerceIn(0.02f, 1f)
            val left = i * (barW + gap)
            val top = chartH * (1f - pct)
            barRect.set(left, top, left + barW, chartH)
            barPaint.color = Color.parseColor("#FFB000")
            barPaint.alpha = if (raw <= 0.01f) 76 else 245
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

    private var values: FloatArray = floatArrayOf(0f, 0f, 0f, 0f, 0f, 0f, 0f)
    private var labels: Array<String> = arrayOf("Sen", "Sel", "Rab", "Kam", "Jum", "Sab", "Min")
    private var drawProgress: Float = 1f
    private var drawAnimator: ValueAnimator? = null
    private val drawInterpolator = PathInterpolator(0.25f, 0.1f, 0.25f, 1f)

    private val gridPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        color = Color.argb(46, 255, 255, 255)
        strokeWidth = 2f
        style = Paint.Style.STROKE
    }
    private val dashPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        color = Color.argb(30, 255, 255, 255)
        strokeWidth = 2f
        style = Paint.Style.STROKE
        pathEffect = DashPathEffect(floatArrayOf(8f, 8f), 0f)
    }
    private val linePaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        color = Color.parseColor("#FFB000")
        style = Paint.Style.STROKE
        strokeCap = Paint.Cap.ROUND
        strokeJoin = Paint.Join.ROUND
    }
    private val dotFillPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        color = Color.parseColor("#131318")
        style = Paint.Style.FILL
    }
    private val dotStrokePaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        color = Color.parseColor("#FFB000")
        style = Paint.Style.STROKE
    }
    private val labelPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        color = Color.argb(190, 255, 255, 255)
        textAlign = Paint.Align.CENTER
        typeface = Typeface.MONOSPACE
    }
    private val fullPath = Path()
    private val partialPath = Path()
    private val pathMeasure = PathMeasure()

    fun setData(normalizedPoints: FloatArray, dayLabels: Array<String>, animate: Boolean = false) {
        values = normalizedPoints
        labels = dayLabels
        drawAnimator?.cancel()
        if (animate && !isReducedMotionEnabled(context)) {
            drawProgress = 0f
            drawAnimator = ValueAnimator.ofFloat(0f, 1f).apply {
                duration = 1050L
                startDelay = 160L
                interpolator = drawInterpolator
                addUpdateListener { anim ->
                    drawProgress = (anim.animatedValue as Float).coerceIn(0f, 1f)
                    invalidate()
                }
                start()
            }
        } else {
            drawProgress = 1f
            invalidate()
        }
    }

    override fun onDetachedFromWindow() {
        drawAnimator?.cancel()
        super.onDetachedFromWindow()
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

        fullPath.reset()
        for (i in values.indices) {
            val x = padX + (i.toFloat() / (values.size - 1)) * usableW
            val y = bottomY - values[i].coerceIn(0f, 1f) * usableH
            if (i == 0) fullPath.moveTo(x, y) else fullPath.lineTo(x, y)
        }

        if (drawProgress >= 0.999f) {
            canvas.drawPath(fullPath, linePaint)
        } else {
            pathMeasure.setPath(fullPath, false)
            partialPath.reset()
            pathMeasure.getSegment(0f, pathMeasure.length * drawProgress, partialPath, true)
            canvas.drawPath(partialPath, linePaint)
        }

        val dotR = 3.5f * dp
        val visibleDots = ((values.size - 1) * drawProgress).toInt()
        for (i in values.indices) {
            val x = padX + (i.toFloat() / (values.size - 1)) * usableW
            val y = bottomY - values[i].coerceIn(0f, 1f) * usableH
            if (i <= visibleDots || drawProgress >= 0.999f) {
                canvas.drawCircle(x, y, dotR, dotFillPaint)
                canvas.drawCircle(x, y, dotR, dotStrokePaint)
            }
            if (i < labels.size) {
                canvas.drawText(labels[i], x, h - 4f * dp, labelPaint)
            }
        }
    }
}

private fun isReducedMotionEnabled(context: Context): Boolean {
    return runCatching {
        val scale = Settings.Global.getFloat(
            context.contentResolver,
            Settings.Global.ANIMATOR_DURATION_SCALE,
            1f
        )
        scale == 0f
    }.getOrDefault(false)
}
