/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

package org.mozilla.fenix.components

import androidx.test.ext.junit.runners.AndroidJUnit4
import io.mockk.mockk
import kotlin.test.assertIs
import mozilla.components.browser.state.action.BrowserAction
import mozilla.components.browser.state.action.ContentAction
import mozilla.components.browser.state.action.CrashAction
import mozilla.components.browser.state.action.EngineAction
import mozilla.components.browser.state.action.InitAction
import mozilla.components.browser.state.action.TabListAction
import mozilla.components.browser.state.state.BrowserState
import mozilla.components.browser.state.state.TabSessionState
import mozilla.components.browser.state.state.content.HistoryState
import mozilla.components.browser.state.state.createTab
import mozilla.components.browser.state.store.BrowserStore
import mozilla.components.concept.engine.EngineSession
import mozilla.components.concept.engine.EngineSessionState
import mozilla.components.concept.engine.history.HistoryItem
import mozilla.components.concept.engine.utils.ABOUT_HOME_URL
import mozilla.components.lib.state.Middleware
import org.junit.Assert.assertEquals
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith

@RunWith(AndroidJUnit4::class)
class HomepageTabInitialLoadMiddlewareTest {
    private val tabId = "homepage-tab"
    private val url = "https://www.mozilla.org"

    private lateinit var actions: MutableList<BrowserAction>
    private lateinit var captureMiddleware: Middleware<BrowserState, BrowserAction>

    @Before
    fun setup() {
        actions = mutableListOf()
        captureMiddleware = { _, next, action ->
            if (action !is InitAction) {
                actions.add(action)
            }
            if (!action.requiresEngineMiddleware()) {
                next(action)
            }
        }
    }

    @Test
    fun `GIVEN a homepage tab without engine session WHEN a url is loaded THEN create the engine session and defer the load`() {
        val store = createStore()

        store.dispatch(EngineAction.LoadUrlAction(tabId, url))

        assertEquals(listOf(EngineAction.CreateEngineSessionAction(tabId)), actions)
    }

    @Test
    fun `GIVEN a deferred load WHEN about_home is added to the session history THEN dispatch the deferred load after the history update`() {
        val store = createStore()
        val load = EngineAction.LoadUrlAction(tabId, url, additionalHeaders = mapOf("X-Extra-Header" to "true"))

        store.dispatch(load)
        linkEngineSession(store)
        commitAboutHome(store)

        assertIs<ContentAction.UpdateHistoryStateAction>(actions[actions.size - 2])
        assertEquals(load, actions.last())
    }

    @Test
    fun `GIVEN a deferred load WHEN about_home commits and stops without a history update THEN dispatch the deferred load`() {
        val store = createStore()

        store.dispatch(EngineAction.LoadUrlAction(tabId, url))
        linkEngineSession(store)
        store.dispatch(ContentAction.UpdateLoadingStateAction(tabId, loading = true))
        store.dispatch(ContentAction.UpdateUrlAction(tabId, ABOUT_HOME_URL))

        assertEquals(emptyList<EngineAction.LoadUrlAction>(), loadUrlActions())

        store.dispatch(ContentAction.UpdateLoadingStateAction(tabId, loading = false))

        assertEquals(listOf(EngineAction.LoadUrlAction(tabId, url)), loadUrlActions())
    }

    @Test
    fun `GIVEN a deferred load and about_home already in history WHEN a url is submitted again THEN load it immediately`() {
        val tab = createTab(url = ABOUT_HOME_URL, id = tabId)
        val store =
            createStore(
                tab =
                    tab.copy(
                        content =
                            tab.content.copy(
                                history = HistoryState(listOf(HistoryItem(title = "", uri = ABOUT_HOME_URL)), 0)
                            )
                    )
            )

        store.dispatch(EngineAction.LoadUrlAction(tabId, url))
        linkEngineSession(store)
        store.dispatch(EngineAction.LoadUrlAction(tabId, "https://www.firefox.com"))
        store.dispatch(ContentAction.UpdateLoadingStateAction(tabId, loading = false))

        assertEquals(listOf(EngineAction.LoadUrlAction(tabId, "https://www.firefox.com")), loadUrlActions())
    }

    @Test
    fun `GIVEN a flushed load WHEN about_home stops loading THEN do not dispatch the load again`() {
        val store = createStore()

        store.dispatch(EngineAction.LoadUrlAction(tabId, url))
        linkEngineSession(store)
        commitAboutHome(store)
        store.dispatch(ContentAction.UpdateLoadingStateAction(tabId, loading = false))

        assertEquals(listOf(EngineAction.LoadUrlAction(tabId, url)), loadUrlActions())
    }

    @Test
    fun `GIVEN a deferred load WHEN another load is requested before about_home commits THEN only the latest is loaded`() {
        val store = createStore()

        store.dispatch(EngineAction.LoadUrlAction(tabId, url))
        linkEngineSession(store)
        store.dispatch(EngineAction.LoadUrlAction(tabId, "https://www.firefox.com"))
        commitAboutHome(store)

        assertEquals(listOf(EngineAction.LoadUrlAction(tabId, "https://www.firefox.com")), loadUrlActions())
    }

