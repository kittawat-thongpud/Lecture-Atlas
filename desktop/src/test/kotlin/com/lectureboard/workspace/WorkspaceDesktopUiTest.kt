package com.lectureboard.workspace

import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.hasSetTextAction
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onFirst
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTextInput
import com.lectureboard.workspace.data.ItemKind
import com.lectureboard.workspace.data.WorkspaceStore
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

class WorkspaceDesktopUiTest {
    @get:Rule val temp = TemporaryFolder()
    @get:Rule val compose = createComposeRule()

    @Test
    fun opensReferenceReturnsToBoardAndFindsSourceByTagAndName() {
        val directory = temp.newFolder("workspace")
        val store = WorkspaceStore(directory.resolve(WorkspaceStore.DATABASE_NAME).absolutePath)
        val board = store.create(ItemKind.BOARD, "Lecture Plan", "Start here")
        val source = store.create(ItemKind.NOTE, "Kalman Notes", "Read the update equation")
        store.create(ItemKind.NOTE, "Unrelated Notes", "Other notes")
        store.createAndAssignTag(source, "Estimation")
        store.addReference(board, source)
        compose.setContent {
            val scope = rememberCoroutineScope()
            val model = remember { WorkspaceModel(store, DesktopWorkspaceMedia(directory), scope) }
            WorkspaceApp(model, requestPdfImport = {})
        }
        compose.waitUntil(10_000) {
            compose.onAllNodes(hasText("Lecture Plan")).fetchSemanticsNodes().isNotEmpty()
        }

        compose.onNodeWithText("Lecture Plan").performClick()
        compose.onNodeWithText("Open reference").performClick()
        compose.onNodeWithText("Read the update equation").assertIsDisplayed()
        compose.onNodeWithText("Back").performClick()
        compose.onNodeWithText("Start here").assertIsDisplayed()
        compose.onNodeWithText("Library").performClick()

        compose.onAllNodes(hasText("Estimation")).onFirst().performClick()
        compose.onNode(hasSetTextAction()).performTextInput("Kalman")
        compose.onNodeWithText("Kalman Notes").assertIsDisplayed()
        compose.onNodeWithText("Unrelated Notes").assertDoesNotExist()
        compose.onNodeWithText("Lecture Plan").assertDoesNotExist()
    }
}
