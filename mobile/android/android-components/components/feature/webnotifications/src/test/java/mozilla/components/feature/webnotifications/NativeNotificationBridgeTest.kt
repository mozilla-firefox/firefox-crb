/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

package mozilla.components.feature.webnotifications

import android.app.Activity
import android.app.Notification
import android.app.Notification.BigTextStyle
import android.app.Notification.EXTRA_SUB_TEXT
import android.content.Intent
import android.os.Parcel
import androidx.core.net.toUri
import androidx.test.ext.junit.runners.AndroidJUnit4
import kotlin.test.assertNotNull
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.test.runTest
import mozilla.components.browser.icons.BrowserIcons
import mozilla.components.browser.icons.Icon
import mozilla.components.browser.icons.IconRequest
import mozilla.components.browser.icons.IconRequest.Resource
import mozilla.components.browser.icons.IconRequest.Resource.Type.MANIFEST_ICON
import mozilla.components.browser.icons.IconRequest.Size.DEFAULT
import mozilla.components.concept.engine.webnotifications.WebNotification
import mozilla.components.concept.engine.webnotifications.WebNotificationAction
import mozilla.components.feature.webnotifications.NativeNotificationBridge.Companion.EXTRA_ON_CLICK_ACTION
import mozilla.components.support.test.any
import mozilla.components.support.test.mock
import mozilla.components.support.test.robolectric.testContext
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.mockito.Mockito.doReturn
import org.mockito.Mockito.verify
import org.robolectric.Shadows.shadowOf

private const val TEST_TITLE = "test title"
private const val TEST_TAG = "test tag"
private const val TEST_TEXT = "test text"
private const val TEST_URL = "mozilla.org"
private const val TEST_CHANNEL = "testChannel"

@RunWith(AndroidJUnit4::class)
class NativeNotificationBridgeTest {
    private val blankNotification =
        WebNotification(
            TEST_TITLE,
            TEST_TAG,
            TEST_TEXT,
            TEST_URL,
            null,
            null,
            null,
            true,
            mock(),
            0,
            privateBrowsing = false,
        )

    private lateinit var icons: BrowserIcons
    private lateinit var bridge: NativeNotificationBridge

    @Before
    fun setup() {
        icons = mock()
        bridge = NativeNotificationBridge(icons, android.R.drawable.ic_dialog_alert)

        val mockIcon = Icon(mock(), source = Icon.Source.GENERATOR)
        doReturn(CompletableDeferred(mockIcon)).`when`(icons).loadIcon(any())
    }

    @Test
    fun `create blank notification`() = runTest {
        val notification =
            bridge.convertToAndroidNotification(
                blankNotification,
                testContext,
                TEST_CHANNEL,
                null,
                0,
            )

        assertNull(notification.actions)
        assertEquals(TEST_CHANNEL, notification.channelId)
        assertEquals(0, notification.`when`)
        assertNotNull(notification.smallIcon)
        assertNull(notification.getLargeIcon())
        assertTrue(notification.extras.containsKey(EXTRA_SUB_TEXT))
    }

    @Test
    fun `set when`() = runTest {
        val notification =
            bridge.convertToAndroidNotification(
                blankNotification.copy(timestamp = 1234567890),
                testContext,
                TEST_CHANNEL,
                null,
                0,
            )

        assertEquals(1234567890, notification.`when`)
    }

    @Test
    fun `icon is loaded from BrowserIcons`() = runTest {
        bridge.convertToAndroidNotification(
            blankNotification.copy(sourceUrl = "https://example.com", iconUrl = "https://example.com/large.png"),
            testContext,
            TEST_CHANNEL,
            null,
            0,
        )

        verify(icons)
            .loadIcon(
                IconRequest(
                    url = "https://example.com",
                    size = DEFAULT,
                    resources =
                        listOf(
                            Resource(
                                url = "https://example.com/large.png",
                                type = MANIFEST_ICON,
                            )
                        ),
                    isPrivate = true,
                )
            )
    }

    @Test
    fun `android notification sets BigTextStyle`() = runTest {
        val notification =
            bridge.convertToAndroidNotification(
                blankNotification.copy(iconUrl = "https://example.com/large.png"),
                testContext,
                TEST_CHANNEL,
                null,
                0,
            )

        val expectedStyle = BigTextStyle().javaClass.name
        assertEquals(expectedStyle, notification.extras.getString(Notification.EXTRA_TEMPLATE))

        val noBodyNotification =
            bridge.convertToAndroidNotification(
                blankNotification.copy(iconUrl = "https://example.com/large.png", body = null),
                testContext,
                TEST_CHANNEL,
                null,
                0,
            )

        assertNotEquals(expectedStyle, noBodyNotification.extras.getString(Notification.EXTRA_TEMPLATE))
    }

    @Test
    fun `null action extra of the tap intent survives parceling`() {
        val intent = Intent().putExtra(EXTRA_ON_CLICK_ACTION, null as String?)

        val parcel = Parcel.obtain()
        intent.writeToParcel(parcel, 0)
        parcel.setDataPosition(0)
        val restored = Intent.CREATOR.createFromParcel(parcel)
        parcel.recycle()

        assertTrue(restored.hasExtra(EXTRA_ON_CLICK_ACTION))
        assertNull(restored.getStringExtra(EXTRA_ON_CLICK_ACTION))
    }

    @Test
    fun `action intents carry the action name in an extra and have their own request code`() = runTest {
        val notification =
            bridge.convertToAndroidNotification(
                blankNotification.copy(actions = arrayOf(WebNotificationAction("foo", "Foo"))),
                testContext,
                TEST_CHANNEL,
                Activity::class.java,
                0,
            )

        val tapIntent = shadowOf(notification.contentIntent).savedIntent
        val actionIntent = shadowOf(notification.actions.single().actionIntent).savedIntent

        assertTrue(tapIntent.hasExtra(EXTRA_ON_CLICK_ACTION))
        assertNull(tapIntent.getStringExtra(EXTRA_ON_CLICK_ACTION))
        assertNull(actionIntent.action)
        assertEquals("foo", actionIntent.getStringExtra(EXTRA_ON_CLICK_ACTION))
        assertNotEquals(notification.contentIntent, notification.actions.single().actionIntent)
    }

    @Test
    fun `launch intent template is used for the tap and action intents`() = runTest {
        val template = Intent("test.VIEW", "https://example.com/".toUri())
        val notification =
            bridge.convertToAndroidNotification(
                blankNotification.copy(actions = arrayOf(WebNotificationAction("foo", "Foo"))),
                testContext,
                TEST_CHANNEL,
                Activity::class.java,
                0,
                template,
            )

        val tapIntent = shadowOf(notification.contentIntent).savedIntent
        val actionIntent = shadowOf(notification.actions.single().actionIntent).savedIntent

        assertEquals("test.VIEW", tapIntent.action)
        assertEquals("https://example.com/", tapIntent.dataString)
        assertEquals(Activity::class.java.name, tapIntent.component?.className)
        assertTrue(tapIntent.hasExtra(EXTRA_ON_CLICK_ACTION))
        assertNull(tapIntent.getStringExtra(EXTRA_ON_CLICK_ACTION))
        assertEquals("test.VIEW", actionIntent.action)
        assertEquals("foo", actionIntent.getStringExtra(EXTRA_ON_CLICK_ACTION))
        assertNotEquals(notification.contentIntent, notification.actions.single().actionIntent)
    }
}
