package com.lectureboard.workspace

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawWithCache
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.drawscope.clipRect
import androidx.compose.ui.graphics.toComposeImageBitmap
import androidx.compose.ui.input.pointer.PointerType
import androidx.compose.ui.input.pointer.isPrimaryPressed
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import java.awt.BasicStroke
import java.awt.Graphics2D
import java.awt.RenderingHints
import java.awt.geom.Ellipse2D
import java.awt.geom.Line2D
import java.awt.geom.Rectangle2D
import java.awt.image.BufferedImage
import kotlin.math.min
import kotlin.math.roundToInt
import org.json.JSONArray
import org.json.JSONObject

private const val PAGE_ASPECT_RATIO = 1.6f
private const val EDITOR_HEIGHT_DP = 228
private const val BASE_STROKE_RATIO = 0.0045f
private const val MOUSE_PRESSURE = 0.6f
private const val MIN_PRESSURE_WIDTH = 0.55f
private const val COORDINATE_PRECISION = 10_000
private const val CONTENT_VERSION = 1
private const val VALUES_PER_POINT = 4
private const val DESK_RGB = 0x1a1e2c
private const val PAPER_RGB = 0x252c3e
private const val INK_RGB = 0xd9cdff
private val liveInk = Color(0xffd9cdff)

internal data class InkPoint(val x: Float, val y: Float, val pressure: Float, val timeMillis: Long)
internal typealias InkStroke = List<InkPoint>

private sealed interface InkUndo {
    data object RemoveStroke : InkUndo
    data class Restore(val strokes: List<InkStroke>) : InkUndo
}

@Composable
internal fun DesktopInkEditor(initialValue: String, onValueChange: (String) -> Unit, modifier: Modifier) {
    val ink = remember { InkDraft(decodeInk(initialValue)) }
    val latestOnValueChange by rememberUpdatedState(onValueChange)
    Column(modifier) {
        Canvas(
            Modifier.fillMaxWidth().height(EDITOR_HEIGHT_DP.dp)
                .semantics { contentDescription = "Ink canvas" }
                .pointerInput(ink) {
                    awaitEachGesture {
                        val down = awaitFirstDown()
                        if (down.type == PointerType.Mouse && !currentEvent.buttons.isPrimaryPressed) return@awaitEachGesture
                        val paper = paperBounds(size.width.toFloat(), size.height.toFloat())
                        if (!paper.contains(down.position)) return@awaitEachGesture
                        down.consume()
                        ink.append(down.position, paper, timeMillis = 0)
                        try {
                            while (true) {
                                val event = awaitPointerEvent()
                                val pointer = event.changes.firstOrNull { it.id == down.id } ?: break
                                if (pointer.isConsumed || event.changes.any { it.id != down.id && it.pressed }) break
                                for (sample in pointer.historical) {
                                    ink.append(sample.position, paper, sample.uptimeMillis - down.uptimeMillis)
                                }
                                ink.append(pointer.position, paper, pointer.uptimeMillis - down.uptimeMillis)
                                pointer.consume()
                                if (!pointer.pressed) {
                                    ink.commit()
                                    latestOnValueChange(encodeInk(ink.strokes))
                                    break
                                }
                            }
                        } finally {
                            ink.active.clear()
                        }
                    }
                }
                .drawWithCache {
                    val width = size.width.roundToInt()
                    val height = size.height.roundToInt()
                    if (width < 1 || height < 1) return@drawWithCache onDrawBehind { }
                    val committed = drawInkImage(ink.strokes, width, height).toComposeImageBitmap()
                    val paper = paperBounds(width.toFloat(), height.toFloat())
                    onDrawBehind {
                        drawImage(committed)
                        clipRect(paper.left, paper.top, paper.right, paper.bottom) {
                            drawLiveStroke(ink.active, paper)
                        }
                    }
                },
        ) {}
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.End) {
            TextButton(enabled = ink.canUndo, onClick = {
                ink.undo()
                latestOnValueChange(encodeInk(ink.strokes))
            }) { Text("Undo") }
            TextButton(enabled = ink.strokes.isNotEmpty(), onClick = {
                ink.clear()
                latestOnValueChange(encodeInk(ink.strokes))
            }) { Text("Clear") }
        }
    }
}

private class InkDraft(initialStrokes: List<InkStroke>) {
    var strokes by mutableStateOf(initialStrokes)
        private set
    val active = mutableStateListOf<InkPoint>()
    private val undo = ArrayDeque<InkUndo>().apply { repeat(initialStrokes.size) { addLast(InkUndo.RemoveStroke) } }
    var canUndo by mutableStateOf(undo.isNotEmpty())
        private set

