/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

package org.mozilla.fenix.tabhistory.ui

import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.assert
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.test.ext.junit.runners.AndroidJUnit4
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.mozilla.fenix.tabhistory.TabHistoryItem
import org.mozilla.fenix.tabhistory.fakes.FakeTabHistoryInteractor

@RunWith(AndroidJUnit4::class)
class TabHistoryTest {

    @get:Rule val composeTestRule = createComposeRule()

    private val mozilla =
        TabHistoryItem(title = "Mozilla", url = "https://www.mozilla.org", index = 0, isSelected = false)
    private val example = TabHistoryItem(title = "Example", url = "https://example.com", index = 1, isSelected = true)
    private val interactor = FakeTabHistoryInteractor()

    @Test
    fun `WHEN the tab history sheet is displayed THEN the title and URL of every history item are shown`() {
        setContent(items = listOf(mozilla, example))

        composeTestRule.onNodeWithText("Mozilla").assertIsDisplayed()
        composeTestRule.onNodeWithText("https://www.mozilla.org").assertIsDisplayed()
        composeTestRule.onNodeWithText("Example").assertIsDisplayed()
        composeTestRule.onNodeWithText("https://example.com").assertIsDisplayed()
    }

    @Test
    fun `GIVEN a URL with encoded characters WHEN its history item is displayed THEN the URL is shown decoded`() {
        setContent(
            items =
                listOf(
                    TabHistoryItem(
                        title = "Firefox",
                        url = "https://mozilla.org/%D1%82%D0%B5%D1%81%D1%82%20a",
                        index = 0,
                        isSelected = true,
                    )
                )
        )

        composeTestRule.onNodeWithText("https://mozilla.org/тест%20a").assertIsDisplayed()
    }

    @Test
    fun `WHEN the tab history sheet is displayed THEN only the current history item is selected`() {
        setContent(items = listOf(mozilla, example))

        composeTestRule.onNode(hasText("Example") and isSelected(true), useUnmergedTree = false).assertIsDisplayed()
        composeTestRule.onNode(hasText("Mozilla"), useUnmergedTree = false).assert(isSelected(false))
    }

    @Test
    fun `WHEN a history item is clicked THEN the tab goes to that history item`() {
        setContent(items = listOf(mozilla, example))

        composeTestRule.onNodeWithText("Mozilla").performClick()

        assertEquals(listOf(mozilla), interactor.visited)
    }

    private fun isSelected(selected: Boolean) = SemanticsMatcher.expectValue(SemanticsProperties.Selected, selected)

    private fun setContent(items: List<TabHistoryItem>) {
        composeTestRule.setContent {
            TabHistory(items = items, interactor = interactor, onRequestDismiss = {})
        }
    }
}
