/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

package org.mozilla.focus.settings

import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.test.onNodeWithTag
import mozilla.components.lib.crash.R as crashR
import mozilla.components.support.test.robolectric.testContext
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.mozilla.focus.R
import org.mozilla.focus.TestFocusApplication
import org.mozilla.focus.ext.components
import org.mozilla.focus.settings.permissions.permissionoptions.SitePermission
import org.mozilla.focus.state.AppAction
import org.mozilla.focus.state.Screen
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(application = TestFocusApplication::class, qualifiers = "en")
class SettingsHostTest {

    @get:Rule val composeTestRule = createComposeRule()

    private val appStore
        get() = testContext.components.appStore

    private fun setContent() {
        composeTestRule.setContent { SettingsHost(appStore = appStore, onNavigateUp = {}) }
    }

    private fun assertPaneTitle(title: String) {
        composeTestRule.onNode(SemanticsMatcher.expectValue(SemanticsProperties.PaneTitle, title)).assertExists()
    }

    @Test
    fun `GIVEN a settings page WHEN the host is shown THEN it shows the page with its title`() {
        appStore.dispatch(AppAction.OpenSettings(Screen.Settings.Page.Mozilla))

        setContent()

        assertPaneTitle(testContext.getString(R.string.preference_category_mozilla))
        composeTestRule.onNodeWithTag(MozillaSettingsTestTags.ABOUT).assertExists()
    }

    @Test
    fun `WHEN the settings page changes THEN the host shows the new page`() {
        appStore.dispatch(AppAction.OpenSettings(Screen.Settings.Page.Start))
        setContent()

        appStore.dispatch(AppAction.OpenSettings(Screen.Settings.Page.Mozilla))
        composeTestRule.waitForIdle()

        assertPaneTitle(testContext.getString(R.string.preference_category_mozilla))
        composeTestRule.onNodeWithTag(MozillaSettingsTestTags.ABOUT).assertExists()
    }

    @Test
    fun `GIVEN a page with top bar actions WHEN another page is shown THEN its actions leave with it`() {
        appStore.dispatch(AppAction.OpenSettings(Screen.Settings.Page.SearchRemove))
        setContent()
        composeTestRule.onNodeWithTag(RemoveSearchEnginesTestTags.DELETE).assertExists()

        appStore.dispatch(AppAction.OpenSettings(Screen.Settings.Page.Mozilla))
        composeTestRule.waitForIdle()

        composeTestRule.onNodeWithTag(RemoveSearchEnginesTestTags.DELETE).assertDoesNotExist()
    }

    @Test
    fun `GIVEN the site permission options or crash list screens WHEN the host is shown THEN it shows their titles`() {
        appStore.dispatch(AppAction.OpenSitePermissionOptionsScreen(SitePermission.AUTOPLAY))
        setContent()
        assertPaneTitle(testContext.getString(R.string.preference_autoplay))

        appStore.dispatch(AppAction.OpenCrashList)
        composeTestRule.waitForIdle()
        assertPaneTitle(testContext.getString(crashR.string.mozac_lib_crash_activity_title))
    }

    @Test
    fun `WHEN the app leaves settings THEN the last settings page stays shown until the host is replaced`() {
        appStore.dispatch(AppAction.OpenSettings(Screen.Settings.Page.Mozilla))
        setContent()

        appStore.dispatch(AppAction.ShowHomeScreen())
        composeTestRule.waitForIdle()

        assertFalse(appStore.state.screen.isSettingsScreen())
        assertPaneTitle(testContext.getString(R.string.preference_category_mozilla))
    }

    @Test
    fun `WHEN checking the screens THEN only the settings, site permission options and crash list screens are settings screens`() {
        assertTrue(Screen.Settings(Screen.Settings.Page.Start).isSettingsScreen())
        assertTrue(Screen.SitePermissionOptionsScreen(SitePermission.CAMERA).isSettingsScreen())
        assertTrue(Screen.CrashListScreen.isSettingsScreen())
        assertFalse(Screen.Home().isSettingsScreen())
        assertFalse(Screen.FirstRun.isSettingsScreen())
    }
}
