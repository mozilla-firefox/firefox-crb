/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

package org.mozilla.focus.settings

import kotlin.test.assertNotNull
import mozilla.components.browser.state.selector.selectedTab
import mozilla.components.browser.state.state.SessionState
import mozilla.components.support.test.robolectric.testContext
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.mozilla.focus.TestFocusApplication
import org.mozilla.focus.ext.components
import org.mozilla.focus.state.Screen
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(application = TestFocusApplication::class)
class OpenInPrivateTabTest {

    @Test
    fun `WHEN a URL is opened in a private tab THEN a selected private tab is added and shown`() {
        val components = testContext.components

        components.openInPrivateTab(URL)

        val tab = assertNotNull(components.store.state.selectedTab)
        assertEquals(URL, tab.content.url)
        assertTrue(tab.content.private)
        assertEquals(SessionState.Source.Internal.Menu, tab.source)
        assertEquals(Screen.Browser(tab.id, false), components.appStore.state.screen)
    }

    private companion object {
        const val URL = "https://www.mozilla.org/"
    }
}
