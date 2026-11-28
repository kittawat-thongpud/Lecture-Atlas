package com.lectureboard.workspace

import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.ImageBitmap
import com.lectureboard.workspace.data.WorkspaceItem

data class ImportedPdf(val title: String, val fileName: String, val discard: () -> Unit = {})

data class PdfRaster(val bitmap: ImageBitmap, val page: Int, val total: Int)

interface WorkspaceMedia {
    suspend fun preview(item: WorkspaceItem, profile: PreviewProfile): ImageBitmap?
    suspend fun loadPdf(fileName: String, requestedPage: Int): PdfRaster

    @Composable
    fun InkEditor(initialValue: String, onValueChange: (String) -> Unit, modifier: Modifier)

    @Composable
    fun HtmlPreview(source: String, modifier: Modifier)
}
