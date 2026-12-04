/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

package mozilla.components.feature.listentopage

import kotlinx.coroutines.flow.Flow
import mozilla.components.feature.listentopage.ListenAction.User.Session.StopSource
import mozilla.components.feature.listentopage.playback.ArticleDisplayData

/** Tells a listening session about the tab it reads from. */
interface ListenTabMonitor {
    /** What the playback notification and the lock screen say about the article loaded in [tabId]. */
    fun describeArticle(tabId: String): ArticleDisplayData

    /**
     * Emits why a session reading [tabId] has to stop, such as the tab being closed, navigated elsewhere or leaving
     * reader mode.
     *
     * What the tab shows is taken when this is called rather than when the flow is collected, so that a change made in
     * between still stops the session.
     */
    fun stopSources(tabId: String): Flow<StopSource>
}
