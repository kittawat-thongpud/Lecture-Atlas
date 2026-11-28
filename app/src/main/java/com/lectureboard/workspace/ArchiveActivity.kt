package com.lectureboard.workspace

import android.app.Application
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.SystemBarStyle
import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.ViewModelProvider
import androidx.lifecycle.viewModelScope
import com.lectureboard.workspace.data.WorkspaceStore

class ArchiveActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val transparent = SystemBarStyle.dark(android.graphics.Color.TRANSPARENT)
        enableEdgeToEdge(statusBarStyle = transparent, navigationBarStyle = transparent)
        val session = ViewModelProvider(this)[AndroidWorkspaceSession::class.java]
        setContent {
            val library = session.model
            val canGoBack by library.canGoBack.collectAsState()
            val openPdf = rememberLauncherForActivityResult(ActivityResultContracts.OpenDocument()) { uri ->
                if (uri != null) library.importPdf { session.media.importPdf(uri) }
            }
            BackHandler(enabled = canGoBack) { library.back() }
            WorkspaceApp(library, requestPdfImport = { openPdf.launch(arrayOf("application/pdf")) })
        }
    }
}

class AndroidWorkspaceSession(application: Application) : AndroidViewModel(application) {
    private val path = application.getDatabasePath(WorkspaceStore.DATABASE_NAME)
        .also { it.parentFile?.mkdirs() }.absolutePath
    internal val media = AndroidWorkspaceMedia(application)
    val model = WorkspaceModel(WorkspaceStore(path), media, viewModelScope)
}
