/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

package org.mozilla.focus.autocomplete

import mozilla.components.support.test.robolectric.testContext
import mozilla.telemetry.glean.testing.GleanTestRule
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.mozilla.focus.GleanMetrics.Autocomplete
import org.mozilla.focus.R
import org.mozilla.focus.TestFocusApplication
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(application = TestFocusApplication::class)
class AutocompleteAddStateHolderTest {

    @get:Rule val gleanTestRule = GleanTestRule(testContext)

    private val savedDomains = mutableListOf("mozilla.org")
    private var addedCount = 0

    private fun createStateHolder(initialDomain: String = "") =
        AutocompleteAddStateHolder(
            initialDomain = initialDomain,
            loadDomains = { savedDomains.toList() },
            addDomain = { savedDomains.add(it) },
            onDomainAdded = { addedCount++ },
        )

    @Test
    fun `WHEN a valid domain is saved THEN it is trimmed, added and recorded`() {
        val stateHolder = createStateHolder(initialDomain = " example.com ")

        stateHolder.saveDomain()

        assertEquals(listOf("mozilla.org", "example.com"), savedDomains)
        assertEquals(1, addedCount)
        assertEquals(1u, Autocomplete.domainAdded.testGetValue())
        assertNull(stateHolder.state.error)
    }

    @Test
    fun `WHEN a domain already saved is saved again THEN the duplicate error is shown and nothing is added`() {
        val stateHolder = createStateHolder(initialDomain = "mozilla.org")

        stateHolder.saveDomain()

        assertEquals(R.string.preference_autocomplete_duplicate_url_error, stateHolder.state.error)
        assertEquals(listOf("mozilla.org"), savedDomains)
        assertEquals(0, addedCount)
        assertNull(Autocomplete.domainAdded.testGetValue())
    }

    @Test
    fun `GIVEN an error is shown WHEN the domain is edited THEN the error is cleared`() {
        val stateHolder = createStateHolder()
        stateHolder.saveDomain()
        assertTrue(stateHolder.state.error != null)

        stateHolder.onDomainChange("example.com")

        assertEquals("example.com", stateHolder.state.domain)
        assertNull(stateHolder.state.error)
    }
}
