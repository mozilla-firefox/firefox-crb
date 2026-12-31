/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

package org.mozilla.focus.settings

import androidx.core.graphics.createBitmap
import kotlin.time.Duration.Companion.milliseconds
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.runTest
import mozilla.components.feature.search.ext.createSearchEngine
import mozilla.components.support.test.robolectric.testContext
import mozilla.telemetry.glean.testing.GleanTestRule
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.mozilla.focus.GleanMetrics.SearchEngines
import org.mozilla.focus.R
import org.mozilla.focus.TestFocusApplication
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(application = TestFocusApplication::class)
class ManualAddSearchEngineStateHolderTest {

    @get:Rule val gleanTestRule = GleanTestRule(testContext)

    private val installedEngine =
        createSearchEngine(
            name = "Installed",
            url = "https://installed.example/?q={searchTerms}",
            icon = createBitmap(1, 1),
        )
    private val addedEngines = mutableListOf<Pair<String, String>>()
    private var hideKeyboardCount = 0
    private var engineAddedCount = 0

    private fun TestScope.createStateHolder(
        engineName: String = "Example",
        searchQuery: String = "https://example.com/?q=%s",
        isValidSearchQueryUrl: suspend (String) -> Boolean = { true },
    ) =
        ManualAddSearchEngineStateHolder(
            initialEngineName = engineName,
            initialSearchQuery = searchQuery,
            scope = this,
            installedSearchEngines = { listOf(installedEngine) },
            isValidSearchQueryUrl = isValidSearchQueryUrl,
            addSearchEngine = { name, query -> addedEngines.add(name to query) },
            hideKeyboard = { hideKeyboardCount++ },
            onSearchEngineAdded = { engineAddedCount++ },
        )

    private fun recordedSaveResults() =
        SearchEngines.saveEngineTapped.testGetValue().orEmpty().map { it.extra?.get("save_successful") }

    @Test
    fun `WHEN a reachable search engine is saved THEN it is added and recorded`() = runTest {
        val stateHolder = createStateHolder()

        stateHolder.saveSearchEngine()
        testScheduler.advanceUntilIdle()

        assertEquals(listOf("Example" to "https://example.com/?q=%s"), addedEngines)
        assertEquals(1, hideKeyboardCount)
        assertEquals(1, engineAddedCount)
        assertEquals(listOf("true"), recordedSaveResults())
        assertFalse(stateHolder.state.isValidating)
        assertFalse(stateHolder.state.showProgress)
    }

    @Test
    fun `WHEN an invalid search engine is saved THEN the errors are shown and it is not checked`() = runTest {
        var checkCount = 0
        val stateHolder =
            createStateHolder(engineName = "installed", searchQuery = "") {
                checkCount++
                true
            }

        stateHolder.saveSearchEngine()
        testScheduler.advanceUntilIdle()

        assertEquals(R.string.search_add_error_duplicate_name, stateHolder.state.engineNameError)
        assertEquals(R.string.search_add_error_empty_search, stateHolder.state.searchQueryError)
        assertEquals(0, checkCount)
        assertEquals(0, hideKeyboardCount)
        assertTrue(addedEngines.isEmpty())
        assertEquals(listOf("false"), recordedSaveResults())
    }

    @Test
    fun `WHEN the search string does not load THEN the host lookup error is shown`() = runTest {
        val stateHolder = createStateHolder(isValidSearchQueryUrl = { false })

        stateHolder.saveSearchEngine()
        testScheduler.advanceUntilIdle()

        assertEquals(R.string.error_hostLookup_title, stateHolder.state.searchQueryError)
        assertTrue(addedEngines.isEmpty())
        assertEquals(0, engineAddedCount)
        assertEquals(listOf("false"), recordedSaveResults())
        assertFalse(stateHolder.state.isValidating)
    }

    @Test
    fun `GIVEN the check is slow THEN the progress is shown after a delay and saving again is ignored`() = runTest {
        val checkResult = CompletableDeferred<Boolean>()
        var checkCount = 0
        val stateHolder = createStateHolder {
            checkCount++
            checkResult.await()
        }

        stateHolder.saveSearchEngine()
        testScheduler.runCurrent()
        assertTrue(stateHolder.state.isValidating)
        assertFalse(stateHolder.state.showProgress)

        testScheduler.advanceTimeBy((ManualAddSearchEngineStateHolder.LOADING_INDICATOR_DELAY + 1).milliseconds)
        assertTrue(stateHolder.state.showProgress)

        stateHolder.saveSearchEngine()
        checkResult.complete(true)
        testScheduler.advanceUntilIdle()

        assertEquals(1, checkCount)
        assertEquals(1, addedEngines.size)
        assertFalse(stateHolder.state.isValidating)
    }

    @Test
    fun `GIVEN the search string is being checked WHEN the validation is cancelled THEN nothing is added`() = runTest {
        val checkResult = CompletableDeferred<Boolean>()
        val stateHolder = createStateHolder { checkResult.await() }

        stateHolder.saveSearchEngine()
        testScheduler.runCurrent()
        stateHolder.cancelValidation()
        checkResult.complete(true)
        testScheduler.advanceUntilIdle()

        assertTrue(addedEngines.isEmpty())
        assertEquals(0, engineAddedCount)
        assertFalse(stateHolder.state.isValidating)
        assertFalse(stateHolder.state.showProgress)
        assertNull(SearchEngines.saveEngineTapped.testGetValue())
    }

    @Test
    fun `GIVEN errors are shown WHEN the fields are edited THEN their errors are cleared`() = runTest {
        val stateHolder = createStateHolder(engineName = "", searchQuery = "")
        stateHolder.saveSearchEngine()

        stateHolder.onEngineNameChange("Example")
        stateHolder.onSearchQueryChange("https://example.com/?q=%s")

        assertNull(stateHolder.state.engineNameError)
        assertNull(stateHolder.state.searchQueryError)
    }
}
