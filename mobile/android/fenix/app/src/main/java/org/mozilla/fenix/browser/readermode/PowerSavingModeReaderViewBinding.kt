/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

package org.mozilla.fenix.browser.readermode

import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.mapNotNull
import mozilla.components.browser.state.selector.findTab
import mozilla.components.browser.state.selector.selectedTab
import mozilla.components.browser.state.state.BrowserState
import mozilla.components.browser.state.state.SessionState
import mozilla.components.browser.state.state.TabSessionState
import mozilla.components.browser.state.store.BrowserStore
import mozilla.components.feature.readerview.ReaderViewFeature.ColorScheme
import mozilla.components.lib.state.ext.flow
import mozilla.components.lib.state.helpers.AbstractBinding
import mozilla.components.support.ktx.kotlinx.coroutines.flow.ifAnyChanged
import mozilla.telemetry.glean.private.NoExtras
import org.mozilla.fenix.GleanMetrics.PowerSavingMode
import org.mozilla.fenix.components.AppStore
import org.mozilla.fenix.components.appstate.AppAction.PowerSavingModeAction
import org.mozilla.fenix.components.appstate.AppState

/**
 * A [BrowserStore] binding that, while Power Saving Mode is active, forces the selected tab into a dark reader view
 * whenever the page it loads can be displayed in one.
 *
 * Reader view is forced at most once per document per tab, so backing out of it is respected until that tab navigates
 * somewhere else. URLs are compared without their fragment, since a fragment-only change is a same-document navigation.
 *
 * Once Power Saving Mode is turned off, a forced reader view is left in place until the user reloads it, at which point
 * the original page is shown again.
 *
 * This binding should only be used in [org.mozilla.fenix.browser.BrowserFragment], since custom tabs have no reader
 * view.
 *
 * @param browserStore The [BrowserStore] to observe for tab state changes.
 * @param appStore The [AppStore] to observe [AppState.isPowerSavingModeActive] on, and to track the tabs whose reader
 *   view was forced in [AppState.powerSavingModeReaderViewTabIds]. The forced pages are tracked in
 *   [AppState.powerSavingModeForcedReaderViewUrls] rather than in this binding, so they are kept when the binding is
 *   recreated along with its fragment, e.g. when Power Saving Mode changes the theme.
 * @param readerModeController Used to toggle reader view and its color scheme.
 * @param mainDispatcher The [CoroutineDispatcher] on which the state observation and updates will occur.
 */
class PowerSavingModeReaderViewBinding(
    private val browserStore: BrowserStore,
    private val appStore: AppStore,
    private val readerModeController: ReaderModeController,
    mainDispatcher: CoroutineDispatcher = Dispatchers.Main,
) : AbstractBinding<BrowserState>(browserStore, mainDispatcher) {

    private var lastSelectedTabLoading: Pair<String, Boolean>? = null

    override suspend fun onState(flow: Flow<BrowserState>) {
        val isPowerSavingModeActiveFlow = appStore.flow().map { it.isPowerSavingModeActive }.distinctUntilChanged()

        flow
            .mapNotNull { it.selectedTab }
            .ifAnyChanged {
                arrayOf(it.id, it.content.url, it.content.loading, it.readerState.readerable, it.readerState.active)
            }
            .combine(isPowerSavingModeActiveFlow) { tab, isPowerSavingModeActive ->
                tab to isPowerSavingModeActive
            }
            .collect { (tab, isPowerSavingModeActive) ->
                val reloadStarted = lastSelectedTabLoading == (tab.id to false) && tab.content.loading
                lastSelectedTabLoading = tab.id to tab.content.loading

                readerModeController.setColorSchemeOverride(if (isPowerSavingModeActive) ColorScheme.DARK else null)
                releaseTabsNoLongerInForcedReaderView()

                if (!isPowerSavingModeActive) {
                    if (reloadStarted) maybeLeaveForcedReaderView(tab)
                    return@collect
                }

                forgetClosedTabs()
                maybeForceReaderView(tab)
            }
    }

    private fun releaseTabsNoLongerInForcedReaderView() {
        val released =
            appStore.state.powerSavingModeReaderViewTabIds.filterTo(mutableSetOf()) { tabId ->
                browserStore.state.findTab(tabId)?.readerState?.active != true
            }
        if (released.isNotEmpty()) {
            appStore.dispatch(PowerSavingModeAction.ForcedReaderViewLeft(released))
        }
    }

    private fun forgetClosedTabs() {
        val closed =
            appStore.state.powerSavingModeForcedReaderViewUrls.keys.filterTo(mutableSetOf()) { tabId ->
                browserStore.state.findTab(tabId) == null
            }
        if (closed.isNotEmpty()) {
            appStore.dispatch(PowerSavingModeAction.ReaderViewForcedUrlsRemoved(closed))
        }
    }

    private fun maybeLeaveForcedReaderView(tab: TabSessionState) {
        if (tab.id !in appStore.state.powerSavingModeReaderViewTabIds) return

        appStore.dispatch(PowerSavingModeAction.ForcedReaderViewLeft(setOf(tab.id)))
        readerModeController.hideReaderView()
    }

    private fun maybeForceReaderView(tab: TabSessionState) {
        if (!shouldForceReaderView(tab, appStore.state)) return

        // Latched before showing, because showReaderView() dispatches synchronously and re-enters this flow before
        // readerState.active flips, which would otherwise recurse.
        appStore.dispatch(PowerSavingModeAction.ReaderViewForcedUrlRecorded(tab.id, tab.documentUrl))
        readerModeController.showReaderView()
        appStore.dispatch(PowerSavingModeAction.ReaderViewForced(tab.id))
        PowerSavingMode.readerViewForced.record(NoExtras())
    }

    companion object {
        /**
         * Returns whether [session] can be reloaded to display it with a new web content color scheme. A reader view
         * doesn't use that color scheme, and reloading it would leave a forced reader view. A page about to be forced
         * into a reader view would be reloaded over it.
         *
         * @param session The session to reload.
         * @param appState The [AppState] holding the Power Saving Mode state.
         */
        fun canReloadForColorScheme(session: SessionState, appState: AppState): Boolean {
            val tab = session as? TabSessionState ?: return true
            if (tab.readerState.active) return false
            return !(appState.isPowerSavingModeActive && shouldForceReaderView(tab, appState))
        }

        private fun shouldForceReaderView(tab: TabSessionState, appState: AppState): Boolean {
            if (!tab.readerState.readerable || tab.readerState.active) return false
            // The user backed out of the reader view we forced for this page. Leave it alone until the tab navigates.
            return appState.powerSavingModeForcedReaderViewUrls[tab.id] != tab.documentUrl
        }

        private val TabSessionState.documentUrl: String
            get() = content.url.substringBefore('#')
    }
}
