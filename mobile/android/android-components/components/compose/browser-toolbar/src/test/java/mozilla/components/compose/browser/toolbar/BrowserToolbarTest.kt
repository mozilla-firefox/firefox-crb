/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

package mozilla.components.compose.browser.toolbar

import androidx.compose.runtime.snapshots.Snapshot
import androidx.compose.ui.test.getUnclippedBoundsInRoot
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.unit.width
import mozilla.components.compose.browser.toolbar.concept.Action.ActionButtonRes
import mozilla.components.compose.browser.toolbar.concept.BrowserToolbarTestTags.ADDRESSBAR_EDIT_MODE
import mozilla.components.compose.browser.toolbar.concept.BrowserToolbarTestTags.ADDRESSBAR_EDIT_MODE_HORIZONTAL_DIVIDER
import mozilla.components.compose.browser.toolbar.concept.BrowserToolbarTestTags.ADDRESSBAR_HORIZONTAL_DIVIDER
import mozilla.components.compose.browser.toolbar.concept.BrowserToolbarTestTags.ADDRESSBAR_URL_BOX
import mozilla.components.compose.browser.toolbar.store.BrowserToolbarAction.EnterEditMode
import mozilla.components.compose.browser.toolbar.store.BrowserToolbarAction.ExitEditMode
import mozilla.components.compose.browser.toolbar.store.BrowserToolbarInteraction.BrowserToolbarEvent
import mozilla.components.compose.browser.toolbar.store.BrowserToolbarState
import mozilla.components.compose.browser.toolbar.store.BrowserToolbarStore
import mozilla.components.compose.browser.toolbar.store.DisplayState
import mozilla.components.compose.browser.toolbar.store.Mode
import mozilla.components.compose.browser.toolbar.utils.SEARCH_TRANSITION_DURATION_MILLIS
import mozilla.components.ui.icons.R as iconsR
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

@RunWith(RobolectricTestRunner::class)
class BrowserToolbarTest {

    @get:Rule val composeTestRule = createComposeRule()

    private val store = BrowserToolbarStore()

    @Test
    fun `WHEN the divider visibility is not specified THEN the divider is shown while displaying and while editing`() {
        composeTestRule.setContent {
            BrowserToolbar(store = store)
        }

        composeTestRule.onNodeWithTag(ADDRESSBAR_HORIZONTAL_DIVIDER).assertExists()

        store.dispatch(EnterEditMode(isPrivate = false))
        composeTestRule.onNodeWithTag(ADDRESSBAR_EDIT_MODE).assertExists()
        composeTestRule.onNodeWithTag(ADDRESSBAR_EDIT_MODE_HORIZONTAL_DIVIDER).assertExists()
    }

    @Test
    fun `WHEN the divider is hidden THEN no divider is shown before, during and after editing`() {
        composeTestRule.setContent {
            BrowserToolbar(store = store, showDivider = false)
        }

        composeTestRule.onNodeWithTag(ADDRESSBAR_HORIZONTAL_DIVIDER).assertDoesNotExist()

        store.dispatch(EnterEditMode(isPrivate = false))
        composeTestRule.onNodeWithTag(ADDRESSBAR_EDIT_MODE).assertExists()
        composeTestRule.onNodeWithTag(ADDRESSBAR_EDIT_MODE_HORIZONTAL_DIVIDER).assertDoesNotExist()

        store.dispatch(ExitEditMode)
        composeTestRule.onNodeWithTag(ADDRESSBAR_EDIT_MODE).assertDoesNotExist()
        composeTestRule.onNodeWithTag(ADDRESSBAR_HORIZONTAL_DIVIDER).assertDoesNotExist()
    }

    @Test
    fun `GIVEN browser actions WHEN edit mode ends THEN the URL box shrinks back to its display width`() {
        val action =
            ActionButtonRes(
                drawableResId = iconsR.drawable.mozac_ic_tab_tray_24,
                contentDescription = android.R.string.untitled,
                onClick = object : BrowserToolbarEvent {},
            )
        val store =
            BrowserToolbarStore(
                BrowserToolbarState(
                    mode = Mode.EDIT,
                    displayState = DisplayState(browserActionsEnd = listOf(action, action)),
                )
            )
        composeTestRule.mainClock.autoAdvance = false
        composeTestRule.setContent {
            BrowserToolbar(store = store)
        }
        composeTestRule.mainClock.advanceTimeByFrame()

        store.dispatch(ExitEditMode)
        Snapshot.sendApplyNotifications()
        composeTestRule.mainClock.advanceTimeBy(SEARCH_TRANSITION_DURATION_MILLIS / 2L)
        val halfwayWidth = urlBoxWidth()
        composeTestRule.mainClock.advanceTimeBy(SEARCH_TRANSITION_DURATION_MILLIS.toLong())
        val displayWidth = urlBoxWidth()

        assertTrue("$halfwayWidth > $displayWidth", halfwayWidth > displayWidth)
    }

    private fun urlBoxWidth() = composeTestRule.onNodeWithTag(ADDRESSBAR_URL_BOX).getUnclippedBoundsInRoot().width
}
