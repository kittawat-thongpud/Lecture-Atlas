package com.lectureboard.workspace

import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.ServiceConnection
import android.os.Binder
import android.os.IBinder
import android.os.Parcel
import android.util.Log
import android.view.InputDevice
import android.view.KeyEvent
import android.view.MotionEvent

/** The Focus Pen Pro sends gesture keys to editors enrolled with the system pen service. */
internal class FocusPenGestures(
    private val context: Context,
    private val emit: (String) -> Unit,
    private val hasSystemService: Boolean,
) : PenEngine {
    private var session: Session? = null
    private val held = mutableSetOf<Pair<Int, Int>>()

    override fun start() {
        if (session != null) return
        if (!hasSystemService) {
            emit("penService:unavailable")
            return
        }
        val next = Session()
        session = next
        val bound = runCatching { context.bindService(serviceIntent(), next, Context.BIND_AUTO_CREATE) }
            .onFailure { Log.i(TAG, "Pen service unavailable", it) }.getOrDefault(false)
        if (!bound) {
            stop()
            emit("penService:unavailable")
        }
    }

    override fun stop() {
        held.clear()
        val current = session ?: return
        session = null
        current.release()
        runCatching { context.unbindService(current) }
    }

    override fun key(event: KeyEvent): Boolean {
        val device = event.device
        if (event.isFromSource(InputDevice.SOURCE_GAMEPAD) || event.isFromSource(InputDevice.SOURCE_JOYSTICK)
            || device?.supportsSource(InputDevice.SOURCE_GAMEPAD) == true
            || device?.supportsSource(InputDevice.SOURCE_JOYSTICK) == true) return false

        val action = when {
            // Some firmware sends a regular F19 squeeze even without a gesture session.
            event.keyCode == KeyEvent.KEYCODE_F19 && (event.isFromSource(InputDevice.SOURCE_STYLUS)
                || device?.supportsSource(InputDevice.SOURCE_STYLUS) == true
                || device?.name?.contains("stylus", ignoreCase = true) == true) -> "gesture:squeeze"
            session?.ready != true -> return false
            event.keyCode == KeyEvent.KEYCODE_BUTTON_7 -> "gesture:squeeze"
            event.keyCode == KeyEvent.KEYCODE_BUTTON_8 -> "gesture:doubleTap"
            event.keyCode == KeyEvent.KEYCODE_BUTTON_9 -> "gesture:slideUp"
            event.keyCode == KeyEvent.KEYCODE_BUTTON_10 -> "gesture:slideDown"
            else -> return false
        }
        val key = event.deviceId to event.keyCode
        when {
            event.isCanceled || event.action == KeyEvent.ACTION_UP -> held.remove(key)
            event.action != KeyEvent.ACTION_DOWN -> return false
            event.repeatCount == 0 && held.add(key) -> emit(action)
        }
        return true
    }

    override fun motion(event: MotionEvent) = Unit

    private inner class Session : ServiceConnection {
        private var subscribed: IBinder? = null
        private val callback = Binder().apply { attachInterface(null, "$ENGINE.IPencilEngineCallback") }
        var ready = false
            private set

        override fun onServiceConnected(name: ComponentName, service: IBinder) {
            if (session !== this || subscribed != null) return
            runCatching {
                check(service.interfaceDescriptor == DESCRIPTOR)
                val registered = call(service, REGISTER_PACKAGE) {
                    writeStrongBinder(callback)
                    writeString(context.packageName)
                }
                // Older services do not implement registration with a package argument.
                if (registered == null) checkNotNull(call(service, REGISTER) { writeStrongBinder(callback) })
                subscribed = service
                check(setGestures(service, true))
                ready = true
                emit("penService:ready")
            }.onFailure {
                Log.i(TAG, "Pen gesture registration unavailable", it)
                release()
                emit("penService:unavailable")
            }
        }

        fun release() {
            val service = subscribed ?: return
            subscribed = null
            if (ready) runCatching { setGestures(service, false) }
            ready = false
            runCatching { call(service, UNREGISTER) {} }
        }

        override fun onServiceDisconnected(name: ComponentName) {
            if (session !== this) return
            held.clear()
            subscribed = null
            ready = false
            emit("penService:unavailable")
        }

        override fun onBindingDied(name: ComponentName) {
            if (session !== this) return
            stop()
            start()
        }

        override fun onNullBinding(name: ComponentName) {
            if (session === this) {
                stop()
                emit("penService:unavailable")
            }
        }
    }

    private fun setGestures(service: IBinder, enable: Boolean) = call(service, SET_FEATURE) {
        writeInt(TOUCH_GESTURES)
        writeInt(if (enable) 1 else 0)
    } == 0

    private fun call(service: IBinder, operation: Int, arguments: Parcel.() -> Unit): Int? {
        val data = Parcel.obtain()
        val reply = Parcel.obtain()
        try {
            data.writeInterfaceToken(DESCRIPTOR)
            data.arguments()
            if (!service.transact(operation, data, reply, 0)) return null
            reply.readException()
            return if (operation == SET_FEATURE) reply.readInt() else 0
        } finally {
            reply.recycle()
            data.recycle()
        }
    }

    companion object {
        private const val TAG = "LectureAtlasPen"
        private const val PACKAGE = "com.xiaomi.touchservice"
        private const val ENGINE = "$PACKAGE.pencilengine"
        private const val DESCRIPTOR = "$ENGINE.IPencilEngine"
        private const val REGISTER = 1
        private const val REGISTER_PACKAGE = 4
        private const val UNREGISTER = 2
        private const val SET_FEATURE = 3
        private const val TOUCH_GESTURES = 2
        fun serviceIntent() = Intent().setComponent(ComponentName(PACKAGE, "$ENGINE.PencilEngineManagerService"))
    }
}