    @Test
    fun `GIVEN a deferred load WHEN about_home stops loading without committing THEN dispatch the deferred load`() {
        val store = createStore()

        store.dispatch(EngineAction.LoadUrlAction(tabId, url))
        linkEngineSession(store)
        store.dispatch(ContentAction.UpdateLoadingStateAction(tabId, loading = true))
        store.dispatch(ContentAction.UpdateLoadingStateAction(tabId, loading = false))

        assertEquals(listOf(EngineAction.LoadUrlAction(tabId, url)), loadUrlActions())
    }

    @Test
    fun `GIVEN a deferred load WHEN loading stops before about_home started loading THEN keep deferring the load`() {
        val store = createStore()

        store.dispatch(EngineAction.LoadUrlAction(tabId, url))
        linkEngineSession(store)
        store.dispatch(ContentAction.UpdateLoadingStateAction(tabId, loading = false))

        assertEquals(emptyList<EngineAction.LoadUrlAction>(), loadUrlActions())
    }

    @Test
    fun `GIVEN a deferred load WHEN loading starts THEN keep deferring the load`() {
        val store = createStore()

        store.dispatch(EngineAction.LoadUrlAction(tabId, url))
        linkEngineSession(store)
        store.dispatch(ContentAction.UpdateLoadingStateAction(tabId, loading = true))

        assertEquals(emptyList<EngineAction.LoadUrlAction>(), loadUrlActions())
    }

    @Test
    fun `GIVEN a deferred load WHEN a different url commits THEN drop the deferred load`() {
        val store = createStore()

        store.dispatch(EngineAction.LoadUrlAction(tabId, url))
        linkEngineSession(store)
        store.dispatch(ContentAction.UpdateUrlAction(tabId, "https://www.firefox.com"))
        store.dispatch(ContentAction.UpdateLoadingStateAction(tabId, loading = false))

        assertEquals(emptyList<EngineAction.LoadUrlAction>(), loadUrlActions())
    }

    @Test
    fun `GIVEN a deferred load WHEN about_home is requested again THEN drop the deferred load`() {
        val store = createStore()

        store.dispatch(EngineAction.LoadUrlAction(tabId, url))
        linkEngineSession(store)
        store.dispatch(EngineAction.LoadUrlAction(tabId, ABOUT_HOME_URL))
        commitAboutHome(store)

        assertEquals(emptyList<EngineAction.LoadUrlAction>(), loadUrlActions())
    }

    @Test
    fun `GIVEN a deferred load WHEN another navigation happens on the tab THEN drop the deferred load`() {
        val dropActions =
            listOf(
                EngineAction.OptimizedLoadUrlTriggeredAction(tabId, "https://www.firefox.com"),
                EngineAction.ToggleDesktopModeAction(tabId, enable = true),
                EngineAction.LoadDataAction(tabId, "data"),
                EngineAction.ReloadAction(tabId),
                EngineAction.GoBackAction(tabId),
                EngineAction.GoForwardAction(tabId),
                EngineAction.GoToHistoryIndexAction(tabId, 0),
                EngineAction.UnlinkEngineSessionAction(tabId),
                EngineAction.SuspendEngineSessionAction(tabId),
                EngineAction.KillEngineSessionAction(tabId),
                CrashAction.SessionCrashedAction(tabId),
            )

        dropActions.forEach { dropAction ->
            setup()
            val store = createStore()

            store.dispatch(EngineAction.LoadUrlAction(tabId, url))
            linkEngineSession(store)
            store.dispatch(dropAction)
            commitAboutHome(store)

            assertEquals("Expected $dropAction to drop the deferred load", emptyList<BrowserAction>(), loadUrlActions())
        }
    }

    @Test
    fun `GIVEN a deferred load WHEN the tab is closed THEN do not create an engine session or dispatch the load`() {
        val store = createStore()

        store.dispatch(EngineAction.LoadUrlAction(tabId, url))
        linkEngineSession(store)
        val actionCount = actions.size
        store.dispatch(EngineAction.UnlinkEngineSessionAction(tabId))
        store.dispatch(TabListAction.RemoveTabAction(tabId))

        assertEquals(
            listOf(EngineAction.UnlinkEngineSessionAction(tabId), TabListAction.RemoveTabAction(tabId)),
            actions.drop(actionCount),
        )
    }

    @Test
    fun `GIVEN a homepage tab whose engine session was just linked WHEN a url is loaded THEN defer the load until about_home commits`() {
        val store = createStore()
        linkEngineSession(store)

        store.dispatch(EngineAction.LoadUrlAction(tabId, url))

        assertEquals(emptyList<EngineAction.LoadUrlAction>(), loadUrlActions())
        assertEquals(
            emptyList<EngineAction.CreateEngineSessionAction>(),
            actions.filterIsInstance<EngineAction.CreateEngineSessionAction>(),
        )

        commitAboutHome(store)

        assertEquals(listOf(EngineAction.LoadUrlAction(tabId, url)), loadUrlActions())
    }

