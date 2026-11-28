package com.lectureboard.workspace

import android.content.Context
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.RectF
import android.view.MotionEvent
import android.view.View
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import kotlin.math.min
import kotlin.math.roundToInt
import org.json.JSONArray
import org.json.JSONObject

private const val PAGE_ASPECT_RATIO = 1.6f
private const val EDITOR_HEIGHT_DP = 228
private const val BASE_STROKE_RATIO = 0.0045f
private const val FINGER_PRESSURE = 0.6f
private const val MIN_PRESSURE_WIDTH = 0.55f
private const val COORDINATE_PRECISION = 10_000f
private const val CONTENT_VERSION = 1
private const val VALUES_PER_POINT = 4
private const val NO_POINTER = -1
private val deskColor = Color.rgb(26, 30, 44)
private val paperColor = Color.rgb(37, 44, 62)
private val inkColor = Color.rgb(217, 205, 255)

private data class InkPoint(val x: Float, val y: Float, val pressure: Float, val timeMillis: Long)
private typealias InkStroke = List<InkPoint>

private data class InkControls(val canUndo: Boolean = false, val hasInk: Boolean = false)

private sealed interface InkUndo {
    data object RemoveStroke : InkUndo
    data class Restore(val strokes: List<InkStroke>) : InkUndo
}

@Composable
fun InkEditor(initialValue: String, onValueChange: (String) -> Unit, modifier: Modifier = Modifier) {
    val latestOnValueChange by rememberUpdatedState(onValueChange)
    var inputView by remember { mutableStateOf<InkInputView?>(null) }
    var controls by remember { mutableStateOf(InkControls()) }

    Column(modifier) {
        AndroidView(
            factory = { context ->
                InkInputView(
                    context,
                    onValueChange = { latestOnValueChange(it) },
                    onControlsChange = { controls = it },
                ).also {
                    it.show(initialValue)
                    inputView = it
                }
            },
            modifier = Modifier.fillMaxWidth().height(EDITOR_HEIGHT_DP.dp),
        )
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.End) {
            TextButton(enabled = controls.canUndo, onClick = { inputView?.undo() }) {
                Text("Undo")
            }
            TextButton(enabled = controls.hasInk, onClick = { inputView?.clear() }) {
                Text("Clear")
            }
        }
    }
}

fun renderInkPreview(value: String, width: Int, height: Int): Bitmap {
    val bitmap = Bitmap.createBitmap(width, height, Bitmap.Config.ARGB_8888)
    val canvas = Canvas(bitmap)
    val paper = paperBounds(width, height)
    drawPaper(canvas, paper)
    val paint = inkPaint()
    for (stroke in decodeInk(value)) drawStroke(canvas, paper, paint, stroke)
    return bitmap
}

private fun paperBounds(width: Int, height: Int): RectF {
    val paperWidth = min(width.toFloat(), height * PAGE_ASPECT_RATIO)
    val paperHeight = paperWidth / PAGE_ASPECT_RATIO
    val left = (width - paperWidth) / 2f
    val top = (height - paperHeight) / 2f
    return RectF(left, top, left + paperWidth, top + paperHeight)
}

private fun drawPaper(canvas: Canvas, paper: RectF) {
    canvas.drawColor(deskColor)
    canvas.drawRect(paper, Paint().apply { color = paperColor })
}

private fun inkPaint() = Paint(Paint.ANTI_ALIAS_FLAG).apply {
    color = inkColor
    strokeCap = Paint.Cap.ROUND
}

private fun strokeWidth(paper: RectF, pressure: Float): Float =
    paper.height() * BASE_STROKE_RATIO * (MIN_PRESSURE_WIDTH + pressure)

private fun drawInkPoint(canvas: Canvas, paper: RectF, paint: Paint, point: InkPoint, previous: InkPoint?) {
    val x = paper.left + paper.width() * point.x
    val y = paper.top + paper.height() * point.y
    if (previous != null) {
        paint.strokeWidth = strokeWidth(paper, (previous.pressure + point.pressure) / 2f)
        canvas.drawLine(
            paper.left + paper.width() * previous.x,
            paper.top + paper.height() * previous.y,
            x,
            y,
            paint,
        )
    }
    canvas.drawCircle(x, y, strokeWidth(paper, point.pressure) / 2f, paint)
}

