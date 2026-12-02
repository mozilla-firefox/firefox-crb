/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

package org.mozilla.fenix.tabhistory.fakes

import org.mozilla.fenix.tabhistory.TabHistoryItem
import org.mozilla.fenix.tabhistory.TabHistoryViewInteractor

/** A [TabHistoryViewInteractor] for previews and tests that records every interaction it receives. */
internal class FakeTabHistoryInteractor : TabHistoryViewInteractor {
    val visited = mutableListOf<TabHistoryItem>()

    override fun goToHistoryItem(item: TabHistoryItem) {
        visited.add(item)
    }
}
