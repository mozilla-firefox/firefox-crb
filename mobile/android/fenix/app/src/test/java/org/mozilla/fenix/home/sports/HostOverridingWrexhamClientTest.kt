/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

package org.mozilla.fenix.home.sports

import mozilla.appservices.merino.WrexhamClientInterface
import mozilla.appservices.merino.WrexhamMatchesOptions
import org.junit.Assert.assertEquals
import org.junit.Test

class HostOverridingWrexhamClientTest {

    private class FakeClient(val name: String) : WrexhamClientInterface {
        override fun getMatches(options: WrexhamMatchesOptions): String = name

        override fun getStandings(): String = name
    }

    private val createdFor = mutableListOf<String?>()
    private var host: String? = null

    private val client =
        HostOverridingWrexhamClient(
            hostProvider = { host },
            clientFactory = { createdFor.add(it); FakeClient(name = it ?: "production") },
        )

    private val options = WrexhamMatchesOptions(limit = null)

    @Test
    fun `GIVEN no host WHEN fetching THEN the production client is used`() {
        assertEquals("production", client.getMatches(options))
        assertEquals(listOf<String?>(null), createdFor)
    }

    @Test
    fun `GIVEN a blank host WHEN fetching THEN the production client is used`() {
        host = "  "

        assertEquals("production", client.getMatches(options))
    }

    @Test
    fun `GIVEN a host WHEN fetching THEN a client for the trimmed host is used`() {
        host = " https://mock.example.com "

        assertEquals("https://mock.example.com", client.getMatches(options))
    }

    @Test
    fun `GIVEN an unchanged host WHEN fetching twice THEN the client is created once`() {
        host = "https://mock.example.com"

        client.getMatches(options)
        client.getStandings()

        assertEquals(listOf<String?>("https://mock.example.com"), createdFor)
    }

    @Test
    fun `GIVEN the host changes WHEN fetching THEN a new client is created`() {
        host = "https://mock.example.com"
        client.getMatches(options)

        host = ""

        assertEquals("production", client.getMatches(options))
        assertEquals(listOf<String?>("https://mock.example.com", null), createdFor)
    }
}
