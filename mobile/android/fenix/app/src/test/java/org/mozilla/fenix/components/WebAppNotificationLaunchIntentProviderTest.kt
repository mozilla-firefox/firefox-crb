/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

package org.mozilla.fenix.components

import io.mockk.mockk
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.test.runTest
import mozilla.components.concept.engine.manifest.WebAppManifest
import mozilla.components.concept.engine.webnotifications.WebNotification
import mozilla.components.feature.pwa.ManifestStorage
import mozilla.components.feature.pwa.intent.WebAppIntentProcessor
import mozilla.components.support.test.robolectric.testContext
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

@RunWith(RobolectricTestRunner::class)
class WebAppNotificationLaunchIntentProviderTest {
    private var now = 1_000_000_000_000L
    private val storage = ManifestStorage(testContext, currentTimeMillis = { now })
    private val provider = WebAppNotificationLaunchIntentProvider(storage)
    private val manifest =
        WebAppManifest(name = "App", startUrl = "https://example.com/app/", scope = "https://example.com/")

    @After
    fun tearDown() = runBlocking {
        storage.removeManifests(listOf(manifest.startUrl, "https://example.com/app/stale/"))
    }

    private fun notification(sourceUrl: String?, privateBrowsing: Boolean = false) =
        WebNotification(
            title = null,
            tag = "tag",
            body = null,
            sourceUrl = sourceUrl,
            iconUrl = null,
            direction = null,
            lang = null,
            requireInteraction = false,
            engineNotification = mockk(),
            privateBrowsing = privateBrowsing,
        )

    @Test
    fun `GIVEN a recently used web app covering the source URL THEN a view PWA intent for its start URL is returned`() =
        runTest {
            storage.saveManifest(manifest)

            val intent = provider(notification("https://example.com/app/sw.js"))

            assertEquals(WebAppIntentProcessor.ACTION_VIEW_PWA, intent?.action)
            assertEquals("https://example.com/app/", intent?.dataString)
        }

    @Test
    fun `GIVEN a source URL without a path THEN the origin is matched against the web app scope`() = runTest {
        storage.saveManifest(manifest)

        val intent = provider(notification("https://example.com"))

        assertEquals("https://example.com/app/", intent?.dataString)
    }

    @Test
    fun `GIVEN a web app that was not used recently THEN no intent is returned`() = runTest {
        storage.saveManifest(manifest)
        now += 100L * 24 * 60 * 60 * 1000

        assertNull(provider(notification("https://example.com/app/sw.js")))
    }

    @Test
    fun `GIVEN a stale web app with a longer scope and a recent one with a broader scope THEN the recent one is used`() =
        runTest {
            val staleNested =
                WebAppManifest(
                    name = "Stale",
                    startUrl = "https://example.com/app/stale/",
                    scope = "https://example.com/app/",
                )
            storage.saveManifest(staleNested)
            now += 100L * 24 * 60 * 60 * 1000
            storage.saveManifest(manifest)

            val intent = provider(notification("https://example.com/app/sw.js"))

            assertEquals("https://example.com/app/", intent?.dataString)
        }

    @Test
    fun `GIVEN no web app covering the source URL THEN no intent is returned`() = runTest {
        storage.saveManifest(manifest)

        assertNull(provider(notification("https://other.example.org/sw.js")))
    }

    @Test
    fun `GIVEN a private notification THEN no intent is returned`() = runTest {
        storage.saveManifest(manifest)

        assertNull(provider(notification("https://example.com/app/sw.js", privateBrowsing = true)))
    }

    @Test
    fun `GIVEN a notification without source URL THEN no intent is returned`() = runTest {
        storage.saveManifest(manifest)

        assertNull(provider(notification(null)))
    }
}
