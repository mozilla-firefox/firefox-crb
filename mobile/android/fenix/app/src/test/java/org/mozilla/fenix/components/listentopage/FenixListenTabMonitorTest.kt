/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

package org.mozilla.fenix.components.listentopage

import androidx.test.ext.junit.runners.AndroidJUnit4
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.toList
import kotlinx.coroutines.launch
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.UnconfinedTestDispatcher
import kotlinx.coroutines.test.runTest
import mozilla.components.browser.state.action.ContentAction
import mozilla.components.browser.state.action.ReaderAction
import mozilla.components.browser.state.action.TabListAction
import mozilla.components.browser.state.state.BrowserState
import mozilla.components.browser.state.state.ReaderState
import mozilla.components.browser.state.state.TabSessionState
import mozilla.components.browser.state.state.createTab
import mozilla.components.browser.state.store.BrowserStore
import mozilla.components.feature.listentopage.ListenAction.User.Session.StopSource
import mozilla.components.feature.listentopage.playback.ArticleDisplayData
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test
import org.junit.runner.RunWith

private const val TAB_ID = "tab-1"
private const val OTHER_TAB_ID = "tab-2"
private const val URL = "https://example.org/article"
private const val READER_URL = "moz-extension://readerview/readerview.html?url=$URL&id=reader-1"

@OptIn(ExperimentalCoroutinesApi::class)
@RunWith(AndroidJUnit4::class)
class FenixListenTabMonitorTest {

    @Test
    fun `WHEN a tab is described THEN its title and site are given`() {
        val monitor = FenixListenTabMonitor(browserStoreWithOpenTabs(title = "An article"))

        assertEquals(ArticleDisplayData(title = "An article", site = "example.org"), monitor.describeArticle(TAB_ID))
    }

    @Test
    fun `WHEN a tab has no title THEN it is described as having none`() {
        val monitor = FenixListenTabMonitor(browserStoreWithOpenTabs())

        assertNull(monitor.describeArticle(TAB_ID).title)
    }

    @Test
    fun `WHEN a reader view tab is described THEN it is named by its own site rather than the reader URL`() {
        val monitor = FenixListenTabMonitor(browserStoreWith(readerViewTab()))

        assertEquals("example.org", monitor.describeArticle(TAB_ID).site)
    }

    @Test
    fun `WHEN the URL of a tab names no site THEN it is described without one`() {
        val hostless = createTab(url = "data:text/html,<p>Article</p>", id = TAB_ID)
        val monitor = FenixListenTabMonitor(browserStoreWith(hostless))

        assertNull(monitor.describeArticle(TAB_ID).site)
    }

    @Test
    fun `WHEN a private tab is described THEN it is described as private`() {
        val privateTab = createTab(url = URL, id = TAB_ID, title = "An article", private = true)
        val monitor = FenixListenTabMonitor(browserStoreWith(privateTab))

        assertEquals(
            ArticleDisplayData(title = "An article", site = "example.org", isPrivate = true),
            monitor.describeArticle(TAB_ID),
        )
    }

    @Test
    fun `WHEN the tab is missing THEN it is described with nothing`() {
        val monitor = FenixListenTabMonitor(BrowserStore())

        assertEquals(ArticleDisplayData(), monitor.describeArticle(TAB_ID))
    }

    @Test
    fun `WHEN the listened tab is closed THEN the session stops as the tab was closed`() = runTest {
        val browserStore = browserStoreWithOpenTabs()
        val stops = collectStops(browserStore)

        browserStore.dispatch(TabListAction.RemoveTabAction(TAB_ID))

        assertEquals(listOf(StopSource.TabClosed), stops)
    }

    @Test
    fun `WHEN another tab is closed THEN the session does not stop`() = runTest {
        val browserStore = browserStoreWithOpenTabs()
        val stops = collectStops(browserStore)

        browserStore.dispatch(TabListAction.RemoveTabAction(OTHER_TAB_ID))

        assertEquals(emptyList<StopSource>(), stops)
    }

