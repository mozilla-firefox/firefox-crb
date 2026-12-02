/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

package org.mozilla.fenix.components

import mozilla.components.browser.state.action.ActionWithTab
import mozilla.components.browser.state.action.BrowserAction
import mozilla.components.browser.state.action.ContentAction
import mozilla.components.browser.state.action.CrashAction
import mozilla.components.browser.state.action.EngineAction
import mozilla.components.browser.state.action.TabListAction
import mozilla.components.browser.state.selector.findTab
import mozilla.components.browser.state.state.BrowserState
import mozilla.components.concept.engine.utils.ABOUT_HOME_URL
import mozilla.components.lib.state.Middleware
import mozilla.components.lib.state.Store

/**
 * [Middleware] that keeps "about:home" in the session history of a homepage tab that has no engine session yet.
 *
 * Creating the engine session loads "about:home", and a load issued right after it would cancel "about:home" before it
 * commits, so that going back from the first page would not return to the homepage. The first
 * [EngineAction.LoadUrlAction] for such a tab is therefore held back until "about:home" is in the session history or
 * stops loading. If the engine session is torn down before then, the load is dropped.
 */
class HomepageTabInitialLoadMiddleware : Middleware<BrowserState, BrowserAction> {
    private val pendingLoads = mutableMapOf<String, EngineAction.LoadUrlAction>()

    /** Tabs whose engine session is loading "about:home", mapped to whether it has reported that loading started. */
    private val aboutHomeInFlight = mutableMapOf<String, Boolean>()

    override fun invoke(
        store: Store<BrowserState, BrowserAction>,
        next: (BrowserAction) -> Unit,
        action: BrowserAction,
    ) {
        when (action) {
            is EngineAction.LoadUrlAction -> handleLoadUrl(store, next, action)
            is EngineAction.LinkEngineSessionAction -> {
                next(action)
                if (!action.skipLoading && isHomepageTabWithoutAboutHomeInHistory(store.state, action.tabId)) {
                    aboutHomeInFlight[action.tabId] = false
                } else {
                    aboutHomeInFlight.remove(action.tabId)
                }
            }
            is ContentAction.UpdateUrlAction -> {
                next(action)
                if (action.url != ABOUT_HOME_URL) {
                    forget(action.sessionId)
                }
            }
            is ContentAction.UpdateHistoryStateAction -> {
                next(action)
                if (isAboutHomeInHistory(store.state, action.sessionId)) {
                    finishAboutHome(store, action.sessionId)
                }
            }
            is ContentAction.UpdateLoadingStateAction -> {
                next(action)
                val loadingStarted = aboutHomeInFlight[action.sessionId] ?: return
                if (action.loading) {
                    aboutHomeInFlight[action.sessionId] = true
                } else if (loadingStarted) {
                    finishAboutHome(store, action.sessionId)
                }
            }
            is EngineAction.OptimizedLoadUrlTriggeredAction,
            is EngineAction.ToggleDesktopModeAction,
            is EngineAction.LoadDataAction,
            is EngineAction.ReloadAction,
            is EngineAction.GoBackAction,
            is EngineAction.GoForwardAction,
            is EngineAction.GoToHistoryIndexAction,
            is EngineAction.UnlinkEngineSessionAction,
            is EngineAction.SuspendEngineSessionAction,
            is EngineAction.KillEngineSessionAction -> {
                forget((action as ActionWithTab).tabId)
                next(action)
            }
            is CrashAction.SessionCrashedAction -> {
                forget(action.tabId)
                next(action)
            }
            is TabListAction -> {
                next(action)
                if (pendingLoads.isNotEmpty() || aboutHomeInFlight.isNotEmpty()) {
                    pendingLoads.keys.retainAll { store.state.findTab(it) != null }
                    aboutHomeInFlight.keys.retainAll { store.state.findTab(it) != null }
                }
            }
            else -> next(action)
        }
    }

    private fun handleLoadUrl(
        store: Store<BrowserState, BrowserAction>,
        next: (BrowserAction) -> Unit,
        action: EngineAction.LoadUrlAction,
    ) {
        if (action.url == ABOUT_HOME_URL) {
            if (pendingLoads.remove(action.tabId) == null) {
                next(action)
            }
            return
        }

        if (!isHomepageTabAwaitingAboutHome(store.state, action.tabId)) {
            pendingLoads.remove(action.tabId)
            next(action)
            return
        }

        pendingLoads[action.tabId] = action
        val engineState = store.state.findTab(action.tabId)?.engineState ?: return
        if (engineState.engineSession == null && !engineState.initializing) {
            store.dispatch(EngineAction.CreateEngineSessionAction(action.tabId, includeParent = action.includeParent))
        }
    }

    /**
     * Whether a load in the homepage tab [tabId] would cancel "about:home" before it is added to the session history:
     * either the tab has no engine session yet, so creating one is about to load "about:home", or its engine session is
     * still loading "about:home".
     */
    private fun isHomepageTabAwaitingAboutHome(state: BrowserState, tabId: String): Boolean {
        val tab = state.findTab(tabId) ?: return false
        if (tab.content.url != ABOUT_HOME_URL || tab.engineState.crashed) {
            return false
        }
        return if (tab.engineState.engineSession == null) {
            tab.engineState.engineSessionState == null
        } else {
            tabId in aboutHomeInFlight
        }
    }

    private fun isHomepageTabWithoutAboutHomeInHistory(state: BrowserState, tabId: String): Boolean =
        state.findTab(tabId)?.content?.url == ABOUT_HOME_URL && !isAboutHomeInHistory(state, tabId)

    private fun isAboutHomeInHistory(state: BrowserState, tabId: String): Boolean {
        val history = state.findTab(tabId)?.content?.history ?: return false
        return history.items.getOrNull(history.currentIndex)?.uri == ABOUT_HOME_URL
    }

    private fun forget(tabId: String) {
        pendingLoads.remove(tabId)
        aboutHomeInFlight.remove(tabId)
    }

    private fun finishAboutHome(store: Store<BrowserState, BrowserAction>, tabId: String) {
        aboutHomeInFlight.remove(tabId)
        pendingLoads.remove(tabId)?.let { store.dispatch(it) }
    }
}
