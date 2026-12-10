package com.lectureboard.workspace

import android.content.ClipData
import android.content.ClipboardManager
import android.net.Uri
import android.util.Base64
import android.webkit.WebMessage
import android.webkit.WebMessagePort
import android.webkit.WebView
import androidx.activity.ComponentActivity
import androidx.core.content.FileProvider
import androidx.lifecycle.lifecycleScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.json.JSONObject
import java.io.ByteArrayOutputStream
import java.io.File
import java.util.UUID

/** Only the top-level local editor receives this port. Never accept a URI from script. */
internal class CanvasClipboard(private val activity: ComponentActivity) {
    private val clipboard = activity.getSystemService(ClipboardManager::class.java)
    private var port: WebMessagePort? = null
    private val authority = activity.packageName + ".clipboard"

    fun connect(view: WebView) {
        close()
        val (local, remote) = view.createWebMessageChannel()
        port = local
        local.setWebMessageCallback(object : WebMessagePort.WebMessageCallback() {
            override fun onMessage(channel: WebMessagePort, message: WebMessage) {
                if (channel !== port) return
                val request = runCatching { JSONObject(message.data ?: "") }.getOrNull() ?: return
                val reply = JSONObject().put("id", request.optString("id"))
                activity.lifecycleScope.launch {
                    try {
                        check(activity.hasWindowFocus())
                        when (request.getString("action")) {
                            "write" -> {
                                val clip = buildClip(request)
                                if (channel !== port) return@launch
                                clipboard.setPrimaryClip(clip)
                            }
                            "read" -> readClip(request, reply)
                        }
                    } catch (_: Exception) {
                        reply.put("error", true)
                    }
                    if (channel === port) channel.postMessage(WebMessage(reply.toString()))
                }
            }
        })
        view.postWebMessage(WebMessage("lecture-clipboard", arrayOf(remote)), Uri.parse(LectureAssetClient.ORIGIN))
    }

    private suspend fun buildClip(request: JSONObject): ClipData = withContext(Dispatchers.IO) {
        val token = UUID.fromString(request.getString("token")).toString()
        val label = "Lecture Atlas " + token
        if (request.has("text")) return@withContext ClipData.newPlainText(label, request.getString("text"))
        val directory = File(activity.cacheDir, "clipboard").apply { mkdirs() }
        val image = File(directory, token + ".png")
        image.writeBytes(Base64.decode(request.getString("image"), Base64.NO_WRAP))
        directory.listFiles()?.filter { it != image && it.lastModified() < System.currentTimeMillis() - CACHE_MS }
            ?.forEach { it.delete() }
        ClipData.newUri(activity.contentResolver, label, FileProvider.getUriForFile(activity, authority, image))
    }

    private suspend fun readClip(request: JSONObject, reply: JSONObject) {
        val clip = clipboard.primaryClip ?: return
        if (clip.itemCount == 0) return
        val token = request.optString("token")
        if (token.isNotEmpty() && clip.description.label?.toString() == "Lecture Atlas " + token) {
            reply.put("token", token)
            return
        }
        val item = clip.getItemAt(0)
        val uri = item.uri
        if (uri?.scheme == "content") withContext(Dispatchers.IO) {
            val resolver = activity.contentResolver
            val type = resolver.getType(uri) ?: clip.description.filterMimeTypes("image/*")?.firstOrNull()
            if (type?.startsWith("image/") == true) {
                val bytes = ByteArrayOutputStream()
                requireNotNull(resolver.openInputStream(uri)).use { input ->
                    val buffer = ByteArray(DEFAULT_BUFFER_SIZE)
                    while (true) {
                        val count = input.read(buffer)
                        if (count < 0) break
                        require(bytes.size() + count <= MAX_IMAGE_BYTES)
                        bytes.write(buffer, 0, count)
                    }
                }
                reply.put("type", type).put("image", Base64.encodeToString(bytes.toByteArray(), Base64.NO_WRAP))
            }
        }
        if (!reply.has("image")) reply.put("text", item.text?.toString())
    }

    fun close() {
        port?.close()
        port = null
    }

    private companion object {
        const val MAX_IMAGE_BYTES = 16 * 1024 * 1024
        const val CACHE_MS = 24L * 60 * 60 * 1000
    }
}
