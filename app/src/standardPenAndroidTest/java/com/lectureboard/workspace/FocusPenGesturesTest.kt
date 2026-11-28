package com.lectureboard.workspace

import android.content.Context
import android.content.ContextWrapper
import android.content.Intent
import android.content.ServiceConnection
import android.os.Binder
import android.os.Parcel
import android.view.InputDevice
import android.view.KeyEvent
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith

@RunWith(AndroidJUnit4::class)
class FocusPenGesturesTest {
    private val descriptor = "com.xiaomi.touchservice.pencilengine.IPencilEngine"
    private val activityContext = InstrumentationRegistry.getInstrumentation().targetContext
    private lateinit var connection: ServiceConnection
    private val context = object : ContextWrapper(activityContext) {
        override fun bindService(intent: Intent, conn: ServiceConnection, flags: Int): Boolean {
            assertEquals("com.xiaomi.touchservice", intent.component?.packageName)
            connection = conn
            return true
        }
        override fun unbindService(conn: ServiceConnection) { assertSame(connection, conn) }
    }
    private val actions = mutableListOf<String>()
    private val pen = FocusPenGestures(context, actions::add, true)
    private val component = requireNotNull(FocusPenGestures.serviceIntent().component)
    private val calls = mutableListOf<String>()

    private fun service(allow: Boolean) = object : Binder() {
        init { attachInterface(null, descriptor) }
        override fun onTransact(code: Int, data: Parcel, reply: Parcel?, flags: Int): Boolean {
            data.enforceInterface(descriptor)
            requireNotNull(reply).writeNoException()
            when (code) {
                4 -> {
                    assertNotNull(data.readStrongBinder())
                    assertEquals(context.packageName, data.readString())
                    calls.add("register")
                }
                3 -> {
                    assertEquals(2, data.readInt())
                    calls.add(if (data.readInt() == 1) "enable" else "disable")
                    reply.writeInt(if (allow) 0 else 1)
                }
                2 -> calls.add("unregister")
                else -> return false
            }
            return true
        }
    }

    private fun key(code: Int, source: Int = InputDevice.SOURCE_KEYBOARD,
                    action: Int = KeyEvent.ACTION_DOWN, repeat: Int = 0) =
        pen.key(KeyEvent(1, 1, action, code, repeat, 0, -1, 0, 0, source))

    @Test fun gesturesReachTheEditorOnlyInAnAcceptedSession() {
        pen.start()
        assertFalse(key(KeyEvent.KEYCODE_BUTTON_7))
        connection.onServiceConnected(component, service(true))
        assertTrue(key(KeyEvent.KEYCODE_BUTTON_7))
        assertTrue(key(KeyEvent.KEYCODE_BUTTON_7, repeat = 1))
        assertTrue(key(KeyEvent.KEYCODE_BUTTON_7, action = KeyEvent.ACTION_UP))
        assertTrue(key(KeyEvent.KEYCODE_BUTTON_9))
        assertTrue(key(KeyEvent.KEYCODE_BUTTON_10))
        assertFalse(key(KeyEvent.KEYCODE_BUTTON_8))
        assertFalse(key(KeyEvent.KEYCODE_BUTTON_9, InputDevice.SOURCE_GAMEPAD))
        assertEquals(listOf("gesture:squeeze", "gesture:slideUp", "gesture:slideDown"), actions)
        pen.stop()
        connection.onServiceConnected(component, service(true))
        assertFalse(key(KeyEvent.KEYCODE_BUTTON_10))
        assertEquals(listOf("register", "enable", "disable", "unregister"), calls)
    }

    @Test fun refusedGestureRegistrationLeavesKeyboardAndInkAvailable() {
        pen.start()
        connection.onServiceConnected(component, service(false))
        assertFalse(key(KeyEvent.KEYCODE_BUTTON_7))
        assertFalse(key(KeyEvent.KEYCODE_F19))
        assertTrue(key(KeyEvent.KEYCODE_F19, InputDevice.SOURCE_STYLUS))
        assertEquals(listOf("gesture:squeeze"), actions)
        pen.stop()
        assertEquals(listOf("register", "enable", "unregister"), calls)
    }
}
