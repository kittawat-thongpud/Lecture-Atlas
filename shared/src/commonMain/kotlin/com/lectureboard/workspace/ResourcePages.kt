package com.lectureboard.workspace

import androidx.compose.foundation.Image
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.Card
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.lectureboard.workspace.data.ItemKind
import com.lectureboard.workspace.data.WorkspaceItem
import com.lectureboard.workspace.data.WorkspaceState
import kotlinx.coroutines.CancellationException

private object ReaderPolicy {
    const val initialZoom = 100
    const val maxZoom = 200
    const val zoomStep = 25
    const val sheetPreviewRows = 20
    const val sheetPreviewColumns = 12
}

@Composable
internal fun BoardPage(
    board: WorkspaceItem,
    state: WorkspaceState,
    editor: EditSession?,
    model: WorkspaceModel,
    onAddReference: () -> Unit
) {
    val sources = state.items.associateBy { it.id }
    val references = state.references.filter { it.boardId == board.id }
    LazyColumn(
        Modifier.fillMaxSize().padding(horizontal = 16.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp)
    ) {
        item(key = "board-note") {
            Card(Modifier.fillMaxWidth().padding(top = 12.dp)) {
                Column(Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    Text("Board notes", style = MaterialTheme.typography.titleMedium)
                    if (editor?.itemId == board.id) {
                        EditorPane(board, editor, model)
                    } else {
                        Text(
                            board.body.ifBlank { if (state.drafts.containsKey(board.id)) "Recovered draft" else "Tap to write a note" },
                            Modifier.fillMaxWidth().clickable { model.beginEditing(board, inline = true) }.padding(vertical = 8.dp)
                        )
                        TextButton(onClick = { model.beginEditing(board, inline = true) }) { Text("Edit notes") }
                    }
                }
            }
        }
        item(key = "reference-heading") {
            Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                Text("References", Modifier.weight(1f), style = MaterialTheme.typography.titleMedium)
                TextButton(onClick = { model.finishEditing(onAddReference) }) { Text("Add reference") }
            }
            if (references.isEmpty()) Text("Add an item from your Library.", color = MaterialTheme.colorScheme.onSurfaceVariant)
        }
        items(references, key = { it.id }) { reference ->
            val source = sources[reference.sourceId]
            Card(Modifier.fillMaxWidth()) {
                Column(Modifier.fillMaxWidth().padding(14.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    if (source == null) {
                        Text("Source unavailable")
                        TextButton(onClick = { model.removeReference(reference.id) }) { Text("Remove reference") }
                    } else {
                        val editing = editor?.itemId == source.id && editor.inline
                        Column(Modifier.fillMaxWidth().clickable(enabled = !editing) { model.open(source.id, reference.anchor) }) {
                            Text(source.kind.label + if (reference.anchor.startsWith("page:")) " · Page ${reference.anchor.substringAfter(':')}" else "",
                                style = MaterialTheme.typography.labelMedium, color = MaterialTheme.colorScheme.secondary)
                            Text(source.title, style = MaterialTheme.typography.titleMedium)
                        }
                        if (editing) {
                            Text("Editing the shared source.", style = MaterialTheme.typography.labelMedium)
                            EditorPane(source, editor, model)
                        } else {
                            if (source.kind == ItemKind.CANVAS) {
                                CanvasPreview(source, model, PreviewProfile.Card,
                                    Modifier.fillMaxWidth().height(164.dp).clickable { model.open(source.id, reference.anchor) })
                            } else if (source.kind in listOf(ItemKind.NOTE, ItemKind.BOARD) && source.body.isNotBlank()) {
                                Text(source.body, maxLines = 3, overflow = TextOverflow.Ellipsis)
                            }
                            Row(Modifier.horizontalScroll(rememberScrollState())) {
                                TextButton(onClick = { model.open(source.id, reference.anchor) }) { Text("Open reference") }
                                if (source.kind != ItemKind.BOARD && source.kind != ItemKind.PDF) {
                                    TextButton(onClick = { model.beginEditing(source, inline = true) }) { Text("Edit source") }
                                }
                                TextButton(onClick = { model.finishEditing { model.removeReference(reference.id) } }) {
                                    Text("Remove")
                                }
                            }
                        }
                    }
                }
            }
        }
        item(key = "bottom") { Box(Modifier.height(14.dp)) }
    }
}

@Composable
internal fun ResourcePage(item: WorkspaceItem, anchor: String, editor: EditSession?, model: WorkspaceModel) {
    if (item.kind == ItemKind.PDF) {
        PdfPage(item, anchor, model)
        return
    }
    Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        if (editor?.itemId == item.id) {
            EditorPane(item, editor, model)
        } else {
            Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                Text(item.kind.label, Modifier.weight(1f), style = MaterialTheme.typography.titleMedium)
                Button(onClick = { model.beginEditing(item) }) { Text("Edit") }
            }
            when (item.kind) {
                ItemKind.CANVAS -> CanvasPreview(item, model, PreviewProfile.Card,
                    Modifier.fillMaxWidth().height(260.dp).clickable { model.beginEditing(item) })
                ItemKind.HTML -> HtmlPreview(model.media, item.body)
                ItemKind.SHEET -> SheetPreview(item.body)
                else -> Text(item.body.ifBlank { "Tap Edit to write." })
            }
        }
    }
}