    fun append(position: Offset, paper: Rect, timeMillis: Long) {
        val point = InkPoint(((position.x - paper.left) / paper.width).coerceIn(0f, 1f),
            ((position.y - paper.top) / paper.height).coerceIn(0f, 1f), MOUSE_PRESSURE, timeMillis.coerceAtLeast(0))
        if (point != active.lastOrNull()) active.add(point)
    }

    fun commit() {
        if (active.isEmpty()) return
        strokes = strokes + listOf(active.toList())
        undo.addLast(InkUndo.RemoveStroke)
        canUndo = true
    }

    fun undo() {
        active.clear()
        strokes = when (val edit = undo.removeLastOrNull() ?: return) {
            InkUndo.RemoveStroke -> strokes.dropLast(1)
            is InkUndo.Restore -> strokes + edit.strokes
        }
        canUndo = undo.isNotEmpty()
    }

    fun clear() {
        active.clear()
        if (strokes.isEmpty()) return
        undo.addLast(InkUndo.Restore(strokes))
        strokes = emptyList()
        canUndo = true
    }
}

internal fun drawPreview(value: String, width: Int, height: Int): BufferedImage =
    drawInkImage(decodeInk(value), width, height)

private fun drawInkImage(strokes: List<InkStroke>, width: Int, height: Int): BufferedImage {
    val image = BufferedImage(width, height, BufferedImage.TYPE_INT_RGB)
    val paper = paperBounds(width.toFloat(), height.toFloat())
    val graphics = image.createGraphics()
    try {
        graphics.setRenderingHint(RenderingHints.KEY_ANTIALIASING, RenderingHints.VALUE_ANTIALIAS_ON)
        graphics.color = java.awt.Color(DESK_RGB)
        graphics.fillRect(0, 0, width, height)
        graphics.color = java.awt.Color(PAPER_RGB)
        val paperShape = Rectangle2D.Float(paper.left, paper.top, paper.width, paper.height)
        graphics.fill(paperShape)
        graphics.clip(paperShape)
        graphics.color = java.awt.Color(INK_RGB)
        for (stroke in strokes) drawStaticStroke(graphics, stroke, paper)
    } finally {
        graphics.dispose()
    }
    return image
}

private fun drawStaticStroke(graphics: Graphics2D, stroke: InkStroke, paper: Rect) {
    var previous: InkPoint? = null
    for (point in stroke) {
        val at = point.positionOn(paper)
        val prior = previous
        if (prior != null) {
            val from = prior.positionOn(paper)
            graphics.stroke = BasicStroke(strokeWidth(paper, (prior.pressure + point.pressure) / 2f),
                BasicStroke.CAP_ROUND, BasicStroke.JOIN_ROUND)
            graphics.draw(Line2D.Float(from.x, from.y, at.x, at.y))
        }
        val diameter = strokeWidth(paper, point.pressure)
        graphics.fill(Ellipse2D.Float(at.x - diameter / 2f, at.y - diameter / 2f, diameter, diameter))
        previous = point
    }
}

private fun DrawScope.drawLiveStroke(stroke: InkStroke, paper: Rect) {
    var previous: InkPoint? = null
    for (point in stroke) {
        val at = point.positionOn(paper)
        val prior = previous
        if (prior != null) {
            drawLine(liveInk, prior.positionOn(paper), at,
                strokeWidth(paper, (prior.pressure + point.pressure) / 2f), StrokeCap.Round)
        }
        drawCircle(liveInk, radius = strokeWidth(paper, point.pressure) / 2f, center = at)
        previous = point
    }
}

private fun paperBounds(width: Float, height: Float): Rect {
    val paperWidth = min(width, height * PAGE_ASPECT_RATIO)
    val paperHeight = paperWidth / PAGE_ASPECT_RATIO
    val left = (width - paperWidth) / 2f
    val top = (height - paperHeight) / 2f
    return Rect(left, top, left + paperWidth, top + paperHeight)
}

private fun InkPoint.positionOn(paper: Rect) = Offset(paper.left + paper.width * x, paper.top + paper.height * y)

private fun strokeWidth(paper: Rect, pressure: Float): Float = paper.height * BASE_STROKE_RATIO * (MIN_PRESSURE_WIDTH + pressure)

internal fun encodeInk(strokes: List<InkStroke>): String {
    fun quantize(value: Float) = (value * COORDINATE_PRECISION).roundToInt() / COORDINATE_PRECISION.toDouble()
    val encoded = JSONArray()
    for (stroke in strokes) {
        val points = JSONArray()
        for ((x, y, pressure, timeMillis) in stroke) {
            points.put(quantize(x)).put(quantize(y)).put(quantize(pressure)).put(timeMillis)
        }
        encoded.put(points)
    }
    return JSONObject().put("version", CONTENT_VERSION).put("strokes", encoded).toString()
}

internal fun decodeInk(value: String): List<InkStroke> {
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
