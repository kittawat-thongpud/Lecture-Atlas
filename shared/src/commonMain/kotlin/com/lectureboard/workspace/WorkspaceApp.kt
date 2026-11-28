package com.lectureboard.workspace

import androidx.compose.foundation.Image
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.FilterChip
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Scaffold
import androidx.compose.material3.SnackbarHost
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.darkColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.saveable.rememberSaveableStateHolder
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.lectureboard.workspace.data.ItemKind
import com.lectureboard.workspace.data.WorkspaceItem
import com.lectureboard.workspace.data.WorkspaceState
import com.lectureboard.workspace.data.WorkspaceTag
import com.lectureboard.workspace.data.hasTagNamed
import com.lectureboard.workspace.data.search
import com.lectureboard.workspace.data.suggestTags
import kotlinx.coroutines.CancellationException

private val workspaceColors = darkColorScheme(
    primary = Color(0xffcabeff),
    onPrimary = Color(0xff2e2353),
    secondary = Color(0xffa4dfcc),
    background = Color(0xff17151f),
    surface = Color(0xff201e2c),
    surfaceVariant = Color(0xff302c40),
    outline = Color(0xff938aa6)
)

internal val ItemKind.label: String get() = when (this) {
    ItemKind.BOARD -> "Board"
    ItemKind.NOTE -> "Note"
    ItemKind.CANVAS -> "Canvas"
    ItemKind.PDF -> "PDF"
    ItemKind.HTML -> "HTML"
    ItemKind.SHEET -> "Sheet"
}

private enum class WorkspaceDialog { Create, EditTags, AllTags, Reference }

@Composable
fun WorkspaceApp(model: WorkspaceModel, requestPdfImport: () -> Unit) {
    val workspace by model.workspace.collectAsState()
    val visits by model.visits.collectAsState()
    val editor by model.editor.collectAsState()
    val snackbar = remember { SnackbarHostState() }
    val pages = rememberSaveableStateHolder()
    var retainedKeys by remember { mutableStateOf(visits.map { it.key }.toSet()) }
    val visit = visits.last()
    val current = workspace?.items?.firstOrNull { it.id == visit.resourceId }
    var dialog by rememberSaveable { mutableStateOf<WorkspaceDialog?>(null) }
    var tagItem by rememberSaveable { mutableStateOf<String?>(null) }
    LaunchedEffect(model) { model.messages.collect { snackbar.showSnackbar(it) } }
    LaunchedEffect(visits) {
        val currentKeys = visits.map { it.key }.toSet()
        (retainedKeys - currentKeys).forEach(pages::removeState)
        retainedKeys = currentKeys
        if (visits.size == 1) dialog = dialog?.takeUnless { it == WorkspaceDialog.Reference }
    }

    MaterialTheme(colorScheme = workspaceColors) {
        Scaffold(snackbarHost = { SnackbarHost(snackbar) }) { insets ->
            Column(Modifier.fillMaxSize().padding(insets).imePadding()) {
                Row(
                    Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 4.dp),
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    if (visits.size > 1) {
                        TextButton(onClick = model::back, enabled = editor?.saving != true) {
                            Text(if (editor != null) "Done" else if (visits.size > 2) "Back" else "Library")
                        }
                    }
                    Column(Modifier.weight(1f).padding(horizontal = 8.dp, vertical = 8.dp)) {
                        Text(current?.title ?: "Library", style = MaterialTheme.typography.headlineSmall,
                            maxLines = 1, overflow = TextOverflow.Ellipsis)
                        Text(current?.kind?.label ?: "Lecture Atlas", style = MaterialTheme.typography.labelMedium,
                            color = MaterialTheme.colorScheme.secondary)
                    }
                    if (current == null) {
                        TextButton(onClick = { dialog = WorkspaceDialog.AllTags }) { Text("Tag List") }
                        Button(onClick = { dialog = WorkspaceDialog.Create }, enabled = workspace != null) { Text("New") }
                    } else if (editor == null) {
                        TextButton(onClick = {
                            tagItem = current.id
                            dialog = WorkspaceDialog.EditTags
                        }) { Text("Tags") }
                    }
                }
                HorizontalDivider()
                val state = workspace
                when {
                    state == null -> Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
                        Column(horizontalAlignment = Alignment.CenterHorizontally) {
                            CircularProgressIndicator()
                            TextButton(onClick = { model.refresh() }) { Text("Reload Library") }
                        }
                    }
                    else -> pages.SaveableStateProvider(visit.key) {
                        when {
                            current == null -> Library(state, model, onTags = {
                                tagItem = it
                                dialog = WorkspaceDialog.EditTags
                            })
                            current.kind == ItemKind.BOARD -> BoardPage(current, state, editor, model,
                                onAddReference = { dialog = WorkspaceDialog.Reference })
                            else -> ResourcePage(current, visit.anchor, editor, model)
                        }
                    }
                }
            }
        }
        val state = workspace
        when (dialog) {
            WorkspaceDialog.Create -> CreateResourceDialog(
                close = { dialog = null },
                create = { kind, title ->
                    dialog = null
                    model.create(kind, title)
                },
                importPdf = {
                    dialog = null
                    requestPdfImport()
                }
            )
            WorkspaceDialog.EditTags -> {
                state?.items?.firstOrNull { it.id == tagItem }?.let { item ->
                    TagsDialog(item, state, model, close = { dialog = null })
                }
            }
            WorkspaceDialog.AllTags -> {
                if (state != null) TagListDialog(state, model, close = { dialog = null })
            }
            WorkspaceDialog.Reference -> {
                if (state != null && current?.kind == ItemKind.BOARD) {
                    ReferenceDialog(current, state, close = { dialog = null }, add = { id, anchor ->
                        model.addReference(current.id, id, anchor)
                        dialog = null
                    })
                }
            }
            null -> Unit
        }
    }
}

