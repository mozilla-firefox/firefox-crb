/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

package org.mozilla.focus.exceptions

import mozilla.components.support.test.robolectric.testContext
import org.junit.Assert.assertEquals
import org.junit.Test
import org.junit.runner.RunWith
import org.mozilla.focus.TestFocusApplication
import org.mozilla.focus.ext.components
import org.mozilla.focus.state.AppAction
import org.mozilla.focus.state.Screen
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(application = TestFocusApplication::class)
class NavigateUpFromExceptionsTest {

    private val appStore = testContext.components.appStore
    private val browserStore = testContext.components.store

    @Test
    fun `GIVEN the exceptions page is shown WHEN navigating up from it THEN the privacy settings are shown`() {
        appStore.dispatch(AppAction.OpenSettings(Screen.Settings.Page.PrivacyExceptions))

        navigateUpFromExceptions(appStore, browserStore)

        assertEquals(Screen.Settings(Screen.Settings.Page.Privacy), appStore.state.screen)
    }

    @Test
    fun `GIVEN the user already left the exceptions page WHEN navigating up from it THEN nothing happens`() {
        appStore.dispatch(AppAction.OpenSettings(Screen.Settings.Page.Search))

        navigateUpFromExceptions(appStore, browserStore)

        assertEquals(Screen.Settings(Screen.Settings.Page.Search), appStore.state.screen)
    }
}
