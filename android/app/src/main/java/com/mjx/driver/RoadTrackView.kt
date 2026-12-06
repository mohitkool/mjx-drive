package com.mjx.driver

import android.content.Context
import android.graphics.*
import android.util.AttributeSet
import android.view.View

class RoadTrackView @JvmOverloads constructor(
    context: Context,
    attrs: AttributeSet? = null
) : View(context, attrs) {

    var throttle: Int = 0
    var steerAngle: Float = 0f
    var speedLevel: Int = 1
    var lightMode: Int = 0 // 0=off, 1=on, 2=flash

    private var roadOffset = 0f
    private var lastNs = System.nanoTime()
    private val paint = Paint(Paint.ANTI_ALIAS_FLAG)
    private val roadPath = Path()

    private val ticker = object : Runnable {
        override fun run() {
            val now = System.nanoTime()
            val dt = ((now - lastNs) / 1_000_000_000f).coerceAtMost(0.1f)
            lastNs = now
            if (throttle != 0 || lightMode == 2) {
                val factor = throttle * (0.6f + speedLevel * 0.45f)
                roadOffset = (roadOffset + factor * dt * 14f + 100f) % 1f
                invalidate()
            }
            postDelayed(this, 16)
        }
    }

    override fun onAttachedToWindow() {
        super.onAttachedToWindow()
        lastNs = System.nanoTime()
        post(ticker)
    }

    override fun onDetachedFromWindow() {
        removeCallbacks(ticker)
        super.onDetachedFromWindow()
    }

    override fun onDraw(canvas: Canvas) {
        val w = width.toFloat()
        val h = height.toFloat()
        if (w <= 0f || h <= 0f) return

        val horizon = h * 0.36f
        val curve = (steerAngle / 90f) * (w * 0.16f)

        // Sky
        paint.shader = LinearGradient(0f, 0f, 0f, horizon, 0xFF0F172A.toInt(), 0xFF1E3A5F.toInt(), Shader.TileMode.CLAMP)
        canvas.drawRect(0f, 0f, w, horizon, paint)
        paint.shader = null

        // Ground
        paint.color = 0xFF111827.toInt()
        canvas.drawRect(0f, horizon, w, h, paint)

        // Road surface
        val topCenter = w / 2f + curve
        val topHalf = w * 0.06f
        val botHalf = w * 0.44f
        roadPath.reset()
        roadPath.moveTo(topCenter - topHalf, horizon)
        roadPath.lineTo(topCenter + topHalf, horizon)
        roadPath.lineTo(w / 2f + botHalf, h)
        roadPath.lineTo(w / 2f - botHalf, h)
        roadPath.close()
        paint.color = 0xFF1F2937.toInt()
        canvas.drawPath(roadPath, paint)

        // Perspective kerbs & center dashes
        val strips = 10
        for (i in 0 until strips) {
            val t0 = ((i + roadOffset) % strips) / strips
            val t1 = (t0 + 0.06f).coerceAtMost(1f)
            val p0 = t0 * t0
            val p1 = t1 * t1
            val y0 = horizon + p0 * (h - horizon)
            val y1 = (horizon + p1 * (h - horizon)).coerceAtLeast(y0 + 2f)
            val cx0 = w / 2f + curve * (1f - p0)
            val hw0 = topHalf + p0 * (botHalf - topHalf)

            paint.color = if (i % 2 == 0) 0xFFEF4444.toInt() else 0xFFF8FAFC.toInt()
            val kw = 6f + p0 * 10f
            canvas.drawRect(cx0 - hw0 - kw * 0.5f, y0, cx0 - hw0 + kw * 0.5f, y1, paint)
            canvas.drawRect(cx0 + hw0 - kw * 0.5f, y0, cx0 + hw0 + kw * 0.5f, y1, paint)

            paint.color = 0xFFFACC15.toInt()
            val dw = 3f + p0 * 5f
            canvas.drawRect(cx0 - dw, y0, cx0 + dw, y1, paint)
        }

        // Headlight glow
        if (lightMode == 1 || (lightMode == 2 && (System.currentTimeMillis() / 350) % 2 == 0L)) {
            paint.shader = RadialGradient(
                w / 2f, h, w * 0.55f,
                0x66FEF08A, 0x00FEF08A, Shader.TileMode.CLAMP
            )
            canvas.drawRect(0f, 0f, w, h, paint)
            paint.shader = null
        }
    }
}
