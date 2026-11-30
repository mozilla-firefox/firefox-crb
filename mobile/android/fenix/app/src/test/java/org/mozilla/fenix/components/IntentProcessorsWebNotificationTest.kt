/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

package org.mozilla.fenix.components

import android.content.Intent
import android.os.Parcelable
import androidx.core.net.toUri
import io.mockk.coEvery
import io.mockk.mockk
import io.mockk.verify
import kotlin.test.assertIs
import kotlin.test.assertNotNull
import mozilla.components.browser.state.store.BrowserStore
import mozilla.components.concept.engine.Engine
import mozilla.components.concept.engine.manifest.WebAppManifest
import mozilla.components.feature.pwa.ManifestStorage
import mozilla.components.feature.pwa.intent.WebAppIntentProcessor
import mozilla.components.feature.webnotifications.WebNotificationIntentProcessor
import mozilla.components.support.test.robolectric.testContext
import org.junit.Assert.assertEquals
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

@RunWith(RobolectricTestRunner::class)
class IntentProcessorsWebNotificationTest {
    private val startUrl = "https://example.com/app/"
    private val storage: ManifestStorage = mockk(relaxed = true)
    private val engine: Engine = mockk(relaxed = true)
    private val engineNotification: Parcelable = mockk()
    private lateinit var intentProcessors: IntentProcessors

    @Before
    fun setUp() {
        intentProcessors =
            IntentProcessors(
                context = testContext,
                store = BrowserStore(),
                sessionUseCases = mockk(relaxed = true),
                tabsUseCases = mockk(relaxed = true),
                customTabsUseCases = mockk(relaxed = true),
                searchUseCases = mockk(relaxed = true),
                manifestStorage = storage,
                engine = engine,
                applicationScope = mockk(relaxed = true),
            )
    }

    private fun webAppNotificationIntent() =
        Intent(WebAppIntentProcessor.ACTION_VIEW_PWA, startUrl.toUri())
            .putExtra(EXTRA_ON_CLICK, engineNotification)
            .putExtra(EXTRA_ON_CLICK_ACTION, null as String?)

    @Test
    fun `GIVEN an installed web app WHEN its notification is tapped THEN the web app is opened and the click is handled`() {
        coEvery { storage.loadManifest(startUrl) } returns WebAppManifest(name = "App", startUrl = startUrl)
        val intent = webAppNotificationIntent()

        val processor = intentProcessors.externalAppIntentProcessors.firstOrNull { it.process(intent) }

        assertNotNull(processor)
        assertIs<WebNotificationIntentProcessor>(processor)
        assertEquals(IntentProcessorType.EXTERNAL_APP, intentProcessors.getType(processor))
        verify(exactly = 1) { engine.handleWebNotificationClick(engineNotification, null) }
    }

    @Test
    fun `GIVEN a web app that is no longer installed WHEN its notification is tapped THEN the click is handled as a new tab`() {
        coEvery { storage.loadManifest(startUrl) } returns null
        val intent = webAppNotificationIntent()

        val externalProcessor = intentProcessors.externalAppIntentProcessors.firstOrNull { it.process(intent) }
        val processor = intentProcessors.webNotificationsIntentProcessor.takeIf { it.process(intent) }

        assertEquals(null, externalProcessor)
        assertNotNull(processor)
        assertEquals(IntentProcessorType.NEW_TAB, intentProcessors.getType(processor))
        verify(exactly = 1) { engine.handleWebNotificationClick(engineNotification, null) }
    }

    private companion object {
        const val EXTRA_ON_CLICK = "mozac.feature.webnotifications.generic.onclick"
        const val EXTRA_ON_CLICK_ACTION = "mozac.feature.webnotifications.generic.onclick.action"
    }
}