@Composable
private fun Library(state: WorkspaceState, model: WorkspaceModel, onTags: (String) -> Unit) {
    var query by rememberSaveable { mutableStateOf("") }
    var kind by rememberSaveable { mutableStateOf<ItemKind?>(null) }
    var selectedTags by rememberSaveable { mutableStateOf(listOf<String>()) }
    val items = state.search(query, selectedTags.toSet(), kind)
    Column(Modifier.fillMaxSize().padding(horizontal = 16.dp)) {
        Spacer(Modifier.height(12.dp))
        SearchFilters(query, { query = it }, state.tags, selectedTags, onTags = { selectedTags = it },
            kind = kind, onKind = { kind = it })
        if (items.isEmpty()) {
            Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
                Text(if (state.items.isEmpty()) "Create a Board or import a PDF to get started." else "No matching items.",
                    color = MaterialTheme.colorScheme.onSurfaceVariant)
            }
        } else {
            LazyColumn(verticalArrangement = Arrangement.spacedBy(10.dp), modifier = Modifier.weight(1f)) {
                items(items, key = { it.id }) { resource ->
                    LibraryCard(resource, state.tags, model, onTags = { onTags(resource.id) },
                        onOpen = { model.open(resource.id) },
                        onTagFilter = { tag -> if (tag !in selectedTags) selectedTags += tag })
                }
                item { Spacer(Modifier.height(6.dp)) }
            }
        }
    }
}

@Composable
private fun SearchFilters(
    query: String,
    onQuery: (String) -> Unit,
    tags: List<WorkspaceTag>,
    selectedTags: List<String>,
    onTags: (List<String>) -> Unit,
    kind: ItemKind?,
    onKind: (ItemKind?) -> Unit
) {
    OutlinedTextField(query, onQuery, Modifier.fillMaxWidth(), label = { Text("Search by name") }, singleLine = true)
    Row(Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        FilterChip(selected = kind == null, onClick = { onKind(null) }, label = { Text("All types") })
        ItemKind.entries.forEach { type ->
            FilterChip(selected = kind == type, onClick = { onKind(if (kind == type) null else type) }, label = { Text(type.label) })
        }
    }
    if (tags.isNotEmpty()) {
        Row(Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            tags.forEach { tag ->
                FilterChip(selected = tag.id in selectedTags, onClick = {
                    onTags(if (tag.id in selectedTags) selectedTags - tag.id else selectedTags + tag.id)
                }, label = { Text(tag.name) })
            }
        }
    }
}

