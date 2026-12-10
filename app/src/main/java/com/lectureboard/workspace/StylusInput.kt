package com.lectureboard.workspace

import android.content.Context
import android.hardware.input.InputManager
import android.net.Uri
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.view.InputDevice
import android.view.KeyEvent
import android.view.MotionEvent
import android.view.ViewConfiguration
import android.webkit.WebMessage
import android.webkit.WebMessagePort
import android.webkit.WebView

internal interface PenEngine {
    fun start()
    fun stop()
    fun key(event: KeyEvent): Boolean
    fun motion(event: MotionEvent)
}

/** The port belongs to the trusted main document. Imported HTML gets no Android interface. */
internal class StylusInput(context: Context) {
    private var port: WebMessagePort? = null
    private var resumed = false
    private var editor: String? = null
    private var enabled = false
    private var lastButton: String? = null
    private var lastDevice = -1
    private var lastTime = 0L
    private var lastWasKey = false
    private val main = Handler(Looper.getMainLooper())
    private val inputManager = context.getSystemService(InputManager::class.java)
    private var reportedPen: Boolean? = null
    private val devices = object : InputManager.InputDeviceListener {
        override fun onInputDeviceAdded(deviceId: Int) = reportPen()
        override fun onInputDeviceChanged(deviceId: Int) = reportPen()
        override fun onInputDeviceRemoved(deviceId: Int) = reportPen()
    }
    private var pendingDevice: Int? = null
    private var primaryTime = 0L
    private val singlePress = Runnable {
        pendingDevice = null
        if (enabled && acceptsButtons()) send("gesture:primary")
    }
    private val engine = createPenEngine(context.applicationContext) { message ->
        if (enabled) send(message)
    }

    fun connect(webView: WebView) {
        disconnect()
        val (local, remote) = webView.createWebMessageChannel()
        port = local
        reportedPen = null
        local.setWebMessageCallback(object : WebMessagePort.WebMessageCallback() {
            override fun onMessage(port: WebMessagePort, message: WebMessage) {
                if (port !== this@StylusInput.port) return
                val next = message.data?.takeIf { it == "canvas" || it == "pdf" || it == "penTest" }
                if (editor != next) cancelSingle()
                editor = next
                reportPen()
                sync()
            }
        })
        webView.postWebMessage(WebMessage("lecture-stylus", arrayOf(remote)), Uri.parse(LectureAssetClient.ORIGIN))
    }

    fun disconnect() {
        editor = null
        sync()
        port?.close()
        port = null
    }

    fun resume(active: Boolean) {
        if (resumed != active) {
            if (active) inputManager.registerInputDeviceListener(devices, main)
            else inputManager.unregisterInputDeviceListener(devices)
        }
        resumed = active
        if (active) reportPen()
        sync()
    }

    private fun reportPen() {
        if (!resumed || port == null) return
        val connected = inputManager.inputDeviceIds.any { id ->
            val device = inputManager.getInputDevice(id)
            device != null && !device.isVirtual &&
                (device.supportsSource(InputDevice.SOURCE_BLUETOOTH_STYLUS) ||
                    Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q && device.isExternal && device.supportsSource(InputDevice.SOURCE_STYLUS))
        }
        if (reportedPen == connected) return
        reportedPen = connected
        send(if (connected) "pen:connected" else "pen:disconnected")
    }

    private fun sync() {
        val active = resumed && editor != null
        if (enabled == active) return
        enabled = active
        if (active) engine?.start() else {
            cancelSingle()
            engine?.stop()
            lastButton = null
            send("reset")
        }
    }

    private fun send(action: String) {
        port?.postMessage(WebMessage(action))
    }

    private fun acceptsButtons() = editor == "canvas" || editor == "penTest"

    fun key(event: KeyEvent): Boolean {
        if (!enabled) return false
        if (engine?.key(event) == true) return true
        if (!acceptsButtons()) return false
        val action = when (event.keyCode) {
            KeyEvent.KEYCODE_STYLUS_BUTTON_PRIMARY -> "gesture:primary"
            KeyEvent.KEYCODE_STYLUS_BUTTON_SECONDARY -> "gesture:secondary"
            else -> return false
        }
        if (event.action == KeyEvent.ACTION_DOWN && event.repeatCount == 0) {
            button(action, event.deviceId, event.eventTime, true)
        }
        return true
    }

    fun motion(event: MotionEvent): Boolean {
        if (!enabled) return false
        engine?.motion(event)
        if (!event.isFromSource(InputDevice.SOURCE_STYLUS) && event.getToolType(0) != MotionEvent.TOOL_TYPE_STYLUS
            && event.getToolType(0) != MotionEvent.TOOL_TYPE_ERASER) return false
        return when (event.actionMasked) {
            MotionEvent.ACTION_SCROLL -> {
                val delta = event.getAxisValue(MotionEvent.AXIS_VSCROLL)
                if (delta == 0f) false else {
                    send(if (delta > 0) "gesture:slideUp" else "gesture:slideDown")
                    true
                }
            }
            MotionEvent.ACTION_BUTTON_PRESS, MotionEvent.ACTION_BUTTON_RELEASE -> {
                if (!acceptsButtons()) return false
                val action = when (event.actionButton) {
                    MotionEvent.BUTTON_STYLUS_PRIMARY -> "gesture:primary"
                    MotionEvent.BUTTON_STYLUS_SECONDARY -> "gesture:secondary"
                    else -> return false
                }
                if (event.actionMasked == MotionEvent.ACTION_BUTTON_PRESS) button(action, event.deviceId, event.eventTime, false)
                true
            }
            else -> false
        }
    }

    private fun button(action: String, device: Int, time: Long, key: Boolean) {
        // Some drivers deliver the same physical press through both Android event families.
        if (lastButton == action && lastDevice == device && lastWasKey != key &&
            time - lastTime in 0L..ViewConfiguration.getTapTimeout().toLong()) {
            lastButton = null
            return
        }
        lastButton = action
        lastDevice = device
        lastWasKey = key
        lastTime = time
        if (action == "gesture:primary") {
            val interval = ViewConfiguration.getDoubleTapTimeout().toLong()
            if (pendingDevice == device && time - primaryTime in 0L..interval) {
                cancelSingle()
                send("gesture:primaryDouble")
                return
            }
            flushSingle()
            pendingDevice = device
            primaryTime = time
            main.postAtTime(singlePress, time + interval)
        } else {
            flushSingle()
            send(action)
        }
    }

    private fun cancelSingle() {
        main.removeCallbacks(singlePress)
        pendingDevice = null
    }

    private fun flushSingle() {
        if (pendingDevice == null) return
        main.removeCallbacks(singlePress)
        singlePress.run()
    }
}
