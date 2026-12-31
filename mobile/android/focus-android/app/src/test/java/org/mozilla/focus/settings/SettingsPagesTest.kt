/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

package org.mozilla.focus.settings

import androidx.compose.runtime.Composable
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import mozilla.components.support.test.robolectric.testContext
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.mozilla.focus.R
import org.mozilla.focus.TestFocusApplication
import org.mozilla.focus.ext.components
import org.mozilla.focus.state.Screen
import org.mozilla.focus.ui.theme.FocusTheme
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(application = TestFocusApplication::class, qualifiers = "en")
class SettingsPagesTest {

    @get:Rule val composeTestRule = createComposeRule()

    private val components
        get() = testContext.components

    private fun setContent(page: @Composable () -> Unit) {
        composeTestRule.setContent { FocusTheme { page() } }
    }

    @Test
    fun `WHEN a setting of the start page is clicked THEN its page is opened`() {
        setContent { SettingsPage() }

        composeTestRule.onNodeWithText(testContext.getString(R.string.preference_category_search)).performClick()

        assertEquals(Screen.Settings(Screen.Settings.Page.Search), components.appStore.state.screen)
    }

    @Test
    fun `WHEN the about, libraries and crash reports rows of the Mozilla page are clicked THEN their pages are opened`() {
        setContent { MozillaSettingsPage() }

        mapOf(
                MozillaSettingsTestTags.ABOUT to Screen.Settings.Page.About,
                MozillaSettingsTestTags.LIBRARIES_WE_USE to Screen.Settings.Page.Licenses,
                MozillaSettingsTestTags.CRASH_REPORTS to Screen.Settings.Page.CrashList,
            )
            .forEach { entry ->
                composeTestRule.onNodeWithTag(entry.key).performScrollTo().performClick()

                assertEquals(Screen.Settings(entry.value), components.appStore.state.screen)
            }
    }
}
