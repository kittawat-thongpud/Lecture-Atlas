package com.lectureboard.workspace.data

import kotlin.test.Test
import kotlin.test.assertEquals

class WorkspaceSearchTest {
    private val kalman = WorkspaceTag("kalman", "Kalman Filter")
    private val related = WorkspaceTag("notes", "Reading about Kalman")
    private val course = WorkspaceTag("course", "วิชา กรองสัญญาณ")
    private val sources = WorkspaceState(
        items = listOf(
            item("canvas", ItemKind.CANVAS, "Kalman Lecture 4", kalman, course),
            item("pdf", ItemKind.PDF, "Lecture 4 — Kalman", kalman),
            item("html", ItemKind.HTML, "Intro to Kalman", related),
        ),
        tags = listOf(related, course, kalman),
    )

    @Test
    fun searchCombinesNameTypeAndAllTags() {
        assertEquals(listOf("pdf"), sources.search("  kALMAN   4 ", setOf(kalman.id), ItemKind.PDF).map { it.id })
        assertEquals(listOf("canvas"), sources.search("lecture", setOf(kalman.id, course.id)).map { it.id })
        assertEquals(emptyList<WorkspaceItem>(), sources.search("missing", setOf(course.id)))
    }

    @Test
    fun tagAutocompleteRanksPrefixesAndOmitsAssignedTags() {
        assertEquals(listOf(kalman, related), sources.suggestTags("KAL"))
        assertEquals(listOf(related), sources.suggestTags("kal", excluding = setOf(kalman.id)))
        assertEquals(listOf(course), sources.suggestTags("  วิชา\u00A0กรอง  "))
    }

    @Test
    fun composedAndDecomposedNamesMatch() {
        val tag = WorkspaceTag("cafe", "Café")
        assertEquals(listOf(tag), WorkspaceState(tags = listOf(tag)).suggestTags("CAFE\u0301"))
    }

    private fun item(id: String, kind: ItemKind, title: String, vararg tags: WorkspaceTag) =
        WorkspaceItem(id, kind, title, "", null, tags.map(WorkspaceTag::id).toSet(), 1, 0)
}