private fun drawStroke(canvas: Canvas, paper: RectF, paint: Paint, stroke: InkStroke) {
    val layer = canvas.save()
    canvas.clipRect(paper)
    var previous: InkPoint? = null
    for (point in stroke) {
        drawInkPoint(canvas, paper, paint, point, previous)
        previous = point
    }
    canvas.restoreToCount(layer)
}

private fun encodeInk(strokes: List<InkStroke>): String {
    val encoded = JSONArray()
    for (stroke in strokes) {
        val points = JSONArray()
        for (point in stroke) {
            points.put((point.x * COORDINATE_PRECISION).roundToInt() / COORDINATE_PRECISION.toDouble())
            points.put((point.y * COORDINATE_PRECISION).roundToInt() / COORDINATE_PRECISION.toDouble())
            points.put((point.pressure * COORDINATE_PRECISION).roundToInt() / COORDINATE_PRECISION.toDouble())
            points.put(point.timeMillis)
        }
        encoded.put(points)
    }
    return JSONObject().put("version", CONTENT_VERSION).put("strokes", encoded).toString()
}

private fun decodeInk(value: String): List<InkStroke> {
    if (value.isBlank()) return emptyList()
    val document = runCatching { JSONObject(value) }.getOrNull() ?: return emptyList()
    if (document.optInt("version") != CONTENT_VERSION) return emptyList()
    val strokes = document.optJSONArray("strokes") ?: return emptyList()
    return buildList {
        for (row in 0 until strokes.length()) {
            val points = strokes.optJSONArray(row) ?: continue
            val stroke = buildList {
                for (index in 0 until points.length() step VALUES_PER_POINT) {
                    val x = points.optDouble(index).toFloat()
                    val y = points.optDouble(index + 1).toFloat()
                    val pressure = points.optDouble(index + 2).toFloat()
                    if (x.isFinite() && y.isFinite() && pressure.isFinite()) {
                        val time = points.optLong(index + 3, 0L).coerceAtLeast(0L)
                        add(InkPoint(x.coerceIn(0f, 1f), y.coerceIn(0f, 1f), pressure.coerceIn(0f, 1f), time))
                    }
                }
            }
            if (stroke.isNotEmpty()) add(stroke)
        }
    }
}

