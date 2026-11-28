package com.lectureboard.workspace

import com.lectureboard.workspace.data.ItemKind
import com.lectureboard.workspace.data.WorkspaceItem
import com.lectureboard.workspace.data.WorkspaceState
import com.lectureboard.workspace.data.WorkspaceStore
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.cancelAndJoin
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.asSharedFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.Semaphore
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.sync.withPermit
import kotlinx.coroutines.withContext
import kotlin.time.TimeSource

object WorkspacePolicy {
    const val draftQuietMillis = 400L
    const val draftMaxWaitMillis = 2_000L
    const val previewWorkerCount = 1
    const val previewFormatVersion = 1
    const val pdfRasterEdge = 1440
}

enum class PreviewProfile(val width: Int, val height: Int) {
    Compact(240, 135), Card(720, 405)
}

internal data class Visit(val key: String, val resourceId: String? = null, val anchor: String = "")

internal data class EditSession(
    val itemId: String,
    val title: String,
    val body: String,
    val inline: Boolean,
    val saving: Boolean = false
)

class WorkspaceModel(
    private val store: WorkspaceStore,
    val media: WorkspaceMedia,
    private val scope: CoroutineScope,
) {
    private val writes = Mutex()
    private val previewWorkers = Semaphore(WorkspacePolicy.previewWorkerCount)
    private val clockOrigin = TimeSource.Monotonic.markNow()
    private var visitSequence = 0L
    private val _workspace = MutableStateFlow<WorkspaceState?>(null)
    private val _visits = MutableStateFlow(listOf(Visit("library")))
    private val _editor = MutableStateFlow<EditSession?>(null)
    private val _messages = MutableSharedFlow<String>(extraBufferCapacity = 4)
    private var draftJob: Job? = null
    private var dirtySince: Long? = null

    internal val workspace = _workspace.asStateFlow()
    internal val visits = _visits.asStateFlow()
    internal val editor = _editor.asStateFlow()
    internal val messages = _messages.asSharedFlow()
    val canGoBack = combine(visits, editor) { history, edit -> history.size > 1 || edit != null }
        .stateIn(scope, SharingStarted.Eagerly, false)

    init { refresh() }

    internal fun refresh() = launchOperation("Could not open the Library.") {
        writes.withLock { _workspace.value = withContext(Dispatchers.IO) { store.read() } }
    }

    internal fun create(kind: ItemKind, title: String) {
        change("Could not create the item.", { create(kind, title) }) { open(it) }
    }

    fun importPdf(import: suspend () -> ImportedPdf?) {
        launchOperation("Could not import this PDF.") {
            val item = import() ?: return@launchOperation
            val id = writes.withLock {
                val inserted = withContext(Dispatchers.IO) {
                    try {
                        store.create(ItemKind.PDF, item.title, fileName = item.fileName)
                    } catch (error: Exception) {
                        item.discard()
                        throw error
                    }
                }
                _workspace.value = withContext(Dispatchers.IO) { store.read() }
                inserted
            }
            open(id)
        }
    }

    internal fun open(id: String, anchor: String = "") {
        finishEditing {
            if (_workspace.value?.items?.any { it.id == id } == true) {
                _visits.value += Visit("visit-${++visitSequence}", id, anchor)
            }
        }
    }

    fun back() {
        if (_editor.value != null) {
            finishEditing()
        } else if (_visits.value.size > 1) {
            _visits.value = _visits.value.dropLast(1)
        }
    }

    internal fun beginEditing(item: WorkspaceItem, inline: Boolean = false) {
        if (_editor.value?.itemId == item.id) return
        finishEditing {
            val state = _workspace.value ?: return@finishEditing
            val current = state.items.firstOrNull { it.id == item.id } ?: return@finishEditing
            val draft = state.drafts[item.id]
            _editor.value = EditSession(item.id, draft?.title ?: current.title, draft?.body ?: current.body, inline)
        }
    }

    internal fun edit(title: String? = null, body: String? = null) {
        val session = _editor.value ?: return
        if (session.saving) return
        val next = session.copy(title = title ?: session.title, body = body ?: session.body)
        if (next == session) return
        _editor.value = next
        scheduleDraft()
    }

    private fun scheduleDraft() {
        val now = clockOrigin.elapsedNow().inWholeMilliseconds
        val start = dirtySince ?: now.also { dirtySince = it }
        val wait = minOf(WorkspacePolicy.draftQuietMillis, (start + WorkspacePolicy.draftMaxWaitMillis - now).coerceAtLeast(0L))
        draftJob?.cancel()
        draftJob = scope.launch {
            delay(wait)
            val current = _editor.value?.takeUnless { it.saving } ?: return@launch
            dirtySince = null
            try {
                writes.withLock {
                    withContext(Dispatchers.IO) { store.saveDraft(current.itemId, current.title, current.body) }
                }
            } catch (error: CancellationException) {
                throw error
            } catch (_: Exception) {
                _messages.emit("Could not autosave this draft. Your edit is still open.")
            }
        }
    }

    fun finishEditing(after: () -> Unit = {}) {
        val session = _editor.value
        if (session == null) {
            after()
            return
        }
        if (session.saving) return
        _editor.value = session.copy(saving = true)
        val job = draftJob
        scope.launch {
            try {
                job?.cancelAndJoin()
                draftJob = null
                dirtySince = null
                writes.withLock {
                    _workspace.value = withContext(Dispatchers.IO) {
                        val title = session.title.trim().ifBlank {
                            _workspace.value?.items?.firstOrNull { it.id == session.itemId }?.title ?: "Untitled"
                        }
                        store.update(session.itemId, title, session.body)
                        store.read()
                    }
                }
                _editor.value = null
                after()
            } catch (error: CancellationException) {
                throw error
            } catch (_: Exception) {
                _editor.value = session
                _messages.emit("Could not save. Your edit is still open.")
            }
        }
    }

    internal fun assignTag(id: String, tag: String) = change("Could not add the tag.", { assignTag(id, tag) })
    internal fun createTag(id: String, name: String) = change("Could not create the tag.", { createAndAssignTag(id, name) })
    internal fun removeTag(id: String, tag: String) = change("Could not remove the tag.", { removeTag(id, tag) })
    internal fun renameTag(id: String, name: String) = change("Could not rename the tag.", { renameTag(id, name) })
    internal fun addReference(board: String, id: String, anchor: String) =
        change("Could not add the reference.", { addReference(board, id, anchor) })
    internal fun removeReference(id: String) = change("Could not remove the reference.", { removeReference(id) })

    internal suspend fun preview(item: WorkspaceItem, profile: PreviewProfile) =
        previewWorkers.withPermit { media.preview(item, profile) }

    private fun <T> change(message: String, action: WorkspaceStore.() -> T, after: (T) -> Unit = {}) =
        launchOperation(message) {
            val result = writes.withLock {
                val (result, state) = withContext(Dispatchers.IO) { store.action() to store.read() }
                _workspace.value = state
                result
            }
            after(result)
        }

    private fun launchOperation(message: String, action: suspend () -> Unit): Job =
        scope.launch {
            try {
                action()
            } catch (error: CancellationException) {
                throw error
            } catch (_: Exception) {
                _messages.emit(message)
            }
        }

}