    @Test
    fun `WHEN the listened tab leaves reader mode THEN the session stops as reader mode was closed`() = runTest {
        val browserStore = browserStoreWithOpenTabs()
        val stops = collectStops(browserStore)

        browserStore.dispatch(ReaderAction.UpdateReaderActiveAction(TAB_ID, false))

        assertEquals(listOf(StopSource.ReaderModeClosed), stops)
    }

    @Test
    fun `WHEN another tab leaves reader mode THEN the session does not stop`() = runTest {
        val browserStore = browserStoreWithOpenTabs()
        val stops = collectStops(browserStore)

        browserStore.dispatch(ReaderAction.UpdateReaderActiveAction(OTHER_TAB_ID, false))

        assertEquals(emptyList<StopSource>(), stops)
    }

    @Test
    fun `WHEN the listened tab navigates elsewhere THEN the session stops as the tab was closed`() = runTest {
        val browserStore = browserStoreWithOpenTabs()
        val stops = collectStops(browserStore)

        browserStore.dispatch(ContentAction.UpdateUrlAction(TAB_ID, "https://example.org/other-article"))

        assertEquals(listOf(StopSource.TabClosed), stops)
    }

    @Test
    fun `WHEN another tab navigates elsewhere THEN the session does not stop`() = runTest {
        val browserStore = browserStoreWithOpenTabs()
        val stops = collectStops(browserStore)

        browserStore.dispatch(ContentAction.UpdateUrlAction(OTHER_TAB_ID, "https://example.org/other-article"))

        assertEquals(emptyList<StopSource>(), stops)
    }

    @Test
    fun `WHEN the listened tab returns from reader view to the article THEN the session does not stop`() = runTest {
        val browserStore = browserStoreWith(readerViewTab())
        val stops = collectStops(browserStore)

        browserStore.dispatch(ReaderAction.ClearReaderActiveUrlAction(TAB_ID))
        browserStore.dispatch(ContentAction.UpdateUrlAction(TAB_ID, URL))

        assertEquals(emptyList<StopSource>(), stops)
    }

    @Test
    fun `WHEN the tab changes before the stops are collected THEN the session still stops`() = runTest {
        val browserStore = browserStoreWithOpenTabs()
        val stopSources = FenixListenTabMonitor(browserStore).stopSources(TAB_ID)

        browserStore.dispatch(ContentAction.UpdateUrlAction(TAB_ID, "https://example.org/other-article"))
        val stops = mutableListOf<StopSource>()
        backgroundScope.launch(UnconfinedTestDispatcher(testScheduler)) { stopSources.toList(stops) }

        assertEquals(listOf(StopSource.TabClosed), stops)
    }

    /** Collects the reasons a session reading [TAB_ID] in [browserStore] has to stop, as they are emitted. */
    private fun TestScope.collectStops(browserStore: BrowserStore): List<StopSource> {
        val stops = mutableListOf<StopSource>()
        val stopSources = FenixListenTabMonitor(browserStore).stopSources(TAB_ID)
        backgroundScope.launch(UnconfinedTestDispatcher(testScheduler)) { stopSources.toList(stops) }
        return stops
    }

    private fun readerViewTab() =
        createTab(url = READER_URL, id = TAB_ID, readerState = ReaderState(active = true, activeUrl = URL))

    private fun browserStoreWith(tab: TabSessionState) =
        BrowserStore(BrowserState(tabs = listOf(tab), selectedTabId = tab.id))

    /**
     * A browser with both tabs open and in reader mode, and [TAB_ID] selected, which is what a session sees when it
     * starts: listening is only offered from the reader view of the selected tab.
     */
    private fun browserStoreWithOpenTabs(title: String = "") =
        BrowserStore(
            BrowserState(
                tabs =
                    listOf(
                        createTab(url = URL, id = TAB_ID, title = title, readerState = ReaderState(active = true)),
                        createTab(url = URL, id = OTHER_TAB_ID, readerState = ReaderState(active = true)),
                    ),
                selectedTabId = TAB_ID,
            )
        )
}
