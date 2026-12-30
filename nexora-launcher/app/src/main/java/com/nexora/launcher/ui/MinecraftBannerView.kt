package com.nexora.launcher.ui

import android.content.Context
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.LinearGradient
import android.graphics.Paint
import android.graphics.Path
import android.graphics.RectF
import android.graphics.Shader
import android.graphics.Typeface
import android.util.AttributeSet
import android.view.View
import kotlin.math.min

/**
 * Custom Canvas view replicating the Minecraft Java Emerald Glass sky & voxel hills
 * banner from the Nexora web preview (HomeDashboard.tsx).
 */
class MinecraftBannerView @JvmOverloads constructor(
    context: Context,
    attrs: AttributeSet? = null,
    defStyleAttr: Int = 0
) : View(context, attrs, defStyleAttr) {

    private val hillHeights = intArrayOf(90, 130, 110, 70, 50, 60, 90, 70, 120, 160, 140, 100)
    private val clipPath = Path()
    private val rectF = RectF()
    private val paint = Paint(Paint.ANTI_ALIAS_FLAG)
    private val pixelPaint = Paint()
    private val shadowTextPaint = Paint(Paint.ANTI_ALIAS_FLAG)
    private val textPaint = Paint(Paint.ANTI_ALIAS_FLAG)
    private var skyShader: Shader? = null
    private var lastW = 0
    private var lastH = 0

    var cornerRadiusPx: Float = 26f * resources.displayMetrics.density
        set(value) {
            field = value
            invalidate()
        }

    var wordmarkScale: Float = 1f
        set(value) {
            field = value
            invalidate()
        }

    var wordmarkText: String = "MINECRAFT"
        set(value) {
            field = value
            invalidate()
        }

    init {
        val boldMono = Typeface.create(Typeface.MONOSPACE, Typeface.BOLD)
        textPaint.color = Color.WHITE
        textPaint.textAlign = Paint.Align.CENTER
        textPaint.typeface = boldMono
        textPaint.letterSpacing = 0.04f

        shadowTextPaint.color = Color.parseColor("#254A38")
        shadowTextPaint.textAlign = Paint.Align.CENTER
        shadowTextPaint.typeface = boldMono
        shadowTextPaint.letterSpacing = 0.04f
    }

    override fun onSizeChanged(w: Int, h: Int, oldw: Int, oldh: Int) {
        super.onSizeChanged(w, h, oldw, oldh)
        lastW = w
        lastH = h
        if (h > 0) {
            skyShader = LinearGradient(
                0f, 0f, 0f, h.toFloat(),
                intArrayOf(
                    Color.parseColor("#5AA9E6"),
                    Color.parseColor("#97CEF0"),
                    Color.parseColor("#BFE3F5")
                ),
                floatArrayOf(0f, 0.62f, 1f),
                Shader.TileMode.CLAMP
            )
        }
    }

    override fun onDraw(canvas: Canvas) {
        super.onDraw(canvas)
        val w = width.toFloat()
        val h = height.toFloat()
        if (w <= 0f || h <= 0f) return

        val save = canvas.save()
        clipPath.reset()
        rectF.set(0f, 0f, w, h)
        clipPath.addRoundRect(rectF, cornerRadiusPx, cornerRadiusPx, Path.Direction.CW)
        canvas.clipPath(clipPath)

        // 1. Sky gradient
        paint.shader = skyShader
        paint.style = Paint.Style.FILL
        canvas.drawRect(0f, 0f, w, h, paint)
        paint.shader = null

        // 2. Blocky sun with soft outer halo
        val sunSize = min(w, h) * 0.135f
        val sunLeft = w * 0.075f
        val sunTop = h * 0.115f
        val halo = sunSize * 0.16f
        paint.color = Color.argb(42, 255, 226, 122)
        canvas.drawRect(sunLeft - halo, sunTop - halo, sunLeft + sunSize + halo, sunTop + sunSize + halo, paint)
        paint.color = Color.parseColor("#FFE27A")
        canvas.drawRect(sunLeft, sunTop, sunLeft + sunSize, sunTop + sunSize, paint)

        // 3. Subtle blocky clouds
        pixelPaint.color = Color.argb(192, 255, 255, 255)
        canvas.drawRect(w * 0.24f, h * 0.14f, w * 0.34f, h * 0.19f, pixelPaint)
        canvas.drawRect(w * 0.28f, h * 0.11f, w * 0.33f, h * 0.14f, pixelPaint)
        pixelPaint.color = Color.argb(166, 255, 255, 255)
        canvas.drawRect(w * 0.72f, h * 0.19f, w * 0.85f, h * 0.24f, pixelPaint)

        // 4. 12 grass/dirt voxel hill columns
        val colCount = hillHeights.size
        val colW = w / colCount
        val dp = resources.displayMetrics.density
        val grassH = 16f * dp
        val grassEdgeH = 4f * dp

        for (i in 0 until colCount) {
            val left = i * colW
            val right = left + colW + 1f
            val colH = (hillHeights[i] / 480f) * h
            val top = h - colH

            // Dirt base
            pixelPaint.color = Color.parseColor("#8A5A36")
            canvas.drawRect(left, top + grassH + grassEdgeH, right, h, pixelPaint)

            // Dark grass edge
            pixelPaint.color = Color.parseColor("#4F943A")
            canvas.drawRect(left, top + grassH, right, top + grassH + grassEdgeH, pixelPaint)

            // Top grass cap
            pixelPaint.color = Color.parseColor("#63B04A")
            canvas.drawRect(left, top, right, top + grassH, pixelPaint)

            // Voxel side bevel highlights & shadow
            val bevel = 1.5f * dp
            pixelPaint.color = Color.argb(22, 255, 255, 255)
            canvas.drawRect(left, top, left + bevel, h, pixelPaint)
            pixelPaint.color = Color.argb(36, 0, 0, 0)
            canvas.drawRect(right - bevel - 1f, top, right, h, pixelPaint)
        }

        // 5. Crisp MINECRAFT wordmark with blocky drop shadow
        val baseTextSize = (w * 0.088f).coerceIn(22f * dp, 58f * dp) * wordmarkScale
        textPaint.textSize = baseTextSize
        shadowTextPaint.textSize = baseTextSize
        val textY = h * 0.40f
        val shadowOffset = (4f * dp * wordmarkScale).coerceAtLeast(2.5f * dp)
        canvas.drawText(wordmarkText, w * 0.5f + shadowOffset, textY + shadowOffset, shadowTextPaint)
        canvas.drawText(wordmarkText, w * 0.5f, textY, textPaint)

        canvas.restoreToCount(save)
    }
}
