/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

package org.mozilla.fenix.settings.labs.nimbus

import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.Deferred
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.UnconfinedTestDispatcher
import mozilla.components.support.test.robolectric.testContext
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.mozilla.experiments.nimbus.internal.FirefoxLabsMetadata
import org.mozilla.fenix.nimbus.TestNimbusApi
import org.mozilla.fenix.settings.labs.fake.FakeNimbusApi
import org.mozilla.fenix.utils.Settings
import org.robolectric.RobolectricTestRunner

@OptIn(ExperimentalCoroutinesApi::class)
@RunWith(RobolectricTestRunner::class)
class FirefoxLabsAvailabilityCacheTest {

    private val scope = TestScope(UnconfinedTestDispatcher())
    private val settings by lazy { Settings(testContext) }

    private fun lab(slug: String) =
        FirefoxLabsMetadata(
            slug = slug,
            titleStringId = "title",
            descriptionStringId = "description",
            feedbackUrl = null,
            enrolled = false,
            requiresRestart = false,
        )

    @Test
    fun `GIVEN available labs WHEN the cache is started THEN it registers as an observer AND populates the slugs`() {
        val nimbusApi = FakeNimbusApi(testContext, labsProvider = { listOf(lab("lab-a")) })
        val cache = FirefoxLabsAvailabilityCache(nimbusApi, settings, scope)

        cache.start()

        assertTrue(cache in nimbusApi.registeredObservers)
        assertEquals(listOf("lab-a"), cache.availableSlugs)
    }

    @Test
    fun `GIVEN the available labs change WHEN Nimbus applies updates THEN the slugs are refreshed`() {
        var labs = listOf(lab("lab-a"))
        val cache = FirefoxLabsAvailabilityCache(FakeNimbusApi(testContext, labsProvider = { labs }), settings, scope)
        cache.start()

        labs = listOf(lab("lab-b"))
        cache.onUpdatesApplied(emptyList())

        assertEquals(listOf("lab-b"), cache.availableSlugs)
    }

    @Test
    fun `GIVEN a populated cache WHEN refreshing throws THEN the previous slugs are kept`() {
        var shouldThrow = false
        val nimbusApi =
            FakeNimbusApi(
                testContext,
                labsProvider = {
                    if (shouldThrow) throw IllegalStateException("boom")
                    listOf(lab("lab-a"))
                },
            )
        val cache = FirefoxLabsAvailabilityCache(nimbusApi, settings, scope)
        cache.start()

        shouldThrow = true
        cache.refresh()

        assertEquals(listOf("lab-a"), cache.availableSlugs)
        assertEquals(setOf("lab-a"), settings.firefoxLabsAvailableSlugs)
    }

    @Test
    fun `GIVEN slugs persisted by a previous session WHEN the cache is created THEN they are available before any refresh`() {
        settings.firefoxLabsAvailableSlugs = setOf("lab-b", "lab-a")

        val cache = FirefoxLabsAvailabilityCache(FakeNimbusApi(testContext), settings, scope)

        assertEquals(listOf("lab-a", "lab-b"), cache.availableSlugs)
    }

    @Test
    fun `GIVEN persisted slugs WHEN a refresh succeeds THEN the new slugs replace them in memory and in settings`() {
        settings.firefoxLabsAvailableSlugs = setOf("old-lab")
        val nimbusApi = FakeNimbusApi(testContext, labsProvider = { listOf(lab("new-lab")) })
        val cache = FirefoxLabsAvailabilityCache(nimbusApi, settings, scope)

        cache.refresh()

        assertEquals(listOf("new-lab"), cache.availableSlugs)
        assertEquals(setOf("new-lab"), settings.firefoxLabsAvailableSlugs)
    }

    @Test
    fun `GIVEN an older refresh completes after a newer one WHEN both finish THEN the newer slugs are kept`() {
        val first = CompletableDeferred<List<FirefoxLabsMetadata>>()
        val second = CompletableDeferred<List<FirefoxLabsMetadata>>()
        val pending = ArrayDeque(listOf(first, second))
        val nimbusApi =
            object : TestNimbusApi(testContext) {
                override fun getAvailableFirefoxLabs(): Deferred<List<FirefoxLabsMetadata>> = pending.removeFirst()
            }
        val cache = FirefoxLabsAvailabilityCache(nimbusApi, settings, scope)

        cache.refresh()
        cache.refresh()
        second.complete(listOf(lab("new-lab")))
        first.complete(listOf(lab("old-lab")))

        assertEquals(listOf("new-lab"), cache.availableSlugs)
        assertEquals(setOf("new-lab"), settings.firefoxLabsAvailableSlugs)
    }
}