private class InkInputView(
    context: Context,
    private val onValueChange: (String) -> Unit,
    private val onControlsChange: (InkControls) -> Unit,
) : View(context) {
    private val paint = inkPaint()
    private val strokes = mutableListOf<InkStroke>()
    private val undo = ArrayDeque<InkUndo>()
    private val active = mutableListOf<InkPoint>()
    private var activePointer = NO_POINTER
    private var stylusStroke = false
    private var value = ""
    private var paper = RectF()
    private var committedLayer: Bitmap? = null
    private var liveLayer: Bitmap? = null

    init {
        contentDescription = "Ink canvas"
    }

    fun show(incoming: String) {
        if (value == incoming) return
        discardStroke()
        value = incoming
        strokes.clear()
        strokes.addAll(decodeInk(incoming))
        undo.clear()
        repeat(strokes.size) { undo.addLast(InkUndo.RemoveStroke) }
        rebuildCommittedLayer()
        refreshControls()
    }

    fun undo() {
        discardStroke()
        when (val edit = undo.removeLastOrNull() ?: return) {
            InkUndo.RemoveStroke -> strokes.removeAt(strokes.lastIndex)
            is InkUndo.Restore -> strokes.addAll(edit.strokes)
        }
        rebuildCommittedLayer()
        publish()
    }

    fun clear() {
        if (strokes.isEmpty()) return
        discardStroke()
        undo.addLast(InkUndo.Restore(strokes.toList()))
        strokes.clear()
        rebuildCommittedLayer()
        publish()
    }

    override fun onSizeChanged(width: Int, height: Int, oldWidth: Int, oldHeight: Int) {
        super.onSizeChanged(width, height, oldWidth, oldHeight)
        discardStroke()
        clearLayers()
        paper = paperBounds(width, height)
        rebuildCommittedLayer()
    }

    override fun onDetachedFromWindow() {
        discardStroke()
        clearLayers()
        super.onDetachedFromWindow()
    }

    override fun onDraw(canvas: Canvas) {
        super.onDraw(canvas)
        if (committedLayer == null) rebuildCommittedLayer()
        val background = committedLayer ?: return
        canvas.drawBitmap(background, 0f, 0f, null)
        if (active.isNotEmpty()) liveLayer?.let { canvas.drawBitmap(it, 0f, 0f, null) }
    }

    override fun onTouchEvent(event: MotionEvent): Boolean {
        when (event.actionMasked) {
            MotionEvent.ACTION_DOWN -> {
                val index = event.actionIndex
                val tool = event.getToolType(index)
                if (!paper.contains(event.getX(index), event.getY(index)) ||
                    tool == MotionEvent.TOOL_TYPE_ERASER ||
                    tool == MotionEvent.TOOL_TYPE_MOUSE && event.buttonState != MotionEvent.BUTTON_PRIMARY
                ) return false
                discardStroke()
                parent?.requestDisallowInterceptTouchEvent(true)
                activePointer = event.getPointerId(index)
                stylusStroke = tool == MotionEvent.TOOL_TYPE_STYLUS
                appendSamples(event, index)
            }
            MotionEvent.ACTION_POINTER_DOWN -> {
                if (!stylusStroke) discardStroke()
            }
            MotionEvent.ACTION_MOVE -> {
                if (activePointer != NO_POINTER) {
                    val index = event.findPointerIndex(activePointer)
                    if (index >= 0) appendSamples(event, index)
                }
            }
            MotionEvent.ACTION_POINTER_UP, MotionEvent.ACTION_UP -> {
                val index = event.actionIndex
                if (event.getPointerId(index) == activePointer) {
                    appendSamples(event, index)
                    commitStroke()
                }
                if (event.actionMasked == MotionEvent.ACTION_UP) {
                    parent?.requestDisallowInterceptTouchEvent(false)
                }
            }
            MotionEvent.ACTION_CANCEL -> {
                discardStroke()
                parent?.requestDisallowInterceptTouchEvent(false)
            }
        }
        return true
    }

    private fun appendSamples(event: MotionEvent, index: Int) {
        val bitmap = liveLayer ?: Bitmap.createBitmap(width, height, Bitmap.Config.ARGB_8888)
            .also { liveLayer = it }
        val canvas = Canvas(bitmap)
        canvas.clipRect(paper)
        for (history in 0 until event.historySize) {
            appendPoint(
                canvas,
                event.getHistoricalX(index, history),
                event.getHistoricalY(index, history),
                event.getHistoricalPressure(index, history),
                event.getHistoricalEventTime(history) - event.downTime,
            )
        }
        appendPoint(canvas, event.getX(index), event.getY(index), event.getPressure(index), event.eventTime - event.downTime)
        postInvalidateOnAnimation()
    }

    private fun appendPoint(canvas: Canvas, x: Float, y: Float, pressure: Float, time: Long) {
        val point = InkPoint(
            ((x - paper.left) / paper.width()).coerceIn(0f, 1f),
            ((y - paper.top) / paper.height()).coerceIn(0f, 1f),
            if (stylusStroke && pressure.isFinite()) pressure.coerceIn(0f, 1f) else FINGER_PRESSURE,
            time.coerceAtLeast(0L),
        )
        val previous = active.lastOrNull()
        if (point == previous) return
        active.add(point)
        drawInkPoint(canvas, paper, paint, point, previous)
    }

    private fun commitStroke() {
        if (active.isEmpty()) return
        strokes.add(active.toList())
        undo.addLast(InkUndo.RemoveStroke)
        val committed = committedLayer
        val live = liveLayer
        if (committed != null && live != null) Canvas(committed).drawBitmap(live, 0f, 0f, null)
        discardStroke()
        publish()
    }

    private fun discardStroke() {
        activePointer = NO_POINTER
        stylusStroke = false
        active.clear()
        liveLayer?.eraseColor(Color.TRANSPARENT)
        postInvalidateOnAnimation()
    }

    private fun rebuildCommittedLayer() {
        if (width == 0 || height == 0) return
        val bitmap = committedLayer ?: Bitmap.createBitmap(width, height, Bitmap.Config.ARGB_8888)
            .also { committedLayer = it }
        val canvas = Canvas(bitmap)
        drawPaper(canvas, paper)
        for (stroke in strokes) drawStroke(canvas, paper, paint, stroke)
        postInvalidateOnAnimation()
    }

    private fun clearLayers() {
        committedLayer = null
        liveLayer = null
    }

    private fun refreshControls() {
        onControlsChange(InkControls(canUndo = undo.isNotEmpty(), hasInk = strokes.isNotEmpty()))
    }

    private fun publish() {
        value = encodeInk(strokes)
        onValueChange(value)
        refreshControls()
    }
}
