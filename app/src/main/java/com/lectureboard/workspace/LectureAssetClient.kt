package com.lectureboard.workspace

import android.content.res.AssetManager
import android.net.Uri
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import android.webkit.WebViewClient
import java.io.ByteArrayInputStream
import java.io.IOException

/** Local HTTPS origin for WebView storage, camera, ES modules and recognition workers. */
internal class LectureAssetClient(
    private val assets: AssetManager,
    private val onWorkspaceLoaded: (WebView) -> Unit,
    private val openArchive: () -> Unit,
) : WebViewClient() {

    override fun onPageFinished(view: WebView, url: String) {
        val uri = Uri.parse(url)
        if (isAppOrigin(uri) && uri.path in setOf("/", "/index.html")) onWorkspaceLoaded(view)
    }

    override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
        if (!request.isForMainFrame) return false
        if (request.url.toString() == ARCHIVE && request.hasGesture() && view.url?.let { isAppOrigin(Uri.parse(it)) } == true) {
            openArchive()
        }
        return !(isAppOrigin(request.url) && request.url.path in setOf("/", "/index.html"))
    }

    override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest): WebResourceResponse? {
        val uri = request.url
        if (!isAppOrigin(uri)) {
            // Let Chromium handle remote document resources, redirects, CORS and TLS.
            if (uri.scheme in setOf("https", "http", "blob", "data", "about")) return null
            return failure(403, "Forbidden")
        }
        if (request.method != "GET") return failure(405, "Method Not Allowed")
        val path = uri.path.orEmpty().removePrefix("/").ifEmpty { "index.html" }
        if (path.split('/').any { it.isEmpty() || it == "." || it == ".." } || '\\' in path || '\u0000' in path) {
            return failure(404, "Not Found")
        }
        val stream = try {
            assets.open(path, AssetManager.ACCESS_STREAMING)
        } catch (_: IOException) {
            return failure(404, "Not Found")
        }
        val mime = when (path.substringAfterLast('.').lowercase()) {
            "html" -> "text/html"
            "js", "mjs" -> "text/javascript"
            "css" -> "text/css"
            "json" -> "application/json"
            "wasm" -> "application/wasm"
            "png" -> "image/png"
            "jpg", "jpeg" -> "image/jpeg"
            "svg" -> "image/svg+xml"
            "webp" -> "image/webp"
            "woff" -> "font/woff"
            "woff2" -> "font/woff2"
            "ttf" -> "font/ttf"
            "otf" -> "font/otf"
            "pdf" -> "application/pdf"
            else -> "application/octet-stream"
        }
        val encoding = if (mime.startsWith("text/") || mime == "application/json") "UTF-8" else null
        return WebResourceResponse(mime, encoding, 200, "OK", mapOf("X-Content-Type-Options" to "nosniff"), stream)
    }

    private fun failure(status: Int, reason: String) = WebResourceResponse(
        "text/plain", "UTF-8", status, reason, emptyMap(), ByteArrayInputStream(ByteArray(0))
    )

    companion object {
        private const val HOST = "appassets.androidplatform.net"
        const val ORIGIN = "https://$HOST"
        const val INDEX = "$ORIGIN/index.html"
        private const val ARCHIVE = "https://lecture.invalid/archive"
        fun isAppOrigin(uri: Uri) = uri.scheme == "https" && uri.host == HOST && uri.port in setOf(-1, 443)
    }
}
