package com.lectureboard.workspace

import android.app.Activity
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Bundle
import android.os.CancellationSignal
import android.os.ParcelFileDescriptor
import android.print.PageRange
import android.print.PrintAttributes
import android.print.PrintDocumentAdapter
import android.print.PrintManager
import android.util.Base64
import android.webkit.WebMessage
import android.webkit.WebMessagePort
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.activity.ComponentActivity
import androidx.activity.result.contract.ActivityResultContracts
import androidx.lifecycle.lifecycleScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.json.JSONObject
import java.io.File
import java.util.UUID
import kotlin.math.roundToInt

/** The editor alone receives the channel. Embedded lecture HTML has no native file access. */
internal class DocumentOutput(private val activity: ComponentActivity) {
    private class Task(val id: String, val action: String, val name: String, val mime: String,
                       val size: Long, val file: File, val paper: PrintAttributes.MediaSize?) {
        val out = file.outputStream().buffered()
        var received = 0L
        var awaitingChunk = false
    }

    private val printViews = mutableMapOf<WebView, File>()
    private var port: WebMessagePort? = null
    private var pending: Task? = null
    private var pickerId: String? = null
    private val destination = activity.registerForActivityResult(ActivityResultContracts.StartActivityForResult()) { result ->
        val id = pickerId
        pickerId = null
        val task = pending?.takeIf { it.id == id } ?: return@registerForActivityResult
        val uri = result.data?.data
        if (result.resultCode != Activity.RESULT_OK || uri == null) finish(task, "cancelled")
        else activity.lifecycleScope.launch {
            try {
                withContext(Dispatchers.IO) {
                    require(uri.scheme == "content")
                    val stream = activity.contentResolver.openOutputStream(uri, "wt") ?: error("Could not open the destination.")
                    stream.use { output -> task.file.inputStream().use { input -> input.copyTo(output) } }
                }
                finish(task, "done")
            } catch (e: Exception) { finish(task, "error", e.message) }
        }
    }

    fun connect(view: WebView) {
        disconnect()
        val (local, remote) = view.createWebMessageChannel()
        port = local
        local.setWebMessageCallback(object : WebMessagePort.WebMessageCallback() {
            override fun onMessage(channel: WebMessagePort, message: WebMessage) {
                if (channel !== port) return
                val msg = runCatching { JSONObject(message.data ?: "") }.getOrNull() ?: return
                val id = msg.optString("id")
                if (runCatching { UUID.fromString(id) }.isFailure) return
                try {
                    when (val action = msg.getString("action")) {
                        "save", "print" -> begin(id, action, msg)
                        "chunk" -> pending?.takeIf { it.id == id && it.awaitingChunk }?.let { chunk(it, msg.getString("data")) }
                        "cancel" -> pending?.takeIf { it.id == id }?.let { finish(it, "cancelled") }
                    }
                } catch (e: Exception) {
                    val task = pending
                    if (task?.id == id) finish(task, "error", e.message) else reply(id, "error", e.message)
                }
            }
        })
        view.postWebMessage(WebMessage("lecture-output", arrayOf(remote)), Uri.parse(LectureAssetClient.ORIGIN))
    }

    private fun begin(id: String, action: String, msg: JSONObject) {
        check(pending == null && pickerId == null) { "Finish the current export first." }
        val mime = msg.getString("type")
        require(if (action == "print") mime == "text/html" else mime in setOf("application/pdf", "image/png", "text/html", "text/plain", "application/octet-stream"))
        val size = msg.getLong("size")
        require(size >= 0)
        val paper = msg.optJSONArray("paper")?.let {
            val w = (it.getDouble(0) * 1000 / 72).roundToInt()
            val h = (it.getDouble(1) * 1000 / 72).roundToInt()
            if (w > 0 && h > 0) PrintAttributes.MediaSize("LECTURE_PAPER", "Document paper", w, h) else null
        }
        val file = File.createTempFile("lecture-output-", ".tmp", activity.cacheDir)
        val task = Task(id, action, msg.getString("name").take(180), mime, size, file, paper)
        pending = task
        requestChunk(task)
    }

