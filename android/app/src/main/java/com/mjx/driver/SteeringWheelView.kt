package com.mjx.driver

import android.content.Context
import android.graphics.Canvas
import android.graphics.Paint
import android.util.AttributeSet
import android.view.MotionEvent
import android.view.View
import kotlin.math.atan2

class SteeringWheelView @JvmOverloads constructor(
    context: Context,
    attrs: AttributeSet? = null
) : View(context, attrs) {

    var onSteerChanged: ((angleDeg: Float, steerDir: Int) -> Unit)? = null
    private var angleDeg = 0f
    private var lastSteerDir = 0

    private val rimPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        style = Paint.Style.STROKE
        color = 0xFF2C313A.toInt()
    }
    private val stripePaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        style = Paint.Style.STROKE
        color = 0xFFFACC15.toInt()
    }
    private val spokePaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        style = Paint.Style.STROKE
        strokeCap = Paint.Cap.ROUND
        color = 0xFF1F242D.toInt()
    }
    private val hubFill = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        style = Paint.Style.FILL
        color = 0xFF0F1218.toInt()
    }
    private val hubStroke = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        style = Paint.Style.STROKE
        strokeWidth = 4f
        color = 0xFF475569.toInt()
    }
    private val textPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        color = 0xFFE2E8F0.toInt()
        textAlign = Paint.Align.CENTER
        isFakeBoldText = true
    }

    private fun updateAngle(newDeg: Float) {
        angleDeg = newDeg.coerceIn(-90f, 90f)
        val dir = when {
            angleDeg < -18f -> -1
            angleDeg > 18f -> 1
            else -> 0
        }
        invalidate()
        if (dir != lastSteerDir || angleDeg == 0f) {
            lastSteerDir = dir
        }
        onSteerChanged?.invoke(angleDeg, dir)
    }

    override fun onTouchEvent(event: MotionEvent): Boolean {
        when (event.actionMasked) {
            MotionEvent.ACTION_DOWN, MotionEvent.ACTION_MOVE -> {
                val cx = width / 2f
                val cy = height / 2f
                var deg = Math.toDegrees(atan2((event.x - cx).toDouble(), -(event.y - cy).toDouble())).toFloat()
                if (deg > 180f) deg -= 360f
                updateAngle(deg)
                parent?.requestDisallowInterceptTouchEvent(true)
                return true
            }
            MotionEvent.ACTION_UP, MotionEvent.ACTION_CANCEL -> {
                updateAngle(0f)
                parent?.requestDisallowInterceptTouchEvent(false)
                return true
            }
        }
        return super.onTouchEvent(event)
    }

    override fun onDraw(canvas: Canvas) {
        val cx = width / 2f
        val cy = height / 2f
        val r = (minOf(width, height) * 0.40f).coerceAtLeast(24f)

        canvas.save()
        canvas.rotate(angleDeg, cx, cy)

        rimPaint.strokeWidth = r * 0.22f
        stripePaint.strokeWidth = r * 0.24f
        spokePaint.strokeWidth = r * 0.22f

        canvas.drawCircle(cx, cy, r, rimPaint)
        canvas.drawArc(cx - r, cy - r, cx + r, cy + r, -96f, 12f, false, stripePaint)

        canvas.drawLine(cx - r * 0.92f, cy, cx - r * 0.30f, cy, spokePaint)
        canvas.drawLine(cx + r * 0.30f, cy, cx + r * 0.92f, cy, spokePaint)
        canvas.drawLine(cx, cy + r * 0.30f, cx, cy + r * 0.92f, spokePaint)

        val hubR = r * 0.36f
        canvas.drawCircle(cx, cy, hubR, hubFill)
        canvas.drawCircle(cx, cy, hubR, hubStroke)
        textPaint.textSize = hubR * 0.55f
        canvas.drawText("MJX", cx, cy + textPaint.textSize * 0.35f, textPaint)

        canvas.restore()
    }
}