    @Test
    fun `GIVEN a deferred load WHEN the tab is removed THEN drop the deferred load`() {
        val store = createStore()

        store.dispatch(EngineAction.LoadUrlAction(tabId, url))
        store.dispatch(TabListAction.RemoveTabAction(tabId))
        store.dispatch(TabListAction.AddTabAction(createTab(url = ABOUT_HOME_URL, id = tabId)))
        commitAboutHome(store)

        assertEquals(emptyList<EngineAction.LoadUrlAction>(), loadUrlActions())
    }

    @Test
    fun `GIVEN a homepage tab with an engine session that is not loading about_home WHEN a url is loaded THEN let the load pass through`() {
        val store =
            createStore(
                tab = createTab(url = ABOUT_HOME_URL, id = tabId, engineSession = mockk<EngineSession>(relaxed = true))
            )

        store.dispatch(EngineAction.LoadUrlAction(tabId, url))

        assertEquals(listOf(EngineAction.LoadUrlAction(tabId, url)), loadUrlActions())
    }

    @Test
    fun `GIVEN a homepage tab whose engine session was restored from a saved state WHEN a url is loaded THEN let the load pass through`() {
        val store = createStore()
        linkEngineSession(store, skipLoading = true)

        store.dispatch(EngineAction.LoadUrlAction(tabId, url))

        assertEquals(listOf(EngineAction.LoadUrlAction(tabId, url)), loadUrlActions())
    }

    @Test
    fun `GIVEN a crashed homepage tab WHEN a url is loaded THEN let the load pass through`() {
        val store = createStore(tab = createTab(url = ABOUT_HOME_URL, id = tabId, crashed = true))

        store.dispatch(EngineAction.LoadUrlAction(tabId, url))

        assertEquals(listOf(EngineAction.LoadUrlAction(tabId, url)), actions)
    }

    @Test
    fun `GIVEN a homepage tab with a saved engine session state WHEN a url is loaded THEN let the load pass through`() {
        val store =
            createStore(
                tab = createTab(url = ABOUT_HOME_URL, id = tabId, engineSessionState = mockk<EngineSessionState>())
            )

        store.dispatch(EngineAction.LoadUrlAction(tabId, url))

        assertEquals(listOf(EngineAction.LoadUrlAction(tabId, url)), actions)
    }

    @Test
    fun `GIVEN a tab that is not the homepage WHEN a url is loaded THEN let the load pass through`() {
        val store = createStore(tab = createTab(url = "https://www.firefox.com", id = tabId))

        store.dispatch(EngineAction.LoadUrlAction(tabId, url))

        assertEquals(listOf(EngineAction.LoadUrlAction(tabId, url)), actions)
    }

    @Test
    fun `GIVEN a homepage tab without engine session WHEN about_home is loaded THEN let the load pass through`() {
        val store = createStore()

        store.dispatch(EngineAction.LoadUrlAction(tabId, ABOUT_HOME_URL))

        assertEquals(listOf(EngineAction.LoadUrlAction(tabId, ABOUT_HOME_URL)), actions)
    }

    private fun createStore(tab: TabSessionState = createTab(url = ABOUT_HOME_URL, id = tabId)) =
        BrowserStore(
            initialState = BrowserState(tabs = listOf(tab)),
            middleware = listOf(HomepageTabInitialLoadMiddleware(), captureMiddleware),
        )

    private fun linkEngineSession(store: BrowserStore, skipLoading: Boolean = false) {
        store.dispatch(
            EngineAction.LinkEngineSessionAction(tabId, mockk<EngineSession>(relaxed = true), skipLoading = skipLoading)
        )
    }

    private fun aboutHomeHistoryUpdate() =
        ContentAction.UpdateHistoryStateAction(
            sessionId = tabId,
            historyList = listOf(HistoryItem(title = "", uri = ABOUT_HOME_URL)),
            currentIndex = 0,
        )

    private fun commitAboutHome(store: BrowserStore) {
        store.dispatch(ContentAction.UpdateUrlAction(tabId, ABOUT_HOME_URL))
        store.dispatch(aboutHomeHistoryUpdate())
    }

    private fun loadUrlActions() = actions.filterIsInstance<EngineAction.LoadUrlAction>()

    private fun BrowserAction.requiresEngineMiddleware() =
        this is EngineAction.LoadUrlAction ||
            this is EngineAction.LoadDataAction ||
            this is EngineAction.ReloadAction ||
            this is EngineAction.GoBackAction ||
            this is EngineAction.GoForwardAction ||
            this is EngineAction.GoToHistoryIndexAction ||
            this is EngineAction.ToggleDesktopModeAction ||
            this is EngineAction.SuspendEngineSessionAction
}
