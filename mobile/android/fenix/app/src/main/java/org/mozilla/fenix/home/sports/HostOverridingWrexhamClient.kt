/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

package org.mozilla.fenix.home.sports

import mozilla.appservices.merino.WrexhamClient
import mozilla.appservices.merino.WrexhamClientInterface
import mozilla.appservices.merino.WrexhamConfig
import mozilla.appservices.merino.WrexhamMatchesOptions

/**
 * A [WrexhamClientInterface] that resolves the base host on every request, so that a mock server can be set from the
 * debug drawer without restarting the app.
 *
 * @param hostProvider Returns the base host to use, or null or blank for the production host.
 * @param clientFactory Creates the [WrexhamClientInterface] for a base host, or null for the production host.
 */
class HostOverridingWrexhamClient(
    private val hostProvider: () -> String?,
    private val clientFactory: (String?) -> WrexhamClientInterface = { WrexhamClient(WrexhamConfig(baseHost = it)) },
) : WrexhamClientInterface {

    private var current: Pair<String?, WrexhamClientInterface>? = null

    private val client: WrexhamClientInterface
        @Synchronized get() {
            val host = hostProvider()?.trim()?.takeIf { it.isNotEmpty() }
            return current?.takeIf { it.first == host }?.second
                ?: clientFactory(host).also { current = host to it }
        }

    override fun getMatches(options: WrexhamMatchesOptions): String = client.getMatches(options)

    override fun getStandings(): String = client.getStandings()
}
