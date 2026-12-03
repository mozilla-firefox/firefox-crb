/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

package org.mozilla.fenix.compose.list

import androidx.compose.foundation.layout.Column
import androidx.compose.ui.test.assertIsEnabled
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.test.onNodeWithText
import androidx.test.ext.junit.runners.AndroidJUnit4
import mozilla.components.compose.base.theme.Theme
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.mozilla.fenix.theme.FirefoxTheme

@RunWith(AndroidJUnit4::class)
class ListItemTest {
    @get:Rule val composeTestRule = createComposeRule()

    @Test
    fun `GIVEN radio button list items WHEN they are shown THEN their enabled state is exposed`() {
        composeTestRule.setContent {
            FirefoxTheme(theme = Theme.Light) {
                Column {
                    RadioButtonListItem(label = "Enabled", selected = false, onClick = {})
                    RadioButtonListItem(label = "Disabled", selected = false, enabled = false, onClick = {})
                }
            }
        }

        composeTestRule.onNodeWithText("Enabled").assertIsEnabled()
        composeTestRule.onNodeWithText("Disabled").assertIsNotEnabled()
    }

    @Test
    fun `GIVEN switch list items WHEN they are shown THEN their enabled state is exposed`() {
        composeTestRule.setContent {
            FirefoxTheme(theme = Theme.Light) {
                Column {
                    SwitchListItem(label = "Enabled", checked = false, onClick = {})
                    SwitchListItem(label = "Disabled", checked = false, enabled = false, onClick = {})
                }
            }
        }

        composeTestRule.onNodeWithText("Enabled").assertIsEnabled()
        composeTestRule.onNodeWithText("Disabled").assertIsNotEnabled()
    }
}
