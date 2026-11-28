package com.lectureboard.workspace

import android.os.SystemClock
import android.view.InputDevice
import android.view.KeyEvent
import android.view.MotionEvent
import android.view.View
import android.view.ViewGroup
import android.webkit.WebView
import androidx.test.core.app.ActivityScenario
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import java.util.concurrent.CompletableFuture
import java.util.concurrent.TimeUnit

@RunWith(AndroidJUnit4::class)
class StylusShortcutTest {
    private fun browser(view: View): WebView? {
        if (view is WebView) return view
        if (view is ViewGroup) for (i in 0 until view.childCount) browser(view.getChildAt(i))?.let { return it }
        return null
    }

    @Test fun singleAndDoubleBarrelPressReachTheActiveCanvas() {
        val instrument = InstrumentationRegistry.getInstrumentation()
        ActivityScenario.launch(MainActivity::class.java).use { scenario ->
            lateinit var web: WebView
            scenario.onActivity { web = requireNotNull(browser(it.window.decorView)) }
            fun evaluate(script: String): String {
                val result = CompletableFuture<String>()
                instrument.runOnMainSync { web.evaluateJavascript(script) { result.complete(it) } }
                return result.get(5, TimeUnit.SECONDS)
            }
            fun awaitCondition(condition: String) {
                val end = SystemClock.uptimeMillis() + TimeUnit.SECONDS.toMillis(12)
                while (evaluate(condition) != "true" && SystemClock.uptimeMillis() < end) SystemClock.sleep(50)
                assertTrue(condition, evaluate(condition) == "true")
            }
            fun press(code: Int) = scenario.onActivity { activity ->
                val now = SystemClock.uptimeMillis()
                activity.window.callback.dispatchKeyEvent(KeyEvent(now, now, KeyEvent.ACTION_DOWN, code, 0))
                activity.window.callback.dispatchKeyEvent(KeyEvent(now, now, KeyEvent.ACTION_UP, code, 0))
            }
            awaitCondition("document.querySelector('#lecture-app-ui')?.dataset.activeScreen === 'library'")
            awaitCondition("!!document.querySelector('#open-app-settings:enabled')")
            fun tapWithPen(selector: String) {
                val center = evaluate("""(() => {
                    const r = document.querySelector('$selector').getBoundingClientRect();
                    return [(r.left + r.width / 2) / innerWidth, (r.top + r.height / 2) / innerHeight];
                })()""").removeSurrounding("[", "]").split(",").map { it.toFloat() }
                val point = MotionEvent.PointerCoords()
                instrument.runOnMainSync {
                    val origin = IntArray(2)
                    web.getLocationOnScreen(origin)
                    point.x = origin[0] + center[0] * web.width
                    point.y = origin[1] + center[1] * web.height
                }
                val tip = MotionEvent.PointerProperties().apply { id = 0; toolType = MotionEvent.TOOL_TYPE_STYLUS }
                val down = SystemClock.uptimeMillis()
                for (action in listOf(MotionEvent.ACTION_DOWN, MotionEvent.ACTION_UP)) {
                    point.pressure = if (action == MotionEvent.ACTION_DOWN) 0.5f else 0f
                    val event = MotionEvent.obtain(down, SystemClock.uptimeMillis(), action, 1, arrayOf(tip),
                        arrayOf(point), 0, 0, 1f, 1f, 0, 0, InputDevice.SOURCE_STYLUS, 0)
                    try { instrument.sendPointerSync(event) } finally { event.recycle() }
                }
            }
            tapWithPen("#open-app-settings")
            awaitCondition("document.querySelector('#app-settings').open")
            tapWithPen("[data-settings-section=shortcuts]")
            awaitCondition("!document.querySelector('#shortcut-options').hidden && !document.querySelector('#shortcut-pen-test').hidden")
            evaluate("document.querySelector('#shortcut-pen-test button').click()")
            press(KeyEvent.KEYCODE_STYLUS_BUTTON_SECONDARY)
            awaitCondition("document.querySelector('#shortcut-pen-test').textContent.includes('Secondary button')")
            evaluate("document.querySelector('[aria-label=\"Close settings\"]').click()")
            awaitCondition("!document.querySelector('#app-settings').open")
            awaitCondition("!!document.querySelector('[aria-label=New]:enabled')")
            evaluate("document.querySelector('[aria-label=New]').click()")
            awaitCondition("document.querySelector('[aria-label=New]').getAttribute('aria-expanded') === 'true'")
            evaluate("document.querySelector('[data-choice=canvas]').click()")
            awaitCondition("document.querySelector('#lecture-app-ui').dataset.activeScreen === 'canvas'")
            // The foreground editor announces its input scope over the WebView message port.
            val primary = KeyEvent.KEYCODE_STYLUS_BUTTON_PRIMARY
            press(primary)
            awaitCondition("document.querySelector('[data-tool=pencil]').getAttribute('aria-pressed') === 'true'")
            press(primary)
            press(primary)
            awaitCondition("document.querySelector('[data-tool=erase]').getAttribute('aria-pressed') === 'true'")
            press(primary)
            press(primary)
            awaitCondition("document.querySelector('[data-tool=pencil]').getAttribute('aria-pressed') === 'true'")
            press(KeyEvent.KEYCODE_STYLUS_BUTTON_SECONDARY)
            awaitCondition("document.querySelector('[data-ink-slot=\"1\"]').getAttribute('aria-pressed') === 'true'")
        }
    }
}
