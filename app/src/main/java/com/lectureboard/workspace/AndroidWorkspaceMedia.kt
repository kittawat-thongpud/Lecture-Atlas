package com.lectureboard.workspace

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.pdf.PdfRenderer
import android.net.Uri
import android.os.ParcelFileDescriptor
import android.provider.OpenableColumns
import android.util.AtomicFile
import android.webkit.WebResourceRequest
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.viewinterop.AndroidView
import com.lectureboard.workspace.data.WorkspaceItem
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.io.File
import java.io.IOException
import java.util.UUID
import kotlin.math.roundToInt

internal class AndroidWorkspaceMedia(private val context: Context) : WorkspaceMedia {
    private val attachments = File(context.filesDir, "attachments")
    private val previewDir = File(context.cacheDir, "canvas-previews")

    suspend fun importPdf(uri: Uri): ImportedPdf = withContext(Dispatchers.IO) {
        val name = context.contentResolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)
            ?.use { cursor -> if (cursor.moveToFirst()) cursor.getString(0) else null }
        val title = name?.trim()?.takeIf { it.isNotEmpty() } ?: "Imported PDF"
        val fileName = UUID.randomUUID().toString() + ".pdf"
        val destination = attachment(fileName)
        check(attachments.isDirectory || attachments.mkdirs())
        try {
            val input = context.contentResolver.openInputStream(uri) ?: throw IOException("No file stream")
            input.use { source -> destination.outputStream().use { target -> source.copyTo(target) } }
            check(destination.length() > 0)
            ImportedPdf(title, fileName) { destination.delete() }
        } catch (error: Exception) {
            destination.delete()
            throw error
        }
    }

    override suspend fun preview(item: WorkspaceItem, profile: PreviewProfile): ImageBitmap {
        val target = File(previewDir, "${item.id}-${item.revision}-${profile.name}-${WorkspacePolicy.previewFormatVersion}.png")
        val cached = withContext(Dispatchers.IO) { if (target.isFile) BitmapFactory.decodeFile(target.path) else null }
        if (cached != null) return cached.asImageBitmap()
        val image = withContext(Dispatchers.Default) { renderInkPreview(item.body, profile.width, profile.height) }
        try {
            withContext(Dispatchers.IO) {
                if (previewDir.isDirectory || previewDir.mkdirs()) writePreview(target, image)
            }
        } catch (_: IOException) {
            // Cache writes are optional when the generated image is ready.
        }
        return image.asImageBitmap()
    }

    override suspend fun loadPdf(fileName: String, requestedPage: Int): PdfRaster = withContext(Dispatchers.IO) {
        rasterPdf(attachment(fileName), requestedPage)
    }

    @Composable
    override fun InkEditor(initialValue: String, onValueChange: (String) -> Unit, modifier: Modifier) {
        com.lectureboard.workspace.InkEditor(initialValue, onValueChange, modifier)
    }

    @Composable
    override fun HtmlPreview(source: String, modifier: Modifier) {
        AndroidView(
            factory = { context ->
                WebView(context).apply {
                    settings.javaScriptEnabled = false
                    settings.allowFileAccess = false
                    settings.allowContentAccess = false
                    settings.blockNetworkLoads = true
                    webViewClient = object : WebViewClient() {
                        override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean = true
                    }
                }
            },
            modifier = modifier,
            onRelease = { it.destroy() },
            update = { view ->
                if (view.tag != source) {
                    view.tag = source
                    view.loadDataWithBaseURL(null, source, "text/html", "UTF-8", null)
                }
            }
        )
    }

    private fun attachment(name: String): File = File(attachments, File(name).name)

    private fun writePreview(target: File, image: Bitmap) {
        val file = AtomicFile(target)
        val stream = file.startWrite()
        try {
            if (!image.compress(Bitmap.CompressFormat.PNG, 100, stream)) throw IOException("PNG encoding failed")
            file.finishWrite(stream)
        } catch (error: Exception) {
            file.failWrite(stream)
            throw error
        }
    }

    private fun rasterPdf(file: File, requestedPage: Int): PdfRaster {
        val descriptor = ParcelFileDescriptor.open(file, ParcelFileDescriptor.MODE_READ_ONLY)
        val renderer = try {
            PdfRenderer(descriptor)
        } catch (error: Exception) {
            descriptor.close()
            throw error
        }
        return renderer.use {
            val total = it.pageCount
            check(total > 0)
            val number = requestedPage.coerceIn(1, total)
            it.openPage(number - 1).use { page ->
                val scale = WorkspacePolicy.pdfRasterEdge.toFloat() / maxOf(page.width, page.height)
                val bitmap = Bitmap.createBitmap((page.width * scale).roundToInt().coerceAtLeast(1),
                    (page.height * scale).roundToInt().coerceAtLeast(1), Bitmap.Config.ARGB_8888)
                bitmap.eraseColor(android.graphics.Color.WHITE)
                page.render(bitmap, null, null, PdfRenderer.Page.RENDER_MODE_FOR_DISPLAY)
                PdfRaster(bitmap.asImageBitmap(), number, total)
            }
        }
    }
}
