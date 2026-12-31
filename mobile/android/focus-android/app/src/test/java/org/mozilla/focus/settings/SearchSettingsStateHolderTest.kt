/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

package org.mozilla.focus.settings

import mozilla.components.support.test.robolectric.testContext
import mozilla.telemetry.glean.testing.GleanTestRule
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.mozilla.focus.TestFocusApplication
import org.mozilla.focus.ext.components
import org.mozilla.focus.ext.settings
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(application = TestFocusApplication::class)
class SearchSettingsStateHolderTest {

    @get:Rule val gleanTestRule = GleanTestRule(testContext)

    private val settings = testContext.settings

    private fun createStateHolder() = SearchSettingsStateHolder(settings, testContext.components.store)

    @Test
    fun `WHEN the autocomplete options change on their page THEN refresh shows whether autocomplete is on`() {
        val stateHolder = createStateHolder()

        settings.setAutocompleteFromShippedDomainList(false)
        settings.setAutocompleteFromCustomDomainList(false)
        stateHolder.refresh()

        assertFalse(stateHolder.state.autocompleteEnabled)
    }

    @Test
    fun `WHEN search suggestions change THEN they are saved`() {
        val stateHolder = createStateHolder()
        val enabled = !stateHolder.state.searchSuggestionsEnabled

        stateHolder.onSearchSuggestionsChange(enabled)

        assertEquals(enabled, settings.shouldShowSearchSuggestions())
        assertEquals(enabled, stateHolder.state.searchSuggestionsEnabled)
    }
}
