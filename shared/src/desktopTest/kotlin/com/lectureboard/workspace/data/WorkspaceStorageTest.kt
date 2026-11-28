package com.lectureboard.workspace.data

import androidx.sqlite.driver.bundled.BundledSQLiteDriver
import java.nio.file.Files
import java.util.concurrent.Callable
import java.util.concurrent.CyclicBarrier
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFails
import kotlin.test.assertFalse
import kotlin.test.assertNull
import kotlin.test.assertTrue

class WorkspaceStorageTest {
    @Test
    fun draftAndReferenceRevisionsSurviveReopening() = withDatabase { path ->
        val store = WorkspaceStore(path)
        val boardId = store.create(ItemKind.BOARD, "Lecture", "Published text")
        val pdfId = store.create(ItemKind.PDF, "Reference", fileName = "ref.pdf")
        store.addReference(boardId, pdfId, "3")
        store.addReference(boardId, pdfId, "3")
        store.saveDraft(boardId, "Lecture revised", "Recoverable edit")

        val reopened = WorkspaceStore(path)
        val state = reopened.read()
        val ref = state.references.single()
        assertEquals("3", ref.anchor)
        assertEquals("Published text", state.items.single { it.id == boardId }.body)
        assertEquals(2L, state.items.single { it.id == boardId }.revision)
        assertEquals("ref.pdf", state.items.single { it.id == pdfId }.fileName)
        assertNull(state.items.single { it.id == boardId }.fileName)
        assertEquals(WorkspaceDraft("Lecture revised", "Recoverable edit"), state.drafts[boardId])

        reopened.update(boardId, "Lecture revised", "Recoverable edit")
        reopened.saveDraft(boardId, "Lecture revised", "Recoverable edit")
        reopened.update(boardId, "Lecture revised", "Recoverable edit")
        assertEquals(3L, reopened.read().items.single { it.id == boardId }.revision)
        assertFalse(boardId in reopened.read().drafts)

        reopened.removeReference(ref.id)
        val published = WorkspaceStore(path).read()
        assertTrue(published.references.isEmpty())
        assertEquals(4L, published.items.single { it.id == boardId }.revision)
        BundledSQLiteDriver().open(path).use { db ->
            db.prepare("SELECT revision FROM reference_revisions WHERE board_id = ? ORDER BY revision").use { rows ->
                rows.bindText(1, boardId)
                assertEquals(listOf(2L, 3L), buildList { while (rows.step()) add(rows.getLong(0)) })
            }
        }
    }

    @Test
    fun sharedTagsPersistAndInvalidAssignmentsRollBack() = withDatabase { path ->
        val store = WorkspaceStore(path)
        val boardId = store.create(ItemKind.BOARD, "Board")
        val pdfId = store.create(ItemKind.PDF, "Lecture 4", fileName = "lecture.pdf")
        store.createAndAssignTag(boardId, " Kalman\u00A0Filter ")
        store.createAndAssignTag(pdfId, "kALMAN  fiLTER")
        val tagId = store.read().tags.single().id
        store.assignTag(pdfId, tagId)
        assertFails { store.createAndAssignTag("missing", "Unassigned") }
        assertFails { store.addReference(boardId, "missing", "3") }
        store.renameTag(tagId, "Estimation")

        val state = WorkspaceStore(path).read()
        assertEquals(WorkspaceTag(tagId, "Estimation"), state.tags.single())
        assertEquals(listOf(pdfId), state.search("Lecture", setOf(tagId), ItemKind.PDF).map { it.id })
        assertTrue(state.items.all { it.tagIds == setOf(tagId) && it.revision == 1L })
        assertTrue(state.references.isEmpty())
    }

    @Test
    fun concurrentFirstOpenPreservesBothWrites() = withDatabase { path ->
        val pool = Executors.newFixedThreadPool(2)
        try {
            val start = CyclicBarrier(2)
            val jobs = (1..2).map { index ->
                pool.submit(Callable {
                    start.await(10, TimeUnit.SECONDS)
                    WorkspaceStore(path).create(ItemKind.NOTE, "Note $index")
                })
            }
            val created = jobs.map { it.get(15, TimeUnit.SECONDS) }.toSet()
            assertEquals(created, WorkspaceStore(path).read().items.map { it.id }.toSet())
        } finally {
            pool.shutdownNow()
        }
    }

    private fun withDatabase(test: (String) -> Unit) {
        val directory = Files.createTempDirectory("lecture-workspace-test")
        try {
            test(directory.resolve(WorkspaceStore.DATABASE_NAME).toString())
        } finally {
            directory.toFile().deleteRecursively()
        }
    }
}
