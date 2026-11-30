/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

package mozilla.components.feature.webnotifications

import android.content.Intent
import android.os.Parcelable
import androidx.test.ext.junit.runners.AndroidJUnit4
import mozilla.components.concept.engine.Engine
import mozilla.components.feature.intent.processing.IntentProcessor
import mozilla.components.support.test.any
import mozilla.components.support.test.mock
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.mockito.Mockito.doReturn
import org.mockito.Mockito.never
import org.mockito.Mockito.verify

@RunWith(AndroidJUnit4::class)
class WebNotificationIntentProcessorTest {
    private val engine: Engine = mock()
    private val processor = WebNotificationIntentProcessor(engine)

    @Test
    fun `GIVEN an Intent WHEN it contains a parcelable with our private key THEN processing is successful`() {
        val notification = mock<Parcelable>()
        val intent = Intent().putExtra(NativeNotificationBridge.EXTRA_ON_CLICK, notification)

        val result = processor.process(intent)

        assertTrue(result)
    }

    @Test
    fun `GIVEN an Intent WHEN it does not contain a parcelable with our private key THEN fail at processing the intent`() {
        val intent = Intent()

        val result = processor.process(intent)

        assertFalse(result)
    }

    @Test
    fun `GIVEN an Intent WHEN it contains a parcelable with our private key THEN delegate the engine to handle it`() {
        val notification = mock<Parcelable>()
        val intent = Intent().putExtra(NativeNotificationBridge.EXTRA_ON_CLICK, notification)

        processor.process(intent)

        verify(engine).handleWebNotificationClick(notification, action = null)
    }

    @Test
    fun `GIVEN an Intent WHEN it contains a parcelable with our private key and action THEN delegate the engine to handle it`() {
        val notification = mock<Parcelable>()
        val intent =
            Intent().apply {
                putExtra(NativeNotificationBridge.EXTRA_ON_CLICK, notification)
                action = "foo"
            }

        processor.process(intent)

        verify(engine).handleWebNotificationClick(notification, action = "foo")
    }

    @Test
    fun `GIVEN an Intent WHEN it contains an action extra THEN delegate the engine to handle that action`() {
        val notification = mock<Parcelable>()
        val intent =
            Intent().apply {
                putExtra(NativeNotificationBridge.EXTRA_ON_CLICK, notification)
                putExtra(NativeNotificationBridge.EXTRA_ON_CLICK_ACTION, "foo")
            }

        processor.process(intent)

        verify(engine).handleWebNotificationClick(notification, action = "foo")
    }

    @Test
    fun `GIVEN an Intent WHEN it has an empty action extra THEN the Intent action is not used as the action`() {
        val notification = mock<Parcelable>()
        val intent =
            Intent("other.action").apply {
                putExtra(NativeNotificationBridge.EXTRA_ON_CLICK, notification)
                putExtra(NativeNotificationBridge.EXTRA_ON_CLICK_ACTION, null as String?)
            }

        processor.process(intent)

        verify(engine).handleWebNotificationClick(notification, action = null)
    }

    @Test
    fun `GIVEN a launch processor WHEN it processes the intent THEN delegate the click to the engine`() {
        val launchProcessor: IntentProcessor = mock()
        val notification = mock<Parcelable>()
        val intent = Intent().putExtra(NativeNotificationBridge.EXTRA_ON_CLICK, notification)
        doReturn(true).`when`(launchProcessor).process(intent)

        val result = WebNotificationIntentProcessor(engine, launchProcessor).process(intent)

        assertTrue(result)
        verify(engine).handleWebNotificationClick(notification, action = null)
    }

    @Test
    fun `GIVEN a launch processor WHEN it does not process the intent THEN do not handle the click`() {
        val launchProcessor: IntentProcessor = mock()
        val notification = mock<Parcelable>()
        val intent = Intent().putExtra(NativeNotificationBridge.EXTRA_ON_CLICK, notification)
        doReturn(false).`when`(launchProcessor).process(intent)

        val result = WebNotificationIntentProcessor(engine, launchProcessor).process(intent)

        assertFalse(result)
        verify(engine, never()).handleWebNotificationClick(any(), any())
    }
}
