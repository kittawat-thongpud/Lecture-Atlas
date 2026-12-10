package com.lectureboard.workspace

import android.Manifest
import android.annotation.SuppressLint
import android.content.ActivityNotFoundException
import android.content.Intent
import android.content.pm.ApplicationInfo
import android.content.pm.PackageManager
import android.content.res.Configuration
import android.graphics.Color
import android.net.Uri
import android.os.Bundle
import android.os.Message
import android.view.KeyEvent
import android.view.MotionEvent
import android.webkit.PermissionRequest
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.Toast
import androidx.activity.ComponentActivity
import androidx.activity.OnBackPressedCallback
import androidx.activity.SystemBarStyle
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import androidx.lifecycle.lifecycleScope
import com.lectureboard.workspace.data.WorkspaceStore
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

class MainActivity : ComponentActivity() {
    private lateinit var browser: WebView
    private val stylus by lazy { StylusInput(this) }
    private val canvasClipboard by lazy { CanvasClipboard(this) }
    private val documentOutput = DocumentOutput(this)
    private var hasArchive = false
    private var selectedFiles: ValueCallback<Array<Uri>>? = null
    private var cameraRequest: PermissionRequest? = null
    private var pendingLink: WebView? = null

    private val chooseFiles = registerForActivityResult(ActivityResultContracts.StartActivityForResult()) { result ->
        val uris = if (result.resultCode == RESULT_OK) {
            val picked = result.data
            val clips = picked?.clipData
            if (clips != null) List(clips.itemCount) { index -> clips.getItemAt(index).uri }
            else listOfNotNull(picked?.data)
        } else emptyList()
        selectedFiles?.onReceiveValue(uris.filter { it.scheme == "content" }.takeIf { it.isNotEmpty() }?.toTypedArray())
        selectedFiles = null
    }
    private val requestCamera = registerForActivityResult(ActivityResultContracts.RequestPermission()) { granted ->
        cameraRequest?.let { if (granted) it.grant(arrayOf(PermissionRequest.RESOURCE_VIDEO_CAPTURE)) else it.deny() }
        cameraRequest = null
    }

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val dark = resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK == Configuration.UI_MODE_NIGHT_YES
        val barColor = getColor(R.color.lecture_chrome)
        val bars = if (dark) SystemBarStyle.dark(Color.TRANSPARENT) else SystemBarStyle.light(Color.TRANSPARENT, barColor)
        enableEdgeToEdge(statusBarStyle = bars, navigationBarStyle = bars)
        if ((applicationInfo.flags and ApplicationInfo.FLAG_DEBUGGABLE) != 0) WebView.setWebContentsDebuggingEnabled(true)
        browser = WebView(this).apply {
            setBackgroundColor(barColor)
            settings.javaScriptEnabled = true
            settings.domStorageEnabled = true
            settings.setSupportMultipleWindows(true)
            settings.allowFileAccess = false
            settings.allowContentAccess = false
            settings.useWideViewPort = true
            isHorizontalScrollBarEnabled = false
            isVerticalScrollBarEnabled = false
            webViewClient = LectureAssetClient(assets, { view -> stylus.connect(view); documentOutput.connect(view); canvasClipboard.connect(view) }) {
                if (hasArchive) startActivity(Intent(this@MainActivity, ArchiveActivity::class.java))
            }
            webChromeClient = inputClient()
        }
        val frame = android.widget.FrameLayout(this).also {
            it.setBackgroundColor(barColor)
            it.addView(browser)
        }
        ViewCompat.setOnApplyWindowInsetsListener(frame) { view, insets ->
            val safe = insets.getInsets(WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout() or WindowInsetsCompat.Type.ime())
            view.setPadding(safe.left, safe.top, safe.right, safe.bottom)
            WindowInsetsCompat.CONSUMED
        }
        setContentView(frame)
        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                browser.evaluateJavascript("typeof window.lectureNavigateBack === 'function' && window.lectureNavigateBack()") { result ->
                    if (result != "true" && !isFinishing && !isDestroyed) finish()
                }
            }
        })
        lifecycleScope.launch {
            hasArchive = withContext(Dispatchers.IO) { previousLibraryExists() }
            val start = Uri.parse(LectureAssetClient.INDEX).buildUpon()
            if (hasArchive) start.appendQueryParameter("archive", "1")
            val hasCamera = packageManager.hasSystemFeature(PackageManager.FEATURE_CAMERA_ANY)
            start.appendQueryParameter("cameraHardware", hasCamera.toString())
            browser.loadUrl(start.build().toString())
        }
    }

    private fun previousLibraryExists(): Boolean {
        val file = getDatabasePath(WorkspaceStore.DATABASE_NAME)
        return file.isFile && runCatching { WorkspaceStore(file.absolutePath).hasItems() }.getOrDefault(false)
    }

    private fun inputClient() = object : WebChromeClient() {
        override fun onCreateWindow(view: WebView, isDialog: Boolean, isUserGesture: Boolean, resultMsg: Message): Boolean {
            if (!isUserGesture) return false
            val transport = resultMsg.obj as? WebView.WebViewTransport ?: return false
            pendingLink?.destroy()
            // Chromium resolves the real link target here, including relative URLs inside an iframe.
            val link = WebView(this@MainActivity)
            link.settings.apply {
                blockNetworkLoads = true
                allowFileAccess = false
                allowContentAccess = false
            }
            link.webViewClient = object : WebViewClient() {
                override fun shouldOverrideUrlLoading(popup: WebView, request: WebResourceRequest): Boolean {
                    if (!request.isForMainFrame || pendingLink !== popup) return true
                    val uri = request.url
                    if (uri.toString() == "about:blank") return false
                    pendingLink = null
                    view.post { popup.destroy() }
                    if (request.method == "GET" && uri.scheme in setOf("https", "http") && !uri.host.isNullOrEmpty()
                        && !LectureAssetClient.isAppOrigin(uri)) {
                        try {
                            startActivity(Intent(Intent.ACTION_VIEW, uri).addCategory(Intent.CATEGORY_BROWSABLE))
                        } catch (_: ActivityNotFoundException) {
                            Toast.makeText(this@MainActivity, "No browser is available to open this link.", Toast.LENGTH_SHORT).show()
                        }
                    }
                    return true
                }
            }
            pendingLink = link
            transport.webView = link
            resultMsg.sendToTarget()
            return true
        }

        override fun onShowFileChooser(view: WebView, callback: ValueCallback<Array<Uri>>, params: FileChooserParams): Boolean {
            selectedFiles?.onReceiveValue(null)
            selectedFiles = callback
            val types = params.acceptTypes.flatMap { it.split(',') }.map(String::trim).filter { '/' in it }.distinct()
            val singleImage = types == listOf("image/*") && params.mode == FileChooserParams.MODE_OPEN && !params.isCaptureEnabled
            val intent = if (singleImage) {
                ActivityResultContracts.PickVisualMedia().createIntent(
                    this@MainActivity, PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.ImageOnly)
                )
            } else Intent(Intent.ACTION_OPEN_DOCUMENT).apply {
                addCategory(Intent.CATEGORY_OPENABLE)
                type = types.singleOrNull() ?: "*/*"
                if (types.size > 1) putExtra(Intent.EXTRA_MIME_TYPES, types.toTypedArray())
                putExtra(Intent.EXTRA_ALLOW_MULTIPLE, params.mode == FileChooserParams.MODE_OPEN_MULTIPLE)
            }
            try {
                chooseFiles.launch(intent)
            } catch (_: ActivityNotFoundException) {
                callback.onReceiveValue(null)
                selectedFiles = null
            }
            return true
        }

        override fun onPermissionRequest(request: PermissionRequest) {
            if (!LectureAssetClient.isAppOrigin(request.origin) || PermissionRequest.RESOURCE_VIDEO_CAPTURE !in request.resources) {
                request.deny()
            } else if (checkSelfPermission(Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED) {
                request.grant(arrayOf(PermissionRequest.RESOURCE_VIDEO_CAPTURE))
            } else if (cameraRequest != null) {
                request.deny()
            } else {
                cameraRequest = request
                requestCamera.launch(Manifest.permission.CAMERA)
            }
        }

        override fun onPermissionRequestCanceled(request: PermissionRequest) {
            if (cameraRequest == request) cameraRequest = null
        }
    }

    // The Android framework delivers keys here before focused views and window shortcuts.
    // ComponentActivity redeclares this public Activity callback with a library restriction.
    @SuppressLint("RestrictedApi")
    override fun dispatchKeyEvent(event: KeyEvent): Boolean =
        stylus.key(event) || super.dispatchKeyEvent(event)

    override fun dispatchGenericMotionEvent(event: MotionEvent): Boolean =
        stylus.motion(event) || super.dispatchGenericMotionEvent(event)

    override fun onPause() {
        stylus.resume(false)
        browser.onPause()
        super.onPause()
    }

    override fun onResume() {
        super.onResume()
        browser.onResume()
        stylus.resume(true)
    }

    override fun onDestroy() {
        canvasClipboard.close()
        documentOutput.close()
        stylus.disconnect()
        pendingLink?.destroy()
        pendingLink = null
        selectedFiles?.onReceiveValue(null)
        selectedFiles = null
        cameraRequest?.deny()
        cameraRequest = null
        (browser.parent as? android.view.ViewGroup)?.removeView(browser)
        browser.destroy()
        super.onDestroy()
    }
}