    private fun requestChunk(task: Task) {
        task.awaitingChunk = true
        reply(task.id, "read")
    }

    private fun chunk(task: Task, encoded: String) {
        task.awaitingChunk = false
        require(encoded.length <= MAX_ENCODED_CHUNK)
        activity.lifecycleScope.launch {
            try {
                val count = withContext(Dispatchers.IO) {
                    val bytes = Base64.decode(encoded, Base64.NO_WRAP)
                    require(task.received + bytes.size <= task.size && (bytes.isNotEmpty() || task.size == 0L))
                    task.out.write(bytes)
                    if (task.received + bytes.size == task.size) task.out.close()
                    bytes.size
                }
                if (pending !== task) return@launch
                task.received += count
                if (task.received < task.size) requestChunk(task)
                else if (task.action == "print") print(task)
                else {
                    pickerId = task.id
                    try {
                        destination.launch(Intent(Intent.ACTION_CREATE_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE)
                            .setType(task.mime).putExtra(Intent.EXTRA_TITLE, task.name))
                    } catch (e: Exception) { pickerId = null; throw e }
                }
            } catch (e: Exception) { finish(task, "error", e.message) }
        }
    }

    private fun print(task: Task) {
        val view = WebView(activity)
        val url = "https://print.lecture.invalid/" + task.id
        printViews[view] = task.file
        view.settings.allowFileAccess = false
        view.settings.allowContentAccess = false
        view.webViewClient = object : WebViewClient() {
            override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest) = request.isForMainFrame
            override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest): WebResourceResponse? {
                if (request.url.toString() == url) return WebResourceResponse("text/html", "utf-8", task.file.inputStream())
                return super.shouldInterceptRequest(view, request)
            }
            override fun onPageFinished(view: WebView, loaded: String) {
                if (loaded != url || pending !== task) return
                try {
                    val delegate = view.createPrintDocumentAdapter(task.name)
                    val adapter = object : PrintDocumentAdapter() {
                        override fun onStart() = delegate.onStart()
                        override fun onLayout(old: PrintAttributes?, new: PrintAttributes?, signal: CancellationSignal?, cb: LayoutResultCallback?, extras: Bundle?) =
                            delegate.onLayout(old, new, signal, cb, extras)
                        override fun onWrite(pages: Array<out PageRange>?, destination: ParcelFileDescriptor?, signal: CancellationSignal?, cb: WriteResultCallback?) =
                            delegate.onWrite(pages, destination, signal, cb)
                        override fun onFinish() {
                            try { delegate.onFinish() } finally { disposePrint(view) }
                        }
                    }
                    val attrs = PrintAttributes.Builder().setMediaSize(task.paper ?: PrintAttributes.MediaSize.ISO_A4)
                        .setMinMargins(PrintAttributes.Margins.NO_MARGINS).build()
                    val manager = activity.getSystemService(Context.PRINT_SERVICE) as PrintManager
                    manager.print(task.name, adapter, attrs)
                    finish(task, "done", keepFile = true)
                } catch (e: Exception) { finish(task, "error", e.message) }
            }
        }
        view.loadUrl(url)
    }

    private fun disposePrint(view: WebView) {
        val file = printViews.remove(view) ?: return
        view.destroy()
        file.delete()
    }

    private fun reply(id: String, action: String, message: String? = null) {
        port?.postMessage(WebMessage(JSONObject().put("id", id).put("action", action).put("message", message).toString()))
    }

    private fun finish(task: Task, action: String, message: String? = null, keepFile: Boolean = false) {
        if (pending !== task) return
        pending = null
        runCatching { task.out.close() }
        if (!keepFile) {
            printViews.entries.find { it.value == task.file }?.key?.let(::disposePrint)
            task.file.delete()
        }
        reply(task.id, action, message)
    }

    private fun disconnect() {
        port?.close()
        port = null
        pending?.let { finish(it, "cancelled") }
    }

    fun close() {
        disconnect()
        printViews.keys.toList().forEach(::disposePrint)
    }

    companion object {
        private const val MAX_ENCODED_CHUNK = 128 * 1024 // 96 KiB of raw file data
    }
}
