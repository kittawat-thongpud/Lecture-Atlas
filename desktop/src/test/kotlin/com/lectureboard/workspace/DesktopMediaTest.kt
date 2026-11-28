package com.lectureboard.workspace

import androidx.compose.ui.graphics.toPixelMap
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNotEquals
import kotlin.test.assertTrue
import kotlinx.coroutines.runBlocking
import org.apache.pdfbox.pdmodel.PDDocument
import org.apache.pdfbox.pdmodel.PDPage
import org.apache.pdfbox.pdmodel.PDPageContentStream
import org.apache.pdfbox.pdmodel.common.PDRectangle
import org.junit.Rule
import org.junit.rules.TemporaryFolder

class DesktopMediaTest {
    @get:Rule val temporary = TemporaryFolder()

    @Test
    fun androidInkFixtureRetainsCoordinatesPressureAndTime() {
        val androidBody = """{"version":1,"strokes":[[0.25,0.5,0.35,0,0.75,0.5,0.9,17]]}"""
        val strokes = decodeInk(androidBody)
        assertEquals(
            listOf(listOf(InkPoint(0.25f, 0.5f, 0.35f, 0), InkPoint(0.75f, 0.5f, 0.9f, 17))),
            strokes,
        )
        assertEquals(strokes, decodeInk(encodeInk(strokes)))
        val rendered = drawPreview(androidBody, 240, 150)
        val blank = drawPreview("", 240, 150)
        assertNotEquals(blank.getRGB(120, 75), rendered.getRGB(120, 75))
    }

    @Test
    fun pdfReaderRendersTheRequestedPageAndClampsToAnExistingPage() = runBlocking {
        val directory = temporary.newFolder("workspace")
        val file = directory.resolve("attachments/lecture.pdf").apply { parentFile.mkdirs() }
        PDDocument().use { doc ->
            for (index in 1..2) {
                val page = PDPage(PDRectangle(200f, 100f)).also(doc::addPage)
                PDPageContentStream(doc, page).use { content ->
                    if (index == 1) content.setNonStrokingColor(1f, 0f, 0f)
                    else content.setNonStrokingColor(0f, 0f, 1f)
                    content.addRect(0f, 0f, 200f, 100f)
                    content.fill()
                }
            }
            doc.save(file)
        }
        val media = DesktopWorkspaceMedia(directory)
        val first = media.loadPdf(file.name, 0)
        val second = media.loadPdf(file.name, 7)
        assertEquals(1, first.page)
        assertEquals(2, second.page)
        assertEquals(2, second.total)
        assertEquals(WorkspacePolicy.pdfRasterEdge, second.bitmap.width)
        val red = first.bitmap.toPixelMap(startX = 40, startY = 40, width = 1, height = 1)[0, 0]
        val blue = second.bitmap.toPixelMap(startX = 40, startY = 40, width = 1, height = 1)[0, 0]
        assertTrue(red.red > red.blue)
        assertTrue(blue.blue > blue.red)
    }

    @Test
    fun htmlPreviewKeepsFormattingWithoutRemoteOrExecutableMarkup() {
        val html = sanitizePreviewHtml("""
            <h1>Report</h1><a href="https://example.invalid/">Source label</a>
            <img src="file:///do-not-read.png"><p style="background:url(https://example.invalid/)">Body</p>
            <script>alert('preview')</script>
        """.trimIndent())
        assertTrue("<h1>Report</h1>" in html)
        assertTrue("Source label" in html)
        assertFalse("https:" in html || "file:" in html || "<script" in html || "<img" in html || "style=" in html)
    }
}