@Composable
private fun LibraryCard(
    item: WorkspaceItem,
    tags: List<WorkspaceTag>,
    model: WorkspaceModel,
    onTags: () -> Unit,
    onOpen: () -> Unit,
    onTagFilter: (String) -> Unit
) {
    Card(Modifier.fillMaxWidth(), colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface)) {
        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
            Row(Modifier.weight(1f).clickable(onClick = onOpen).padding(14.dp),
                verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                if (item.kind == ItemKind.CANVAS) {
                    CanvasPreview(item, model, PreviewProfile.Compact, Modifier.size(84.dp, 50.dp))
                }
                Column(Modifier.weight(1f)) {
                    Text(item.kind.label, style = MaterialTheme.typography.labelMedium, color = MaterialTheme.colorScheme.secondary)
                    Text(item.title, style = MaterialTheme.typography.titleMedium, maxLines = 2, overflow = TextOverflow.Ellipsis)
                }
            }
            TextButton(onClick = onTags) { Text("Tags") }
        }
        val attached = tags.filter { it.id in item.tagIds }
        if (attached.isNotEmpty()) {
            Row(
                Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()).padding(start = 12.dp, end = 12.dp, bottom = 6.dp),
                horizontalArrangement = Arrangement.spacedBy(8.dp)
            ) {
                attached.forEach { tag ->
                    FilterChip(selected = false, onClick = { onTagFilter(tag.id) }, label = { Text(tag.name) })
                }
            }
        }
    }
}

@Composable
internal fun CanvasPreview(item: WorkspaceItem, model: WorkspaceModel, profile: PreviewProfile, modifier: Modifier = Modifier) {
    var image by remember(item.id, profile) { mutableStateOf<androidx.compose.ui.graphics.ImageBitmap?>(null) }
    LaunchedEffect(item.id, item.revision, profile) {
        try {
            image = model.preview(item, profile)
        } catch (error: CancellationException) {
            throw error
        } catch (_: Exception) {
            // The previous preview stays visible while the source remains available.
        }
    }
    Surface(modifier, color = MaterialTheme.colorScheme.surfaceVariant, shape = MaterialTheme.shapes.small) {
        val bitmap = image
        if (bitmap != null) Image(bitmap, contentDescription = "Canvas preview", modifier = Modifier.fillMaxSize(), contentScale = ContentScale.Fit)
        else Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) { Text("Canvas", style = MaterialTheme.typography.labelSmall) }
    }
}

@Composable
private fun CreateResourceDialog(close: () -> Unit, create: (ItemKind, String) -> Unit, importPdf: () -> Unit) {
    var type by rememberSaveable { mutableStateOf(ItemKind.BOARD) }
    var name by rememberSaveable { mutableStateOf("") }
    AlertDialog(
        onDismissRequest = close,
        title = { Text("New item") },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                Row(Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    ItemKind.entries.filterNot { it == ItemKind.SHEET }.forEach { kind ->
                        FilterChip(selected = kind == type, onClick = { type = kind }, label = { Text(kind.label) })
                    }
                }
                if (type == ItemKind.PDF) Text("Choose a PDF from this device.")
                else OutlinedTextField(name, { name = it }, label = { Text("Name") }, singleLine = true)
            }
        },
        confirmButton = {
            Button(onClick = { if (type == ItemKind.PDF) importPdf() else create(type, name.trim()) },
                enabled = type == ItemKind.PDF || name.isNotBlank()) { Text(if (type == ItemKind.PDF) "Choose PDF" else "Create") }
        },
        dismissButton = { TextButton(onClick = close) { Text("Cancel") } }
    )
}

@Composable
private fun TagsDialog(item: WorkspaceItem, state: WorkspaceState, model: WorkspaceModel, close: () -> Unit) {
    var input by rememberSaveable(item.id) { mutableStateOf("") }
    val matching = state.suggestTags(input, item.tagIds)
    val assigned = state.tags.filter { it.id in item.tagIds }
    val canCreate = input.isNotBlank() && !state.hasTagNamed(input)
    AlertDialog(
        onDismissRequest = close,
        title = { Text("Tags for ${item.title}") },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                if (assigned.isNotEmpty()) {
                    Row(Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        assigned.forEach { tag ->
                            FilterChip(selected = true, onClick = { model.removeTag(item.id, tag.id) },
                                label = { Text("${tag.name} ×") })
                        }
                    }
                }
                OutlinedTextField(input, { input = it }, label = { Text("Find or create a tag") }, singleLine = true)
                LazyColumn(Modifier.height(160.dp)) {
                    items(matching, key = { it.id }) { tag ->
                        TextButton(onClick = {
                            model.assignTag(item.id, tag.id)
                            input = ""
                        }) { Text(tag.name) }
                    }
                }
            }
        },
        confirmButton = { TextButton(onClick = close) { Text("Done") } },
        dismissButton = {
            if (canCreate) TextButton(onClick = {
                model.createTag(item.id, input)
                input = ""
            }) { Text("Create tag") }
        }
    )
}

