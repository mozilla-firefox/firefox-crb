/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

package org.mozilla.fenix.compose

import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.assert
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.test.ext.junit.runners.AndroidJUnit4
import mozilla.components.support.test.robolectric.testContext
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.mozilla.fenix.R

@RunWith(AndroidJUnit4::class)
class FenixTopAppBarTest {

    @get:Rule val composeTestRule = createComposeRule()

    @Test
    fun `WHEN the top app bar is displayed THEN the title is shown as a heading`() {
        setContent()

        composeTestRule
            .onNodeWithText("Title")
            .assertIsDisplayed()
            .assert(SemanticsMatcher.keyIsDefined(SemanticsProperties.Heading))
    }

    @Test
    fun `GIVEN selection mode WHEN the top app bar is displayed THEN the selection title is shown instead of the title`() {
        setContent(isInSelectionMode = true)

        composeTestRule.onNodeWithText("2 selected").assertIsDisplayed()
        composeTestRule.onNodeWithText("Title").assertDoesNotExist()
    }

    @Test
    fun `WHEN the up navigation button is clicked THEN onNavigateUp is invoked`() {
        var navigateUpCount = 0
        setContent(onNavigateUp = { navigateUpCount++ })

        composeTestRule
            .onNodeWithContentDescription(testContext.getString(R.string.action_bar_up_description))
            .performClick()

        assertEquals(1, navigateUpCount)
    }

    private fun setContent(isInSelectionMode: Boolean = false, onNavigateUp: () -> Unit = {}) {
        composeTestRule.setContent {
            FenixTopAppBar(
                title = "Title",
                onNavigateUp = onNavigateUp,
                selectionTitle = "2 selected",
                isInSelectionMode = isInSelectionMode,
            )
        }
    }
}
