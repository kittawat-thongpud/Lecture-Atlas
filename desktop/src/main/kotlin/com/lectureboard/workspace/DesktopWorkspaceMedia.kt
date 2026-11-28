package com.lectureboard.workspace

import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.produceState
import androidx.compose.ui.Modifier
import androidx.compose.ui.awt.SwingPanel
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.toComposeImageBitmap
import com.lectureboard.workspace.data.ItemKind
import com.lectureboard.workspace.data.WorkspaceItem
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.swing.Swing
import kotlinx.coroutines.withContext
import org.apache.pdfbox.Loader
import org.apache.pdfbox.rendering.PDFRenderer
import org.jsoup.Jsoup
import org.jsoup.safety.Safelist
import java.awt.Color
import java.awt.Component
import java.awt.image.BufferedImage
import java.io.File
import java.io.IOException
import java.nio.file.AtomicMoveNotSupportedException
import java.nio.file.Files
import java.nio.file.StandardCopyOption.ATOMIC_MOVE
import java.nio.file.StandardCopyOption.REPLACE_EXISTING
import java.util.UUID
import javax.imageio.ImageIO
import javax.swing.JEditorPane
import javax.swing.JFileChooser
import javax.swing.JScrollPane
import javax.swing.filechooser.FileNameExtensionFilter
import javax.swing.text.html.HTMLEditorKit

internal class DesktopWorkspaceMedia(dataDirectory: File) : WorkspaceMedia {
    private val attachments = File(dataDirectory, "attachments")
    private val previews = File(dataDirectory, "canvas-previews")

    suspend fun choosePdf(owner: Component): ImportedPdf? {
        val selected = withContext(Dispatchers.Swing) {
            val picker = JFileChooser().apply {
                dialogTitle = "Import PDF"
                fileFilter = FileNameExtensionFilter("PDF documents", "pdf")
                isAcceptAllFileFilterUsed = false
            }
            if (picker.showOpenDialog(owner) == JFileChooser.APPROVE_OPTION) picker.selectedFile else null
        } ?: return null
        return withContext(Dispatchers.IO) {
            check(selected.isFile && selected.length() > 0 && selected.extension.equals("pdf", ignoreCase = true))
            check(attachments.isDirectory || attachments.mkdirs())
            val fileName = "${UUID.randomUUID()}.pdf"
            val copy = File(attachments, fileName)
            try {
                selected.copyTo(copy)
                ImportedPdf(selected.name, fileName, discard = { copy.delete() })
            } catch (error: Exception) {
                copy.delete()
                throw error
            }
        }
    }

    override suspend fun loadPdf(fileName: String, requestedPage: Int): PdfRaster = withContext(Dispatchers.IO) {
        check(fileName.isNotBlank() && File(fileName).name == fileName)
        Loader.loadPDF(File(attachments, fileName)).use { document ->
            val pageCount = document.numberOfPages
            check(pageCount > 0)
            val page = requestedPage.coerceIn(1, pageCount)
            val crop = document.getPage(page - 1).cropBox
            val scale = WorkspacePolicy.pdfRasterEdge / maxOf(crop.width, crop.height).coerceAtLeast(1f)
            val image = PDFRenderer(document).renderImage(page - 1, scale).toComposeImageBitmap()
            PdfRaster(image, page, pageCount)
        }
    }

    override suspend fun preview(item: WorkspaceItem, profile: PreviewProfile): ImageBitmap? {
        if (item.kind != ItemKind.CANVAS) return null
        val cacheKey = "${item.id}-${item.revision}-${profile.name}-${WorkspacePolicy.previewFormatVersion}.png"
        check(File(cacheKey).name == cacheKey)
        val target = File(previews, cacheKey)
        val cached = withContext(Dispatchers.IO) {
            if (target.isFile) runCatching { ImageIO.read(target)?.toComposeImageBitmap() }.getOrNull() else null
        }
        if (cached != null) return cached

        val image = withContext(Dispatchers.Default) { drawPreview(item.body, profile.width, profile.height) }
        withContext(Dispatchers.IO) {
            if (previews.isDirectory || previews.mkdirs()) runCatching { cachePreview(target, image) }
        }
        return withContext(Dispatchers.Default) { image.toComposeImageBitmap() }
    }

    private fun cachePreview(target: File, image: BufferedImage) {
        val temporary = Files.createTempFile(previews.toPath(), "preview-", ".png")
        try {
            if (!ImageIO.write(image, "png", temporary.toFile())) throw IOException("PNG writer unavailable")
            try {
                Files.move(temporary, target.toPath(), ATOMIC_MOVE, REPLACE_EXISTING)
            } catch (_: AtomicMoveNotSupportedException) {
                Files.move(temporary, target.toPath(), REPLACE_EXISTING)
            }
        } finally {
            Files.deleteIfExists(temporary)
        }
    }

    @Composable
    override fun InkEditor(initialValue: String, onValueChange: (String) -> Unit, modifier: Modifier) {
        DesktopInkEditor(initialValue, onValueChange, modifier)
    }

    @Composable
    override fun HtmlPreview(source: String, modifier: Modifier) {
        if (source.isBlank()) {
            Text("No HTML to preview.")
            return
        }
        val html by produceState("", source) {
            value = withContext(Dispatchers.Default) {
                val safeMarkup = sanitizePreviewHtml(source)
                "<html><body>$safeMarkup</body></html>"
            }
        }
        SwingPanel(
            modifier = modifier,
            factory = {
                val editor = JEditorPane().apply {
                    isEditable = false
                    editorKit = HTMLEditorKit().apply {
                        styleSheet.addRule("body { color: #28223a; background: #f2eef8; margin: 12px; }")
                    }
                    background = Color(0xf2eef8)
                    putClientProperty(JEditorPane.HONOR_DISPLAY_PROPERTIES, true)
                    accessibleContext.accessibleName = "HTML preview"
                }
                JScrollPane(editor).apply { border = null }
            },
            update = { pane ->
                val editor = pane.viewport.view as JEditorPane
                if (editor.getClientProperty("renderedHtml") != html) {
                    editor.text = html
                    editor.caretPosition = 0
                    editor.putClientProperty("renderedHtml", html)
                }
            },
        )
    }
}

// Keep only static formatting. Hyperlinks, images, styles and plugins cannot load resources in the preview.
private val previewMarkup = Safelist.relaxed().removeTags("a", "img")

internal fun sanitizePreviewHtml(source: String): String = Jsoup.clean(source, previewMarkup)