@Composable
private fun EditorPane(item: WorkspaceItem, editor: EditSession, model: WorkspaceModel) {
    var showPreview by rememberSaveable(item.id) { mutableStateOf(false) }
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        OutlinedTextField(editor.title, { model.edit(title = it) }, Modifier.fillMaxWidth(),
            label = { Text("Name") }, enabled = !editor.saving, singleLine = true)
        key(item.id) {
            when (item.kind) {
                ItemKind.CANVAS -> model.media.InkEditor(editor.body, { model.edit(body = it) }, Modifier.fillMaxWidth())
                ItemKind.HTML, ItemKind.SHEET -> {
                    Row {
                        TextButton(onClick = { showPreview = false }, enabled = showPreview) {
                            Text(if (item.kind == ItemKind.HTML) "Source" else "Cells")
                        }
                        TextButton(onClick = { showPreview = true }, enabled = !showPreview) { Text("Preview") }
                    }
                    if (!showPreview) {
                        val label = if (item.kind == ItemKind.HTML) "HTML and CSS" else "Tab-separated cells"
                        OutlinedTextField(editor.body, { model.edit(body = it) }, Modifier.fillMaxWidth(),
                            label = { Text(label) }, enabled = !editor.saving, minLines = 5, maxLines = 12)
                    } else if (item.kind == ItemKind.HTML) HtmlPreview(model.media, editor.body) else SheetPreview(editor.body)
                }
                else -> OutlinedTextField(editor.body, { model.edit(body = it) }, Modifier.fillMaxWidth(),
                    label = { Text("Note") }, enabled = !editor.saving, minLines = 5, maxLines = 14)
            }
        }
        Button(onClick = { model.finishEditing() }, enabled = !editor.saving) {
            Text(if (editor.saving) "Saving…" else "Done")
        }
    }
}

@Composable
private fun HtmlPreview(media: WorkspaceMedia, source: String) {
    if (source.isBlank()) {
        Text("Enter HTML or CSS to see a preview.")
        return
    }
    media.HtmlPreview(source, Modifier.fillMaxWidth().height(280.dp))
}

@Composable
private fun SheetPreview(source: String) {
    if (source.isBlank()) {
        Text("Paste tab-separated cells to preview the table.")
        return
    }
    val rows = source.lineSequence().take(ReaderPolicy.sheetPreviewRows).map {
        it.split('\t', limit = ReaderPolicy.sheetPreviewColumns + 1).take(ReaderPolicy.sheetPreviewColumns)
    }.toList()
    val columns = rows.maxOf { it.size }
    Column(Modifier.horizontalScroll(rememberScrollState())) {
        rows.forEach { row ->
            Row {
                repeat(columns) { index ->
                    Text(row.getOrElse(index) { "" },
                        Modifier.width(112.dp).border(1.dp, MaterialTheme.colorScheme.outlineVariant).padding(8.dp),
                        maxLines = 1, overflow = TextOverflow.Ellipsis)
                }
            }
        }
    }
}

private sealed interface PdfResult {
    data object Loading : PdfResult
    data object Unavailable : PdfResult
    data class Loaded(val page: PdfRaster) : PdfResult
}

@Composable
private fun PdfPage(item: WorkspaceItem, anchor: String, model: WorkspaceModel) {
    var page by rememberSaveable { mutableIntStateOf(anchor.substringAfter("page:", "1").toIntOrNull() ?: 1) }
    var zoom by rememberSaveable { mutableIntStateOf(ReaderPolicy.initialZoom) }
    val result by produceState<PdfResult>(PdfResult.Loading, item.fileName, page) {
        value = PdfResult.Loading
        value = try {
            val name = item.fileName
            if (name == null) PdfResult.Unavailable
            else PdfResult.Loaded(model.media.loadPdf(name, page))
        } catch (error: CancellationException) {
            throw error
        } catch (_: Exception) {
            PdfResult.Unavailable
        }
    }
    val horizontal = rememberScrollState()
    val vertical = rememberScrollState()
    Column(Modifier.fillMaxSize().padding(horizontal = 12.dp, vertical = 8.dp)) {
        when (val content = result) {
            PdfResult.Loading -> Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) { CircularProgressIndicator() }
            PdfResult.Unavailable -> Text("Could not open this PDF. It may be missing or protected.")
            is PdfResult.Loaded -> {
                val raster = content.page
                Row(Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()), verticalAlignment = Alignment.CenterVertically) {
                    TextButton(enabled = raster.page > 1, onClick = { page = raster.page - 1 }) { Text("Previous") }
                    Text("Page ${raster.page} / ${raster.total}", style = MaterialTheme.typography.labelMedium)
                    TextButton(enabled = raster.page < raster.total, onClick = { page = raster.page + 1 }) { Text("Next") }
                    TextButton(enabled = zoom > ReaderPolicy.initialZoom, onClick = { zoom -= ReaderPolicy.zoomStep }) { Text("−") }
                    Text("${zoom}%", style = MaterialTheme.typography.labelMedium)
                    TextButton(enabled = zoom < ReaderPolicy.maxZoom, onClick = { zoom += ReaderPolicy.zoomStep }) { Text("+") }
                }
                BoxWithConstraints(Modifier.fillMaxWidth().weight(1f)) {
                    val width = maxWidth * (zoom.toFloat() / ReaderPolicy.initialZoom)
                    val height = width * (raster.bitmap.height.toFloat() / raster.bitmap.width)
                    Surface(Modifier.fillMaxSize().horizontalScroll(horizontal).verticalScroll(vertical)) {
                        Image(raster.bitmap, "PDF page ${raster.page}", Modifier.width(width).height(height))
                    }
                }
            }
        }
    }
}
