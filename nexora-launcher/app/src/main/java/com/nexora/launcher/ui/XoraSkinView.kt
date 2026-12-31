package com.nexora.launcher.ui

import android.content.Context
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.Rect
import android.graphics.RectF
import android.util.AttributeSet
import android.view.View

/**
 * Lightweight native View drawing a crisp pixelated 16x32 Minecraft skin preview.
 * Supports default gray Steve silhouette and imported PNG skins (64x64 and 64x32).
 */
class XoraSkinView @JvmOverloads constructor(
    context: Context,
    attrs: AttributeSet? = null,
    defStyleAttr: Int = 0
) : View(context, attrs, defStyleAttr) {

    private var skinBitmap: Bitmap? = null

    private val pixelPaint = Paint().apply {
        isAntiAlias = false
        isFilterBitmap = false
    }

    private val bgPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        color = Color.argb(75, 0, 0, 0)
    }

    private val bgRect = RectF()
    private val srcRect = Rect()
    private val dstRect = Rect()

    fun setSkinBitmap(bitmap: Bitmap?) {
        skinBitmap = bitmap
        invalidate()
    }

    override fun onDraw(canvas: Canvas) {
        super.onDraw(canvas)
        val w = width.toFloat()
        val h = height.toFloat()
        if (w <= 0f || h <= 0f) return

        val dp = resources.displayMetrics.density
        bgRect.set(0f, 0f, w, h)
        canvas.drawRoundRect(bgRect, 14f * dp, 14f * dp, bgPaint)

        val pad = 10f * dp
        val availW = (w - pad * 2f).coerceAtLeast(16f)
        val availH = (h - pad * 2f).coerceAtLeast(32f)
        val unit = minOf(availW / 16f, availH / 32f)
        val originX = (w - unit * 16f) * 0.5f
        val originY = (h - unit * 32f) * 0.5f

        val bmp = skinBitmap
        if (bmp != null && bmp.width >= 64 && bmp.height >= 32) {
            val k = bmp.width / 64f
            val isModern = bmp.height == bmp.width
            fun blit(sx: Int, sy: Int, sw: Int, sh: Int, dx: Int, dy: Int) {
                srcRect.set(
                    (sx * k).toInt(),
                    (sy * k).toInt(),
                    ((sx + sw) * k).toInt(),
                    ((sy + sh) * k).toInt()
                )
                dstRect.set(
                    (originX + dx * unit).toInt(),
                    (originY + dy * unit).toInt(),
                    (originX + (dx + sw) * unit).toInt(),
                    (originY + (dy + sh) * unit).toInt()
                )
                canvas.drawBitmap(bmp, srcRect, dstRect, pixelPaint)
            }
            blit(8, 8, 8, 8, 4, 0)
            blit(40, 8, 8, 8, 4, 0)
            blit(20, 20, 8, 12, 4, 8)
            blit(44, 20, 4, 12, 0, 8)
            blit(if (isModern) 36 else 44, if (isModern) 52 else 20, 4, 12, 12, 8)
            blit(4, 20, 4, 12, 4, 20)
            blit(if (isModern) 20 else 4, if (isModern) 52 else 20, 4, 12, 8, 20)
        } else {
            val palette = mapOf(
                'H' to "#2E1E12", 'h' to "#3B2616", 'd' to "#4A311E",
                'B' to "#51311E", 'm' to "#6A4128", 'N' to "#7A4E33",
                'S' to "#B58462", 'l' to "#C49370", 's' to "#9F6E4E",
                'W' to "#FFFFFF", 'I' to "#46398A",
                'C' to "#00AFAF", 'c' to "#009E9E", 't' to "#008C8C", 'k' to "#007A7A",
                'P' to "#3F3BA1", 'p' to "#35328B", 'q' to "#2B2873",
                'G' to "#6D6D6D", 'g' to "#555555", 'e' to "#424242"
            )
            val rows = arrayOf(
                "....HHHHHHHH....",
                "....hHdHHdHh....",
                "....hSSSSSSh....",
                "....SSlSSlSS....",
                "....SWISSIWS....",
                "....SSsNNsSS....",
                "....SSBmmBSS....",
                "....SSBBBBSS....",
                "CCCCcCsSSsCcCCCC",
                "CCcCCcCsScCcCCcC",
                "cCtcCcCCCCcCctCc",
                "tcktCCcCCcCCtkct",
                "sSlsCcCCCCCCslSs",
                "SSSsCCcCCcCCsSSS",
                "lSSsCCCCCCCCsSSl",
                "SSSsCcCCCCcCsSSS",
                "sSSsCCCCCCCCsSSs",
                "SSSsCcCCcCCcsSSS",
                "lSSsCCCCCCCcsSSl",
                "sSSsCCcCCcCCsSSs",
                "....PPpPPpPP....",
                "....PpPqqPpP....",
                "....PPpPPpPP....",
                "....pPPqqPPp....",
                "....PPpqqpPP....",
                "....pPPqqPPp....",
                "....PPpqqpPP....",
                "....pPPqqPPp....",
                "....PPpqqpPP....",
                "....pPqPPqPp....",
                "....GGGeeGGG....",
                "....gggeeggg...."
            )
            for (y in rows.indices) {
                val row = rows[y]
                for (x in row.indices) {
                    val hex = palette[row[x]] ?: continue
                    pixelPaint.color = Color.parseColor(hex)
                    canvas.drawRect(
                        originX + x * unit,
                        originY + y * unit,
                        originX + (x + 1) * unit,
                        originY + (y + 1) * unit,
                        pixelPaint
                    )
                }
            }
        }
    }
}
