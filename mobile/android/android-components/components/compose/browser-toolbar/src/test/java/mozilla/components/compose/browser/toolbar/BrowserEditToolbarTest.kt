/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

package mozilla.components.compose.browser.toolbar

import androidx.compose.foundation.layout.Box
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.test.getUnclippedBoundsInRoot
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.height
import androidx.compose.ui.unit.width
import mozilla.components.compose.browser.toolbar.concept.Action.ActionButtonRes
import mozilla.components.compose.browser.toolbar.concept.BrowserToolbarTestTags.ADDRESSBAR_EDIT_MODE_HORIZONTAL_DIVIDER
import mozilla.components.compose.browser.toolbar.concept.BrowserToolbarTestTags.ADDRESSBAR_SEARCH_BOX
import mozilla.components.compose.browser.toolbar.store.BrowserToolbarInteraction.BrowserToolbarEvent
import mozilla.components.compose.browser.toolbar.store.ToolbarGravity
import mozilla.components.compose.browser.toolbar.store.ToolbarGravity.Bottom
import mozilla.components.compose.browser.toolbar.store.ToolbarGravity.Top
import mozilla.components.compose.browser.toolbar.ui.UrlBoxAppearance
import mozilla.components.ui.icons.R as iconsR
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

private const val TOOLBAR = "TOOLBAR"

@RunWith(RobolectricTestRunner::class)
class BrowserEditToolbarTest {

    @get:Rule val composeTestRule = createComposeRule()

    private var gravity: ToolbarGravity by mutableStateOf(Top)
    private var showDivider by mutableStateOf(true)

    @Test
    fun `WHEN the divider visibility is not specified THEN the divider is shown for both toolbar positions`() {
        composeTestRule.setContent {
            BrowserEditToolbar(
                query = "",
                hint = "Search",
                gravity = gravity,
                onInteraction = {},
            )
        }

        listOf(Top, Bottom).forEach {
            gravity = it
            composeTestRule.onNodeWithTag(ADDRESSBAR_EDIT_MODE_HORIZONTAL_DIVIDER).assertExists()
        }
    }

    @Test
    fun `WHEN the divider is shown THEN it is on the edge of the toolbar facing the webpage`() {
        setToolbar()

        gravity = Top
        assertEquals(toolbarBounds().bottom, dividerBounds().bottom)

        gravity = Bottom
        assertEquals(toolbarBounds().top, dividerBounds().top)
    }

    @Test
    fun `WHEN the divider is hidden THEN it is not shown for both toolbar positions`() {
        showDivider = false
        setToolbar()

        listOf(Top, Bottom).forEach {
            gravity = it
            composeTestRule.onNodeWithTag(ADDRESSBAR_EDIT_MODE_HORIZONTAL_DIVIDER).assertDoesNotExist()
        }
    }

    @Test
    fun `WHEN the divider is hidden THEN the toolbar size stays the same`() {
        setToolbar()

        listOf(Top, Bottom).forEach {
            gravity = it
            showDivider = true
            val toolbarBoundsWithDivider = toolbarBounds()

            showDivider = false

            assertEquals(toolbarBoundsWithDivider, toolbarBounds())
        }
    }

    @Test
    fun `GIVEN browser actions WHEN transitioning from the display toolbar THEN the URL box widens to the full toolbar width`() {
        var progress by mutableStateOf(0f)
        var hasBrowserActions by mutableStateOf(true)
        composeTestRule.setContent {
            Box(modifier = Modifier.testTag(TOOLBAR)) {
                BrowserEditToolbar(
                    query = "",
                    hint = "Search",
                    browserActionsStart = if (hasBrowserActions) listOf(browserAction()) else emptyList(),
                    browserActionsEnd =
                        if (hasBrowserActions) listOf(browserAction(), browserAction()) else emptyList(),
                    transitionProgress = { progress },
                    onInteraction = {},
                )
            }
        }

        val displayWidth = searchBoxBounds().width
        progress = 0.5f
        val halfwayWidth = searchBoxBounds().width
        progress = 1f
        val editWidth = searchBoxBounds().width

        hasBrowserActions = false

        assertTrue(displayWidth < halfwayWidth)
        assertTrue(halfwayWidth < editWidth)
        assertEquals(searchBoxBounds().width, editWidth)
    }

    @Test
    fun `GIVEN a bottom toolbar without end browser actions WHEN transitioning from the display toolbar THEN the toolbar grows to the edit toolbar height`() {
        var progress by mutableStateOf(0f)
        composeTestRule.setContent {
            Box(modifier = Modifier.testTag(TOOLBAR)) {
                BrowserEditToolbar(
                    query = "",
                    hint = "Search",
                    gravity = Bottom,
                    transitionProgress = { progress },
                    onInteraction = {},
                )
            }
        }

        val displayHeight = toolbarBounds().height
        progress = 1f

        assertEquals(displayHeight + 8.dp, toolbarBounds().height)
    }

    @Test
    fun `GIVEN a taller URL box appearance WHEN shown THEN the toolbar keeps its own height`() {
        var urlBoxAppearance by mutableStateOf<UrlBoxAppearance?>(null)
        composeTestRule.setContent {
            Box(modifier = Modifier.testTag(TOOLBAR)) {
                BrowserEditToolbar(
                    query = "",
                    hint = "Search",
                    urlBoxAppearance = urlBoxAppearance,
                    onInteraction = {},
                )
            }
        }
        val defaultHeight = toolbarBounds().height

        urlBoxAppearance = UrlBoxAppearance(height = { 56.dp })

        assertEquals(defaultHeight, toolbarBounds().height)
    }

    private fun browserAction() =
        ActionButtonRes(
            drawableResId = iconsR.drawable.mozac_ic_tab_tray_24,
            contentDescription = android.R.string.untitled,
            onClick = object : BrowserToolbarEvent {},
        )

    private fun searchBoxBounds() = composeTestRule.onNodeWithTag(ADDRESSBAR_SEARCH_BOX).getUnclippedBoundsInRoot()

    private fun setToolbar() {
        composeTestRule.setContent {
            Box(modifier = Modifier.testTag(TOOLBAR)) {
                BrowserEditToolbar(
                    query = "",
                    hint = "Search",
                    gravity = gravity,
                    showDivider = showDivider,
                    onInteraction = {},
                )
            }
        }
    }

    private fun toolbarBounds() = composeTestRule.onNodeWithTag(TOOLBAR).getUnclippedBoundsInRoot()

    private fun dividerBounds() =
        composeTestRule.onNodeWithTag(ADDRESSBAR_EDIT_MODE_HORIZONTAL_DIVIDER).getUnclippedBoundsInRoot()
}
