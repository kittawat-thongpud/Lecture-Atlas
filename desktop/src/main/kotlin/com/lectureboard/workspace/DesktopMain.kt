package com.lectureboard.workspace

import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.foundation.layout.Column
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.input.key.KeyEventType
import androidx.compose.ui.input.key.isAltPressed
import androidx.compose.ui.input.key.key
import androidx.compose.ui.input.key.type
import androidx.compose.ui.unit.DpSize
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.Window
import androidx.compose.ui.window.application
import androidx.compose.ui.window.rememberWindowState
import com.lectureboard.workspace.data.WorkspaceStore
import java.io.File
import java.util.Locale
import javax.swing.JOptionPane

fun main() {
    val dataDirectory = workspaceDirectory().apply { mkdirs() }
    val resources = File(requireNotNull(System.getProperty("compose.application.resources.dir")))
    val database = File(dataDirectory, WorkspaceStore.DATABASE_NAME)
    val hasArchive = database.isFile && WorkspaceStore(database.absolutePath).hasItems()
    val window = ProcessBuilder(
        resources.resolve("windows/WorkspaceWindow.exe").absolutePath,
        resources.resolve("web").absolutePath,
        dataDirectory.resolve("WebView").absolutePath,
        if (hasArchive) "archive" else "home",
    ).redirectError(ProcessBuilder.Redirect.INHERIT).start()
    window.outputStream.bufferedWriter().use { replies ->
        window.inputStream.bufferedReader().useLines { messages ->
            messages.forEach { message ->
                if (message == "OPEN_ARCHIVE" && hasArchive) {
                    openArchive(dataDirectory)
                    if (window.isAlive) {
                        replies.appendLine("ARCHIVE_CLOSED")
                        replies.flush()
                    }
                }
            }
        }
    }
    if (window.waitFor() != 0) {
        JOptionPane.showMessageDialog(null, "The workspace could not start. Extract the full Lecture Atlas package and open it again.", "Lecture Atlas", JOptionPane.ERROR_MESSAGE)
    }
}

private fun openArchive(dataDirectory: File) = application(exitProcessOnExit = false) {
    val scope = rememberCoroutineScope()
    val media = remember { DesktopWorkspaceMedia(dataDirectory) }
    val model = remember {
        val database = WorkspaceStore(File(dataDirectory, WorkspaceStore.DATABASE_NAME).absolutePath)
        WorkspaceModel(database, media, scope)
    }
    val canGoBack by model.canGoBack.collectAsState()
    Window(
        onCloseRequest = { model.finishEditing { exitApplication() } },
        title = "Earlier Library · Lecture Atlas",
        state = rememberWindowState(size = DpSize(1180.dp, 820.dp)),
        onKeyEvent = { event ->
            val isBack = canGoBack && event.type == KeyEventType.KeyUp &&
                (event.key == Key.Escape || (event.isAltPressed && event.key == Key.DirectionLeft))
            if (isBack) model.back()
            isBack
        },
    ) {
        Column {
            TextButton(onClick = { model.finishEditing { exitApplication() } }) { Text("← Back to app") }
            WorkspaceApp(model, requestPdfImport = { model.importPdf { media.choosePdf(window) } })
        }
    }
}

private fun workspaceDirectory(): File {
    val override = System.getenv("LECTURE_BOARD_DATA_DIR")?.takeIf { it.isNotBlank() }
    if (override != null) return File(override).absoluteFile

    val home = File(System.getProperty("user.home"))
    val os = System.getProperty("os.name").lowercase(Locale.ROOT)
    val dataRoot = when {
        os.startsWith("windows") -> File(System.getenv("LOCALAPPDATA") ?: File(home, "AppData/Local").path)
        os.startsWith("mac") -> File(home, "Library/Application Support")
        else -> File(System.getenv("XDG_DATA_HOME") ?: File(home, ".local/share").path)
    }
    return File(dataRoot, "LectureBoard/Workspace").absoluteFile
}
