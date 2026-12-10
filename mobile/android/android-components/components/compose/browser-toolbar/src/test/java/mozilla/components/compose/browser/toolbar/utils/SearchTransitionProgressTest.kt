/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

package mozilla.components.compose.browser.toolbar.utils

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.test.junit4.v2.createComposeRule
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

@RunWith(RobolectricTestRunner::class)
class SearchTransitionProgressTest {

    @get:Rule val composeTestRule = createComposeRule()

    @Test
    fun `WHEN the keyboard opens THEN its progress goes from 0 to 1`() {
        assertEquals(0f, keyboardProgressTowards(isOpening = true, source = 0, target = 800, current = 0))
        assertEquals(0.25f, keyboardProgressTowards(isOpening = true, source = 0, target = 800, current = 200))
        assertEquals(1f, keyboardProgressTowards(isOpening = true, source = 0, target = 800, current = 800))
    }

    @Test
    fun `WHEN the keyboard closes THEN its progress goes from 0 to 1`() {
        assertEquals(0f, keyboardProgressTowards(isOpening = false, source = 800, target = 0, current = 800))
        assertEquals(0.75f, keyboardProgressTowards(isOpening = false, source = 800, target = 0, current = 200))
        assertEquals(1f, keyboardProgressTowards(isOpening = false, source = 800, target = 0, current = 0))
    }

    @Test
    fun `WHEN the keyboard does not animate in the expected direction THEN there is no keyboard progress`() {
        assertNull(keyboardProgressTowards(isOpening = true, source = 800, target = 0, current = 400))
        assertNull(keyboardProgressTowards(isOpening = false, source = 0, target = 800, current = 400))
        assertNull(keyboardProgressTowards(isOpening = true, source = 800, target = 800, current = 800))
        assertNull(keyboardProgressTowards(isOpening = false, source = 0, target = 0, current = 0))
    }

    @Test
    fun `GIVEN the keyboard does not animate WHEN search starts THEN the progress animates to 1 over a fixed duration`() {
        assertFallbackTransition(from = false)
    }

    @Test
    fun `GIVEN the keyboard does not animate WHEN search ends THEN the progress animates to 0 over a fixed duration`() {
        assertFallbackTransition(from = true)
    }

    private fun assertFallbackTransition(from: Boolean) {
        var isSearching by mutableStateOf(from)
        var progress = -1f
        composeTestRule.mainClock.autoAdvance = false
        composeTestRule.setContent {
            progress = rememberSearchTransitionProgress(isSearching).value
        }
        composeTestRule.mainClock.advanceTimeByFrame()
        assertEquals(if (from) 1f else 0f, progress)

        isSearching = !from
        composeTestRule.mainClock.advanceTimeBy(SEARCH_TRANSITION_FALLBACK_DURATION_MILLIS / 2L)
        assertTrue("progress=$progress", progress > 0f && progress < 1f)
        composeTestRule.mainClock.advanceTimeBy(SEARCH_TRANSITION_FALLBACK_DURATION_MILLIS.toLong())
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
