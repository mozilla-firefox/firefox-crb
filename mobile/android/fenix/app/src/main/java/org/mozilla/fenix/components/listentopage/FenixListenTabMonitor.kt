/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

package org.mozilla.fenix.components.listentopage

import androidx.core.net.toUri
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.mapNotNull
import mozilla.components.browser.state.selector.findTab
import mozilla.components.browser.state.state.TabSessionState
import mozilla.components.browser.state.store.BrowserStore
import mozilla.components.feature.listentopage.ListenAction.User.Session.StopSource
import mozilla.components.feature.listentopage.ListenTabMonitor
import mozilla.components.feature.listentopage.playback.ArticleDisplayData
import mozilla.components.support.ktx.kotlin.stripCommonSubdomains

/** A [ListenTabMonitor] that reads the listened tab from the [browserStore]. */
class FenixListenTabMonitor(private val browserStore: BrowserStore) : ListenTabMonitor {

    override fun describeArticle(tabId: String): ArticleDisplayData {
        val tab = browserStore.state.findTab(tabId)
        return ArticleDisplayData(
            title = tab?.content?.title?.takeIf { it.isNotBlank() },
            site = tab?.pageUrl?.toUri()?.host?.takeIf { it.isNotBlank() }?.stripCommonSubdomains(),
            isPrivate = tab?.content?.private == true,
        )
    }

    override fun stopSources(tabId: String): Flow<StopSource> {
        val startingTab = browserStore.state.findTab(tabId)
        val startingTabUrl = startingTab?.content?.url
        val startingTabPageUrl = startingTab?.pageUrl
        val startedInReaderMode = startingTab?.readerState?.active == true

        return browserStore.stateFlow.mapNotNull { state ->
            val tab = state.findTab(tabId)
            when {
                tab == null -> StopSource.TabClosed
                // checks if the tab's url has been updated while listening to the tab
                tab.content.url != startingTabUrl && tab.pageUrl != startingTabPageUrl -> StopSource.TabClosed
                startedInReaderMode && !tab.readerState.active -> StopSource.ReaderModeClosed
                else -> null
            }
        }
    }
}

/**
 * The page this tab shows: in reader mode the article the reader view renders, rather than the reader view's own URL.
 */
private val TabSessionState.pageUrl: String
    get() = readerState.activeUrl ?: content.url
