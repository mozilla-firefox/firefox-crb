/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

package org.mozilla.fenix.widget.glance

import androidx.glance.appwidget.GlanceAppWidgetManager
import io.mockk.coEvery
import io.mockk.coVerify
import io.mockk.every
import io.mockk.mockkConstructor
import io.mockk.unmockkConstructor
import java.util.Locale
import kotlin.test.assertEquals
import kotlin.time.Duration.Companion.milliseconds
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.test.advanceUntilIdle
import kotlinx.coroutines.test.runTest
import mozilla.components.support.locale.LocaleManager
import mozilla.components.support.test.robolectric.testContext
import org.junit.After
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.mozilla.fenix.BuildConfig
import org.mozilla.fenix.ext.components
import org.mozilla.fenix.utils.Settings
import org.robolectric.RobolectricTestRunner

private const val SEARCH_BAR_WIDGET_COUNT = 3

@RunWith(RobolectricTestRunner::class)
class SearchBarWidgetPreviewsTest {
    private lateinit var settings: Settings

    @Before
    fun setup() {
        settings = Settings(testContext)
        every { testContext.components.settings } returns settings

        mockkConstructor(GlanceAppWidgetManager::class)
        givenPublishResult(GlanceAppWidgetManager.SET_WIDGET_PREVIEWS_RESULT_SUCCESS)
    }

    @After
    fun tearDown() {
        unmockkConstructor(GlanceAppWidgetManager::class)
        LocaleManager.clear(testContext)
    }

    @Test
    fun `GIVEN previews were never published WHEN publishing THEN the version and locale are stored`() = runTest {
        val systemLocale = LocaleManager.getSystemDefault().toLanguageTag()

        SearchBarWidgetPreviews.publishIfNeeded(testContext)

        verifyPublishCount(SEARCH_BAR_WIDGET_COUNT)
        assertEquals(BuildConfig.VERSION_CODE, settings.searchBarWidgetPreviewsVersion)
        assertEquals(systemLocale, settings.searchBarWidgetPreviewsLocale)
    }

    @Test
    fun `GIVEN previews are up to date WHEN publishing THEN nothing is published`() = runTest {
        SearchBarWidgetPreviews.publishIfNeeded(testContext)

        verifyPublishCount(SEARCH_BAR_WIDGET_COUNT)

        SearchBarWidgetPreviews.publishIfNeeded(testContext)

        verifyPublishCount(SEARCH_BAR_WIDGET_COUNT)
    }

    @Test
    fun `GIVEN previews were published WHEN publishing after a version change THEN they are published again`() =
        runTest {
            SearchBarWidgetPreviews.publishIfNeeded(testContext)
            verifyPublishCount(SEARCH_BAR_WIDGET_COUNT)
            settings.searchBarWidgetPreviewsVersion = BuildConfig.VERSION_CODE - 1

            SearchBarWidgetPreviews.publishIfNeeded(testContext)

            verifyPublishCount(SEARCH_BAR_WIDGET_COUNT * 2)
            assertEquals(BuildConfig.VERSION_CODE, settings.searchBarWidgetPreviewsVersion)
        }

    @Test
    fun `GIVEN previews were published WHEN publishing after a locale change THEN they are published again`() =
        runTest {
            SearchBarWidgetPreviews.publishIfNeeded(testContext)

            verifyPublishCount(SEARCH_BAR_WIDGET_COUNT)

            LocaleManager.setNewLocale(testContext, locale = Locale.forLanguageTag("fr-FR"))
            SearchBarWidgetPreviews.publishIfNeeded(testContext)

            verifyPublishCount(SEARCH_BAR_WIDGET_COUNT * 2)
            assertEquals("fr-FR", settings.searchBarWidgetPreviewsLocale)
        }

    @Test
    fun `GIVEN publishing is rate limited WHEN publishing THEN the version and the locale are not stored`() = runTest {
        givenPublishResult(GlanceAppWidgetManager.SET_WIDGET_PREVIEWS_RESULT_RATE_LIMITED)

        SearchBarWidgetPreviews.publishIfNeeded(testContext)

        assertEquals(0, settings.searchBarWidgetPreviewsVersion)
        assertEquals("", settings.searchBarWidgetPreviewsLocale)
    }

    @Test
    fun `GIVEN publishing failed after a locale change WHEN the previous locale is restored THEN the previews are published again`() =
        runTest {
            SearchBarWidgetPreviews.publishIfNeeded(testContext)

            verifyPublishCount(SEARCH_BAR_WIDGET_COUNT)

            LocaleManager.setNewLocale(testContext, locale = Locale.forLanguageTag("fr-FR"))
            givenPublishResult(GlanceAppWidgetManager.SET_WIDGET_PREVIEWS_RESULT_RATE_LIMITED)
            SearchBarWidgetPreviews.publishIfNeeded(testContext)

            verifyPublishCount(SEARCH_BAR_WIDGET_COUNT * 2)

            LocaleManager.clear(testContext)
            SearchBarWidgetPreviews.publishIfNeeded(testContext)

            verifyPublishCount(SEARCH_BAR_WIDGET_COUNT * 3)
        }

    @OptIn(ExperimentalCoroutinesApi::class)
    @Test
    fun `GIVEN publishing is in progress WHEN publishing again THEN the previews are published only once`() = runTest {
        coEvery { anyConstructed<GlanceAppWidgetManager>().setWidgetPreviews(any(), any()) } coAnswers
            {
                delay(100.milliseconds)
                GlanceAppWidgetManager.SET_WIDGET_PREVIEWS_RESULT_SUCCESS
            }

        launch { SearchBarWidgetPreviews.publishIfNeeded(testContext) }
        launch { SearchBarWidgetPreviews.publishIfNeeded(testContext) }
        advanceUntilIdle()

        verifyPublishCount(SEARCH_BAR_WIDGET_COUNT)
    }

    private fun verifyPublishCount(count: Int) {
        coVerify(exactly = count) {
            anyConstructed<GlanceAppWidgetManager>().setWidgetPreviews(any(), any())
        }
    }

    private fun givenPublishResult(result: Int) {
        coEvery {
            anyConstructed<GlanceAppWidgetManager>()
                .setWidgetPreviews(
                    any(),
                    any(),
                )
        } returns result
    }
}
