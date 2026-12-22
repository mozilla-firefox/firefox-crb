/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

package org.mozilla.fenix.home.toolbar

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.width
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshots.Snapshot
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.test.getUnclippedBoundsInRoot
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.height
import androidx.test.ext.junit.runners.AndroidJUnit4
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith

private const val CONTAINER = "CONTAINER"
private const val CONTENT = "CONTENT"
private const val TRANSITION_MIDPOINT_MILLIS = 125L
private const val TRANSITION_END_MILLIS = 500L

@RunWith(AndroidJUnit4::class)
class CollapseOnSearchTest {

    @get:Rule val composeTestRule = createComposeRule()

    private var isInSearchTransition: Boolean? = null

    @Test
    fun `WHEN not searching THEN the content is fully shown`() {
        setContent(isSearching = false)

        assertEquals(48.dp, containerBounds().height)
        assertEquals(false, isInSearchTransition)
    }

    @Test
    fun `WHEN starting while searching THEN the content is not shown`() {
        setContent(isSearching = true)

        composeTestRule.onNodeWithTag(CONTENT).assertDoesNotExist()
    }

    @Test
    fun `WHEN search starts THEN the content collapses and is then removed`() {
        var isSearching by mutableStateOf(false)
        composeTestRule.mainClock.autoAdvance = false
        setContent { isSearching }
        composeTestRule.mainClock.advanceTimeByFrame()

        Snapshot.withMutableSnapshot { isSearching = true }
        composeTestRule.mainClock.advanceTimeBy(TRANSITION_MIDPOINT_MILLIS)
        val height = containerBounds().height
        assertTrue(height > 0.dp && height < 48.dp)
        assertEquals(true, isInSearchTransition)

        composeTestRule.mainClock.advanceTimeBy(TRANSITION_END_MILLIS)
        composeTestRule.onNodeWithTag(CONTENT).assertDoesNotExist()
        assertEquals(0.dp, containerBounds().height)
    }

    @Test
    fun `WHEN search ends THEN the content expands back`() {
        var isSearching by mutableStateOf(true)
        composeTestRule.mainClock.autoAdvance = false
        setContent { isSearching }
        composeTestRule.mainClock.advanceTimeByFrame()

        Snapshot.withMutableSnapshot { isSearching = false }
        composeTestRule.mainClock.advanceTimeBy(TRANSITION_MIDPOINT_MILLIS)
        val height = containerBounds().height
        assertTrue(height > 0.dp && height < 48.dp)
        assertEquals(true, isInSearchTransition)

        composeTestRule.mainClock.advanceTimeBy(TRANSITION_END_MILLIS)
        assertEquals(48.dp, containerBounds().height)
        assertFalse(isInSearchTransition!!)
    }

    private fun setContent(isSearching: Boolean) = setContent { isSearching }

    private fun setContent(isSearching: () -> Boolean) {
        composeTestRule.setContent {
            Box(modifier = Modifier.testTag(CONTAINER)) {
                CollapseOnSearch(isSearching = isSearching()) {
                    isInSearchTransition = it
                    Box(modifier = Modifier.testTag(CONTENT).width(100.dp).height(48.dp))
                }
            }
        }
    }

    private fun containerBounds() = composeTestRule.onNodeWithTag(CONTAINER).getUnclippedBoundsInRoot()
}
