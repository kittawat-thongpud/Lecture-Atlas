package com.lectureboard.workspace

import android.content.Context
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.view.KeyEvent
import android.view.MotionEvent
import com.miui.penengine.posture.MiuiStylusPosture
import com.miui.penengine.touchfilm.MiuiTouchFilmUtils

internal fun createPenEngine(context: Context, emit: (String) -> Unit): PenEngine? {
    if (Build.MANUFACTURER.lowercase() !in setOf("xiaomi", "redmi", "poco")) return null
    return XiaomiPenEngine(context, emit)
}

private class XiaomiPenEngine(private val context: Context, private val emit: (String) -> Unit) : PenEngine {
    private val main = Handler(Looper.getMainLooper())
    private var session = 0
    private var touchEnabled = false
    private var rotationEnabled = false
    private var lastDegree: Int? = null

    override fun start() {
        val current = ++session
        fun deliver(action: String) {
            main.post { if (current == session) emit(action) }
        }
        touchEnabled = runCatching {
            MiuiTouchFilmUtils.init(context, object : MiuiTouchFilmUtils.TouchFilmListener {
                override fun onTouchFilmTriggered(function: Int) {
                    val action = when (function) {
                        MiuiTouchFilmUtils.SWITCH_BETWEEN_BRUSH_AND_ERASER -> "toggleEraser"
                        MiuiTouchFilmUtils.SWITCH_TO_PREVIOUS_BRUSH -> "previousBrush"
                        MiuiTouchFilmUtils.SHOW_COLOR_WHEEL -> "palette"
                        MiuiTouchFilmUtils.SHOW_BRUSH_SETTINGS -> "settings"
                        MiuiTouchFilmUtils.STYLUS_SLIDE_UP -> "gesture:slideUp"
                        MiuiTouchFilmUtils.STYLUS_SLIDE_DOWN -> "gesture:slideDown"
                        else -> return
                    }
                    deliver(action)
                }
                override fun onBrushPreviewChanged(enable: Boolean) {
                    deliver(if (enable) "preview:on" else "preview:off")
                }
            })
        }.isSuccess
        rotationEnabled = runCatching { MiuiStylusPosture.init(context) }.getOrDefault(false)
    }

    override fun key(event: KeyEvent): Boolean =
        touchEnabled && runCatching { MiuiTouchFilmUtils.onDispatchKeyEvent(event) }.getOrDefault(false)

    override fun motion(event: MotionEvent) {
        if (!rotationEnabled) return
        val degree = runCatching {
            MiuiStylusPosture.genericMotionEvent(event)
            MiuiStylusPosture.getDegree()
        }.getOrNull() ?: return
        if (degree != lastDegree) {
            lastDegree = degree
            emit("rotation:" + Math.floorMod(degree, 360))
        }
    }

    override fun stop() {
        ++session
        if (touchEnabled) runCatching { MiuiTouchFilmUtils.onDestroy() }
        if (rotationEnabled) runCatching { MiuiStylusPosture.destroy() }
        touchEnabled = false
        rotationEnabled = false
        lastDegree = null
    }
}
