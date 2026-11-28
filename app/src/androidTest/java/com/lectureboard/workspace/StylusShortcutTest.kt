package com.lectureboard.workspace

import android.os.SystemClock
import android.view.KeyEvent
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
