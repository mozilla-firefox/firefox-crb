/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

package org.mozilla.focus.settings

import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.platform.LocalContext
import mozilla.components.browser.state.state.selectedOrDefaultSearchEngine
import mozilla.components.browser.state.store.BrowserStore
import mozilla.telemetry.glean.private.NoExtras
import org.mozilla.focus.GleanMetrics.SearchEngines
import org.mozilla.focus.GleanMetrics.ShowSearchSuggestions
import org.mozilla.focus.R
import org.mozilla.focus.ext.components
import org.mozilla.focus.state.AppAction
import org.mozilla.focus.state.Screen
import org.mozilla.focus.utils.Settings
import org.mozilla.focus.utils.SupportUtils

/** Settings fragment for search-related options. */
class SearchSettingsFragment : BaseComposeFragment() {
    override val titleRes: Int = R.string.preference_category_search

    @Composable override fun Content() = SearchSettingsPage()
}

/** Settings page for search-related options. */
@Composable
fun SearchSettingsPage() {
    val context = LocalContext.current
    val components = context.components
    val stateHolder = remember { SearchSettingsStateHolder(components.settings, components.store) }
    RefreshOnResume(stateHolder::refresh)

    SearchSettingsScreen(
        state = stateHolder.state,
        onSearchEngineClick = {
            components.appStore.dispatch(AppAction.OpenSettings(page = Screen.Settings.Page.SearchList))
            SearchEngines.openSettings.record(NoExtras())
        },
        onSearchSuggestionsChange = stateHolder::onSearchSuggestionsChange,
        onSearchSuggestionsLearnMoreClick = {
            components.openInPrivateTab(
                SupportUtils.getSumoURLForTopic(
                    SupportUtils.getAppVersion(context),
                    SupportUtils.SumoTopic.SEARCH_SUGGESTIONS,
                )
            )
        },
        onAutocompleteClick = {
            components.appStore.dispatch(AppAction.OpenSettings(page = Screen.Settings.Page.SearchAutocomplete))
        },
    )
}

/**
 * Holds the state of the search settings page and saves its changes.
 *
 * @param settings The [Settings] that store the options.
 * @param browserStore The [BrowserStore] holding the selected search engine.
 */
class SearchSettingsStateHolder(
    private val settings: Settings,
    private val browserStore: BrowserStore,
) {
    /** The current state of the page. */
    var state by mutableStateOf(readState())
        private set

    /** Reads the state again, as the search engine and the autocomplete options change on other pages. */
    fun refresh() {
        state = readState()
    }

    /** Saves whether search suggestions are shown. */
    fun onSearchSuggestionsChange(enabled: Boolean) {
        settings.setShowSearchSuggestions(enabled)
        state = state.copy(searchSuggestionsEnabled = enabled)
        ShowSearchSuggestions.changedFromSettings.record(ShowSearchSuggestions.ChangedFromSettingsExtra(enabled))
    }

    private fun readState() =
        SearchSettingsUiState(
            searchEngineName = browserStore.state.search.selectedOrDefaultSearchEngine?.name.orEmpty(),
            searchSuggestionsEnabled = settings.shouldShowSearchSuggestions(),
            autocompleteEnabled =
                settings.shouldAutocompleteFromShippedDomainList() || settings.shouldAutocompleteFromCustomDomainList(),
        )
}
