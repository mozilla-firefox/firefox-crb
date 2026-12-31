/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

package org.mozilla.focus.settings

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.test.onNodeWithText
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

@RunWith(RobolectricTestRunner::class)
class PageTopBarActionsTest {

    @get:Rule val composeTestRule = createComposeRule()

    private var showPage by mutableStateOf(true)

    @Composable
    private fun Host() {
        val pageActions = remember { mutableStateOf<(@Composable RowScope.() -> Unit)?>(null) }
        Column {
            Row { pageActions.value?.invoke(this) }
            CompositionLocalProvider(LocalPageTopBarActions provides pageActions) {
                if (showPage) {
                    PageTopBarActions { Text(ACTION) }
                }
            }
        }
    }

    @Test
    fun `GIVEN a page with actions WHEN it is shown THEN its host shows the actions`() {
        composeTestRule.setContent { Host() }

        composeTestRule.onNodeWithText(ACTION).assertIsDisplayed()
    }

    @Test
    fun `GIVEN a page with actions WHEN it is no longer shown THEN its host removes the actions`() {
        composeTestRule.setContent { Host() }

        showPage = false

        composeTestRule.onNodeWithText(ACTION).assertDoesNotExist()
    }

    private companion object {
        const val ACTION = "Action"
    }
}
