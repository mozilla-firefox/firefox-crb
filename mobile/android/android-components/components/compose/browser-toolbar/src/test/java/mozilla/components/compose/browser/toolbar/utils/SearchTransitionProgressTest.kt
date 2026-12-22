/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

package mozilla.components.compose.browser.toolbar.utils

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshots.Snapshot
import androidx.compose.ui.test.junit4.v2.createComposeRule
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

@RunWith(RobolectricTestRunner::class)
class SearchTransitionProgressTest {

    @get:Rule val composeTestRule = createComposeRule()

    @Test
    fun `WHEN search starts THEN the progress animates to 1 over a fixed duration`() {
        assertTransition(from = false)
    }

    @Test
    fun `WHEN search ends THEN the progress animates to 0 over a fixed duration`() {
        assertTransition(from = true)
    }

    private fun assertTransition(from: Boolean) {
        var isSearching by mutableStateOf(from)
        var progress = -1f
        composeTestRule.mainClock.autoAdvance = false
        composeTestRule.setContent {
            progress = rememberSearchTransitionProgress(isSearching).value
        }
        composeTestRule.mainClock.advanceTimeByFrame()
        assertEquals(if (from) 1f else 0f, progress)

        Snapshot.withMutableSnapshot { isSearching = !from }
        composeTestRule.mainClock.advanceTimeBy(SEARCH_TRANSITION_DURATION_MILLIS / 2L)
        assertTrue("progress=$progress", progress > 0f && progress < 1f)
        composeTestRule.mainClock.advanceTimeBy(SEARCH_TRANSITION_DURATION_MILLIS.toLong())
        assertEquals(if (from) 0f else 1f, progress)
    }

    @Test
    fun `WHEN starting while searching THEN the progress starts at 1`() {
        var progress = -1f
        composeTestRule.setContent {
            progress = rememberSearchTransitionProgress(isSearching = true).value
        }
        composeTestRule.waitForIdle()
        assertEquals(1f, progress)
    }
}
