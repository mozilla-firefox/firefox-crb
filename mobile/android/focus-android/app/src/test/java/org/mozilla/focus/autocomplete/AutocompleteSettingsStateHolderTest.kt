/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

package org.mozilla.focus.autocomplete

import mozilla.components.support.test.robolectric.testContext
import mozilla.telemetry.glean.testing.GleanTestRule
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.mozilla.focus.TestFocusApplication
import org.mozilla.focus.ext.settings
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(application = TestFocusApplication::class)
class AutocompleteSettingsStateHolderTest {

    @get:Rule val gleanTestRule = GleanTestRule(testContext)

    private val settings = testContext.settings

    @Test
    fun `WHEN the stored options change THEN refresh shows them`() {
        val stateHolder = AutocompleteSettingsStateHolder(settings)

        settings.setAutocompleteFromCustomDomainList(false)
        stateHolder.refresh()

        assertFalse(stateHolder.state.customSitesEnabled)
    }

    @Test
    fun `WHEN the top sites and custom sites options change THEN they are saved`() {
        val stateHolder = AutocompleteSettingsStateHolder(settings)

        stateHolder.onTopSitesChange(false)
        stateHolder.onCustomSitesChange(true)

        assertFalse(settings.shouldAutocompleteFromShippedDomainList())
        assertTrue(settings.shouldAutocompleteFromCustomDomainList())
        assertFalse(stateHolder.state.topSitesEnabled)
        assertTrue(stateHolder.state.customSitesEnabled)
    }
}
