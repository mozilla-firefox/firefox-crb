/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

package org.mozilla.focus.settings.permissions.permissionoptions

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertIsSelected
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import mozilla.components.support.test.robolectric.testContext
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.mozilla.focus.R
import org.mozilla.focus.TestFocusApplication
import org.mozilla.focus.ext.components
import org.mozilla.focus.settings.permissions.AutoplayOption
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(application = TestFocusApplication::class, qualifiers = "en")
class SitePermissionOptionsPageTest {

    @get:Rule val composeTestRule = createComposeRule()

    private val goToSettings = testContext.getString(R.string.phone_feature_go_to_settings)

    @Test
    fun `WHEN an option is selected THEN it is saved and the change is reported`() {
        composeTestRule.setContent { SitePermissionOptionsPage(SitePermission.AUTOPLAY) }

        val option = AutoplayOption.BlockAudioVideo()
        composeTestRule.onNodeWithText(testContext.getString(option.titleId)).performClick()

        val saved = SitePermissionOptionsStorage(testContext).permissionSelectedOption(SitePermission.AUTOPLAY)
        assertEquals(option.prefKeyId, saved.prefKeyId)
        assertTrue(testContext.components.appStore.state.sitePermissionOptionChange)
    }

    @Test
    fun `WHEN the site permission changes THEN the option saved for the new permission is selected`() {
        var sitePermission by mutableStateOf(SitePermission.AUTOPLAY)
        composeTestRule.setContent { SitePermissionOptionsPage(sitePermission) }
        composeTestRule.onNodeWithText(testContext.getString(AutoplayOption.BlockAudioVideo().titleId)).performClick()

        sitePermission = SitePermission.CAMERA
        composeTestRule.waitForIdle()

        val saved = SitePermissionOptionsStorage(testContext).permissionSelectedOption(SitePermission.CAMERA)
        composeTestRule.onNodeWithText(testContext.getString(saved.titleId)).assertIsSelected()
    }

    @Test
    fun `GIVEN the Android permission is not granted THEN the way to grant it is shown`() {
        composeTestRule.setContent { SitePermissionOptionsPage(SitePermission.CAMERA) }

        composeTestRule.onNodeWithText(goToSettings).assertIsDisplayed()
    }

    @Test
    fun `GIVEN the permission needs no Android permission THEN the way to grant one is not shown`() {
        composeTestRule.setContent { SitePermissionOptionsPage(SitePermission.AUTOPLAY) }

        composeTestRule.onNodeWithText(goToSettings).assertDoesNotExist()
    }
}
