package com.nexora.launcher.ui

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.Path
import android.graphics.RadialGradient
import android.graphics.RectF
import android.graphics.Shader
import android.util.AttributeSet
import android.view.MotionEvent
import android.view.View
import com.nexora.launcher.R
import kotlin.math.cos
import kotlin.math.sin

/**
 * Interactive 3D Minecraft character preview View.
 * Renders the real 64x64 Steve PNG (`R.drawable.steve_skin`) by default and any
 * imported PNG skin (64x64 modern, 64x32 legacy, or HD 1:1 / 2:1 multiples),
 * complete with outer overlay layers, classic/slim arm support, directional
 * shading, and touch drag-to-rotate.
 */
class XoraSkinView @JvmOverloads constructor(
    context: Context,
    attrs: AttributeSet? = null,
    defStyleAttr: Int = 0
) : View(context, attrs, defStyleAttr) {

    private data class Vec3(val x: Float, val y: Float, val z: Float)

    private data class FaceDef(
        val corners: Array<Vec3>,
        val normal: Vec3,
        val uvX: Int,
        val uvY: Int,
        val uvW: Int,
        val uvH: Int,
        val mirrorX: Boolean,
        val shade: Float
    )

    private data class PartDef(
        val cx: Float,
        val cy: Float,
        val cz: Float,
        val w: Int,
        val h: Int,
        val d: Int,
        val tx: Int,
        val ty: Int,
        val inflate: Float,
        val isOverlay: Boolean = false,
        val mirrorPart: Boolean = false
    )

    private class Quad(
        val x0: Float, val y0: Float,
        val x1: Float, val y1: Float,
        val x2: Float, val y2: Float,
        val x3: Float, val y3: Float,
        val depth: Float,
        val color: Int
    )

    private var defaultSteveBitmap: Bitmap? = null
    private var skinBitmap: Bitmap? = null
    private var slimArms: Boolean = false

    private var yaw: Float = -0.46f
    private var pitch: Float = -0.10f
    private var lastTouchX: Float = 0f
    private var lastTouchY: Float = 0f
    private var dragging: Boolean = false

    private val bgPaint = Paint(Paint.ANTI_ALIAS_FLAG)
    private val borderPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        style = Paint.Style.STROKE
        color = Color.argb(36, 255, 255, 255)
    }
    private val shadowPaint = Paint(Paint.ANTI_ALIAS_FLAG)
    private val quadPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        style = Paint.Style.FILL
    }
    private val quadPath = Path()
    private val bgRect = RectF()
    private val shadowRect = RectF()

    init {
        val opts = BitmapFactory.Options().apply {
            inScaled = false
            inPreferredConfig = Bitmap.Config.ARGB_8888
        }
        defaultSteveBitmap = runCatching {
            BitmapFactory.decodeResource(resources, R.drawable.steve_skin, opts)
        }.getOrNull()
    }

    fun setSkinBitmap(bitmap: Bitmap?) {
        skinBitmap = bitmap
        invalidate()
    }

    fun setSlimModel(slim: Boolean) {
        if (slimArms != slim) {
            slimArms = slim
            invalidate()
        }
    }

    fun resetRotation() {
        yaw = -0.46f
        pitch = -0.10f
        invalidate()
    }

    override fun onTouchEvent(event: MotionEvent): Boolean {
        when (event.actionMasked) {
            MotionEvent.ACTION_DOWN -> {
                dragging = true
                lastTouchX = event.x
                lastTouchY = event.y
                parent?.requestDisallowInterceptTouchEvent(true)
                return true
            }
            MotionEvent.ACTION_MOVE -> {
                if (dragging) {
                    val dx = event.x - lastTouchX
                    val dy = event.y - lastTouchY
                    lastTouchX = event.x
                    lastTouchY = event.y
                    yaw += dx * 0.014f
                    pitch = (pitch - dy * 0.01f).coerceIn(-0.55f, 0.45f)
                    invalidate()
                    return true
                }
            }
            MotionEvent.ACTION_UP, MotionEvent.ACTION_CANCEL -> {
                dragging = false
                parent?.requestDisallowInterceptTouchEvent(false)
                return true
            }
        }
        return super.onTouchEvent(event)
    }

    private fun buildFaces(part: PartDef): List<FaceDef> {
        val hw = part.w * 0.5f + part.inflate
        val hh = part.h * 0.5f + part.inflate
        val hd = part.d * 0.5f + part.inflate
        val tx = part.tx
        val ty = part.ty
        val w = part.w
        val h = part.h
        val d = part.d
        val m = part.mirrorPart

        return listOf(
            FaceDef(
                arrayOf(Vec3(-hw, -hh, hd), Vec3(hw, -hh, hd), Vec3(hw, hh, hd), Vec3(-hw, hh, hd)),
                Vec3(0f, 0f, 1f), tx + d, ty + d, w, h, m, 1.0f
            ),
            FaceDef(
                arrayOf(Vec3(hw, -hh, -hd), Vec3(-hw, -hh, -hd), Vec3(-hw, hh, -hd), Vec3(hw, hh, -hd)),
                Vec3(0f, 0f, -1f), tx + d + w + d, ty + d, w, h, m, 0.78f
            ),
            FaceDef(
                arrayOf(Vec3(-hw, -hh, -hd), Vec3(-hw, -hh, hd), Vec3(-hw, hh, hd), Vec3(-hw, hh, -hd)),
                Vec3(-1f, 0f, 0f), if (m) tx + d + w else tx, ty + d, d, h, m, 0.86f
            ),
            FaceDef(
                arrayOf(Vec3(hw, -hh, hd), Vec3(hw, -hh, -hd), Vec3(hw, hh, -hd), Vec3(hw, hh, hd)),
                Vec3(1f, 0f, 0f), if (m) tx else tx + d + w, ty + d, d, h, m, 0.82f
            ),
            FaceDef(
                arrayOf(Vec3(-hw, -hh, -hd), Vec3(hw, -hh, -hd), Vec3(hw, -hh, hd), Vec3(-hw, -hh, hd)),
                Vec3(0f, -1f, 0f), tx + d, ty, w, d, m, 1.04f
            ),
            FaceDef(
                arrayOf(Vec3(-hw, hh, hd), Vec3(hw, hh, hd), Vec3(hw, hh, -hd), Vec3(-hw, hh, -hd)),
                Vec3(0f, 1f, 0f), tx + d + w, ty, w, d, m, 0.65f
            )
        )
    }

    private fun rotate(p: Vec3, cosY: Float, sinY: Float, cosP: Float, sinP: Float): Vec3 {
        val x1 = p.x * cosY + p.z * sinY
        val z1 = -p.x * sinY + p.z * cosY
        return Vec3(x1, p.y * cosP - z1 * sinP, p.y * sinP + z1 * cosP)
    }

    private fun bilerp(c: Array<Vec3>, u: Float, v: Float): Vec3 {
        val topX = c[0].x + (c[1].x - c[0].x) * u
        val topY = c[0].y + (c[1].y - c[0].y) * u
        val topZ = c[0].z + (c[1].z - c[0].z) * u
        val botX = c[3].x + (c[2].x - c[3].x) * u
        val botY = c[3].y + (c[2].y - c[3].y) * u
        val botZ = c[3].z + (c[2].z - c[3].z) * u
        return Vec3(
            topX + (botX - topX) * v,
            topY + (botY - topY) * v,
            topZ + (botZ - topZ) * v
        )
    }

    override fun onDraw(canvas: Canvas) {
        super.onDraw(canvas)
        val w = width.toFloat()
        val h = height.toFloat()
        if (w <= 0f || h <= 0f) return

        val dp = resources.displayMetrics.density
        bgRect.set(0f, 0f, w, h)
        bgPaint.shader = RadialGradient(
            w * 0.5f,
            h * 0.42f,
            maxOf(w, h) * 0.65f,
            Color.argb(46, 255, 255, 255),
            Color.argb(95, 0, 0, 0),
            Shader.TileMode.CLAMP
        )
        canvas.drawRoundRect(bgRect, 14f * dp, 14f * dp, bgPaint)
        borderPaint.strokeWidth = 1f * dp
        canvas.drawRoundRect(bgRect, 14f * dp, 14f * dp, borderPaint)

        // Contact shadow
        val shadowRx = minOf(w, h) * 0.24f
        val shadowRy = maxOf(4f, shadowRx * 0.22f)
        shadowPaint.shader = RadialGradient(
            w * 0.5f,
            h * 0.89f,
            shadowRx,
            Color.argb(115, 0, 0, 0),
            Color.TRANSPARENT,
            Shader.TileMode.CLAMP
        )
        shadowRect.set(
            w * 0.5f - shadowRx,
            h * 0.89f - shadowRy,
            w * 0.5f + shadowRx,
            h * 0.89f + shadowRy
        )
        canvas.drawOval(shadowRect, shadowPaint)

        val bmp = skinBitmap?.takeIf { it.width >= 64 && (it.height == it.width || it.height * 2 == it.width) }
            ?: defaultSteveBitmap
            ?: return

        val isModern = bmp.height == bmp.width
        val scaleK = bmp.width / 64f
        val armW = if (slimArms) 3 else 4
        val armX = if (slimArms) 5.5f else 6f

        val parts = mutableListOf(
            PartDef(0f, -12f, 0f, 8, 8, 8, 0, 0, 0f),
            PartDef(0f, -12f, 0f, 8, 8, 8, 32, 0, 0.45f, isOverlay = true),
            PartDef(0f, -2f, 0f, 8, 12, 4, 16, 16, 0f),
            PartDef(-armX, -2f, 0f, armW, 12, 4, 40, 16, 0f),
            PartDef(
                armX, -2f, 0f, armW, 12, 4,
                if (isModern) 32 else 40,
                if (isModern) 48 else 16,
                0f, mirrorPart = !isModern
            ),
            PartDef(-2f, 10f, 0f, 4, 12, 4, 0, 16, 0f),
            PartDef(
                2f, 10f, 0f, 4, 12, 4,
                if (isModern) 16 else 0,
                if (isModern) 48 else 16,
                0f, mirrorPart = !isModern
            )
        )
        if (isModern) {
            parts.add(PartDef(0f, -2f, 0f, 8, 12, 4, 16, 32, 0.25f, isOverlay = true))
            parts.add(PartDef(-armX, -2f, 0f, armW, 12, 4, 40, 32, 0.25f, isOverlay = true))
            parts.add(PartDef(armX, -2f, 0f, armW, 12, 4, 48, 48, 0.25f, isOverlay = true))
            parts.add(PartDef(-2f, 10f, 0f, 4, 12, 4, 0, 32, 0.25f, isOverlay = true))
            parts.add(PartDef(2f, 10f, 0f, 4, 12, 4, 0, 48, 0.25f, isOverlay = true))
        }

        val cosY = cos(yaw)
        val sinY = sin(yaw)
        val cosP = cos(pitch)
        val sinP = sin(pitch)

        val camDist = 66f
        val focal = minOf(w, h) * 1.62f
        val centerX = w * 0.5f
        val centerY = h * 0.49f

        val quads = ArrayList<Quad>(640)
        for (part in parts) {
            for (face in buildFaces(part)) {
                val rn = rotate(face.normal, cosY, sinY, cosP, sinP)
                if (rn.z <= -0.02f) continue

                val light = (face.shade * (0.72f + maxOf(0f, rn.z) * 0.28f)).coerceAtMost(1.08f)
                val uvW = face.uvW
                val uvH = face.uvH
                for (py in 0 until uvH) {
                    val v0 = py.toFloat() / uvH
                    val v1 = (py + 1).toFloat() / uvH
                    val ev0 = maxOf(0f, v0 - 0.015f / uvH)
                    val ev1 = minOf(1f, v1 + 0.015f / uvH)
                    for (px in 0 until uvW) {
                        val sxIdx = if (face.mirrorX) uvW - 1 - px else px
                        val texPx = ((face.uvX + sxIdx + 0.5f) * scaleK).toInt().coerceIn(0, bmp.width - 1)
                        val texPy = ((face.uvY + py + 0.5f) * scaleK).toInt().coerceIn(0, bmp.height - 1)
                        val c = bmp.getPixel(texPx, texPy)
                        val a = Color.alpha(c)
                        if (a < 20) continue

                        val r = (Color.red(c) * light).toInt().coerceIn(0, 255)
                        val g = (Color.green(c) * light).toInt().coerceIn(0, 255)
                        val b = (Color.blue(c) * light).toInt().coerceIn(0, 255)

                        val u0 = px.toFloat() / uvW
                        val u1 = (px + 1).toFloat() / uvW
                        val eu0 = maxOf(0f, u0 - 0.015f / uvW)
                        val eu1 = minOf(1f, u1 + 0.015f / uvW)

                        val l0 = bilerp(face.corners, eu0, ev0)
                        val l1 = bilerp(face.corners, eu1, ev0)
                        val l2 = bilerp(face.corners, eu1, ev1)
                        val l3 = bilerp(face.corners, eu0, ev1)

                        val p0 = rotate(Vec3(l0.x + part.cx, l0.y + part.cy, l0.z + part.cz), cosY, sinY, cosP, sinP)
                        val p1 = rotate(Vec3(l1.x + part.cx, l1.y + part.cy, l1.z + part.cz), cosY, sinY, cosP, sinP)
                        val p2 = rotate(Vec3(l2.x + part.cx, l2.y + part.cy, l2.z + part.cz), cosY, sinY, cosP, sinP)
                        val p3 = rotate(Vec3(l3.x + part.cx, l3.y + part.cy, l3.z + part.cz), cosY, sinY, cosP, sinP)

                        val s0 = focal / (camDist - p0.z)
                        val s1 = focal / (camDist - p1.z)
                        val s2 = focal / (camDist - p2.z)
                        val s3 = focal / (camDist - p3.z)

                        val depth = (p0.z + p1.z + p2.z + p3.z) * 0.25f + if (part.isOverlay) 0.03f else 0f
                        quads.add(
                            Quad(
                                centerX + p0.x * s0, centerY + p0.y * s0,
                                centerX + p1.x * s1, centerY + p1.y * s1,
                                centerX + p2.x * s2, centerY + p2.y * s2,
                                centerX + p3.x * s3, centerY + p3.y * s3,
                                depth,
                                Color.argb(a, r, g, b)
                            )
                        )
                    }
                }
            }
        }

        quads.sortBy { it.depth }
        for (q in quads) {
            quadPaint.color = q.color
            quadPath.reset()
            quadPath.moveTo(q.x0, q.y0)
            quadPath.lineTo(q.x1, q.y1)
            quadPath.lineTo(q.x2, q.y2)
            quadPath.lineTo(q.x3, q.y3)
            quadPath.close()
            canvas.drawPath(quadPath, quadPaint)
        }
    }
}