@Composable
private fun TagListDialog(state: WorkspaceState, model: WorkspaceModel, close: () -> Unit) {
    var editing by rememberSaveable { mutableStateOf<String?>(null) }
    var name by rememberSaveable { mutableStateOf("") }
    AlertDialog(
        onDismissRequest = close,
        title = { Text(if (editing == null) "Tag List" else "Rename tag") },
        text = {
            if (editing != null) {
                OutlinedTextField(name, { name = it }, label = { Text("Tag name") }, singleLine = true)
            } else if (state.tags.isEmpty()) {
                Text("Tags you create on Library items appear here.")
            } else {
                LazyColumn(Modifier.height(230.dp)) {
                    items(state.tags, key = { it.id }) { tag ->
                        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                            Text(tag.name, Modifier.weight(1f))
                            TextButton(onClick = { editing = tag.id; name = tag.name }) { Text("Rename") }
                        }
                    }
                }
            }
        },
        confirmButton = {
            val tagId = editing
            if (tagId == null) TextButton(onClick = close) { Text("Done") }
            else Button(onClick = { model.renameTag(tagId, name); editing = null }, enabled = name.isNotBlank()) { Text("Save") }
        },
        dismissButton = {
            if (editing != null) TextButton(onClick = { editing = null }) { Text("Cancel") }
        }
    )
}

@Composable
private fun ReferenceDialog(board: WorkspaceItem, state: WorkspaceState, close: () -> Unit, add: (String, String) -> Unit) {
    var query by rememberSaveable { mutableStateOf("") }
    var page by rememberSaveable { mutableStateOf("1") }
    var sourceId by rememberSaveable { mutableStateOf<String?>(null) }
    var type by rememberSaveable { mutableStateOf<ItemKind?>(null) }
    var filters by rememberSaveable { mutableStateOf(listOf<String>()) }
    val source = state.items.firstOrNull { it.id == sourceId }
    AlertDialog(
        onDismissRequest = close,
        title = { Text(if (source == null) "Add reference" else source.title) },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                if (source == null) {
                    SearchFilters(query, { query = it }, state.tags, filters, { filters = it }, type, { type = it })
                    val results = state.search(query, filters.toSet(), type).filter { it.id != board.id }
                    LazyColumn(Modifier.fillMaxWidth().height(172.dp)) {
                        items(results, key = { it.id }) { item ->
                            Row(
                                Modifier.fillMaxWidth().clickable { sourceId = item.id; page = "1" }.padding(vertical = 12.dp),
                                horizontalArrangement = Arrangement.spacedBy(10.dp)
                            ) {
                                Text(item.kind.label, style = MaterialTheme.typography.labelMedium, color = MaterialTheme.colorScheme.secondary)
                                Text(item.title, Modifier.weight(1f))
                            }
                        }
                        if (results.isEmpty()) item { Text("No matching sources.") }
                    }
                } else if (source.kind == ItemKind.PDF) {
                    OutlinedTextField(page, { page = it }, label = { Text("PDF page") }, singleLine = true,
                        keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number))
                } else {
                    Text("This board will open the latest saved version.")
                }
            }
        },
        confirmButton = {
            if (source != null) Button(
                onClick = { add(source.id, if (source.kind == ItemKind.PDF) "page:${page.toInt()}" else "") },
                enabled = source.kind != ItemKind.PDF || (page.toIntOrNull() ?: 0) > 0
            ) { Text("Add reference") }
        },
        dismissButton = { TextButton(onClick = if (source == null) close else ({ sourceId = null })) { Text(if (source == null) "Cancel" else "Back") } }
    )
}
