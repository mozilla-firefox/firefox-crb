/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

package org.mozilla.fenix.home.toolbar

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.size
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.layout.onPlaced
import androidx.compose.ui.layout.positionInRoot
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.test.getUnclippedBoundsInRoot
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.unit.DpRect
import androidx.compose.ui.unit.dp
import androidx.test.ext.junit.runners.AndroidJUnit4
import mozilla.components.compose.base.theme.Theme
import mozilla.components.compose.browser.toolbar.ui.BrowserToolbarUrlBoxHeight
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.mozilla.fenix.theme.FirefoxTheme

private const val ADDRESS_BAR = "ADDRESS_BAR"
private const val PUSHED_CONTENT = "PUSHED_CONTENT"
private val TOOLBAR_HEIGHT = 64.dp
private val SEARCH_BAR = DpRect(left = 24.dp, top = 300.dp, right = 276.dp, bottom = 356.dp)

@RunWith(AndroidJUnit4::class)
class MiddleSearchTransitionTest {

    @get:Rule val composeTestRule = createComposeRule()

    private val state = MiddleSearchTransitionState()
    private var progress by mutableFloatStateOf(0f)
    private var restPosition by mutableStateOf<Offset?>(null)

    @Test
    fun `WHEN search starts THEN the address bar starts over the middle search bar with its URL box at the same width`() {
        setContent()

        val bounds = addressBarBounds()
        assertEquals(SEARCH_BAR.left - 8.dp, bounds.left)
        assertEquals(SEARCH_BAR.right + 8.dp, bounds.right)
        assertEquals((SEARCH_BAR.top + SEARCH_BAR.bottom) / 2, (bounds.top + bounds.bottom) / 2)
    }

    @Test
    fun `WHEN the transition ends THEN the address bar is in its own position`() {
        setContent()

        progress = 1f

        assertEquals(DpRect(left = 0.dp, top = 0.dp, right = 300.dp, bottom = TOOLBAR_HEIGHT), addressBarBounds())
    }

    @Test
    fun `WHEN the address bar moves up THEN it pushes the content up once it reaches it`() {
        setContent()
        assertEquals(0.dp, pushedContentBounds().top)

        progress = 0.5f
        assertEquals(0.dp, pushedContentBounds().top)

        progress = 0.9f
        val addressBarTop = addressBarBounds().top
        assertEquals(addressBarTop - TOOLBAR_HEIGHT, pushedContentBounds().top)

        progress = 1f
        assertEquals(-TOOLBAR_HEIGHT, pushedContentBounds().top)
    }

    @Test
    fun `WHEN the address bar moves up THEN its URL box goes from the height of the middle search bar to its own`() {
        setContent()
        val density = composeTestRule.density

        assertEquals(56.dp, state.urlBoxHeight(progress = 0f, density = density))
        assertEquals(52.dp, state.urlBoxHeight(progress = 0.5f, density = density))
        assertEquals(BrowserToolbarUrlBoxHeight, state.urlBoxHeight(progress = 1f, density = density))
    }

    @Test
    fun `WHEN the address bar moves up THEN the copy of the middle search bar fades out over the first half`() {
        assertEquals(1f, middleSearchBarCopyAlpha(progress = 0f))
        assertEquals(0.5f, middleSearchBarCopyAlpha(progress = 0.25f))
        assertEquals(0f, middleSearchBarCopyAlpha(progress = 0.5f))
        assertEquals(0f, middleSearchBarCopyAlpha(progress = 1f))
    }

    @Test
    fun `GIVEN a lot of space below the address bar WHEN the copy of the middle search bar is shown THEN the address bar keeps its own size`() {
        composeTestRule.setContent {
            FirefoxTheme(theme = Theme.Light) {
                Box(modifier = Modifier.size(width = 300.dp, height = 700.dp)) {
                    Box(modifier = Modifier.testTag(ADDRESS_BAR)) {
                        Box(modifier = Modifier.fillMaxWidth().height(TOOLBAR_HEIGHT))
                        MiddleSearchBarCopy(state = state, progress = { 0f }, urlBoxHeight = { 56.dp })
                    }
                }
            }
        }

        assertEquals(TOOLBAR_HEIGHT, addressBarBounds().bottom - addressBarBounds().top)
    }

    private fun setContent() {
        composeTestRule.setContent {
            Box(modifier = Modifier.size(width = 300.dp, height = 700.dp)) {
                Box(modifier = Modifier.onPlaced { restPosition = it.positionInRoot() }) {
                    Box(
                        modifier =
                            Modifier.clipToBounds()
                                .pushedByMiddleSearchBar(state, { restPosition }, { progress })
                                .testTag(PUSHED_CONTENT)
                                .fillMaxWidth()
                                .height(TOOLBAR_HEIGHT)
                    )
                    Box(
                        modifier =
                            Modifier.moveFromMiddleSearchBar(state, { restPosition }, { progress })
                                .testTag(ADDRESS_BAR)
                                .fillMaxWidth()
                                .height(TOOLBAR_HEIGHT)
                    )
                }
            }
        }
        with(composeTestRule.density) {
            state.searchBarBounds =
                Rect(
                    left = SEARCH_BAR.left.toPx(),
                    top = SEARCH_BAR.top.toPx(),
                    right = SEARCH_BAR.right.toPx(),
                    bottom = SEARCH_BAR.bottom.toPx(),
                )
        }
        composeTestRule.waitForIdle()
    }

    private fun addressBarBounds() = composeTestRule.onNodeWithTag(ADDRESS_BAR).getUnclippedBoundsInRoot()

    private fun pushedContentBounds() = composeTestRule.onNodeWithTag(PUSHED_CONTENT).getUnclippedBoundsInRoot()
}
