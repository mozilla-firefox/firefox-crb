/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

package org.mozilla.focus.settings

import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.platform.LocalContext
import kotlin.collections.forEach as withEach
import mozilla.components.browser.state.search.SearchEngine
import mozilla.components.browser.state.state.SearchState
import mozilla.components.browser.state.state.availableSearchEngines
import mozilla.components.browser.state.state.searchEngines
import mozilla.components.browser.state.state.selectedOrDefaultSearchEngine
import mozilla.components.lib.state.ext.observeAsComposableState
import mozilla.telemetry.glean.private.NoExtras
import org.mozilla.focus.Components
import org.mozilla.focus.GleanMetrics.SearchEngines
import org.mozilla.focus.R
import org.mozilla.focus.ext.components
import org.mozilla.focus.state.AppAction
import org.mozilla.focus.state.Screen

private const val ENGINE_TYPE_CUSTOM = "custom"
private const val ENGINE_TYPE_BUNDLED = "bundled"

/** Settings fragment for managing installed search engines. */
class InstalledSearchEnginesSettingsFragment : BaseComposeFragment() {
    override val titleRes: Int = R.string.preference_choose_search_engine

    @Composable override fun Content() = InstalledSearchEnginesPage()
}

/** Settings page for choosing among the installed search engines, adding, removing and restoring them. */
@Composable
fun InstalledSearchEnginesPage() {
    val components = LocalContext.current.components
    val searchState by components.store.observeAsComposableState { it.search }
    val uiState =
        remember(searchState) {
            InstalledSearchEnginesUiState(
                engines = searchState.searchEngines.toSearchEngineItems(),
                selectedEngineId = searchState.selectedOrDefaultSearchEngine?.id,
            )
        }

    PageTopBarActions {
        InstalledSearchEnginesMenu(
            canRestoreDefaults = !searchState.hasDefaultSearchEnginesOnly(),
            onRemoveClick = {
                val currentEnginesCount = components.store.state.search.searchEngines.size
                components.appStore.dispatch(AppAction.OpenSettings(Screen.Settings.Page.SearchRemove))
                SearchEngines.openRemoveScreen.record(SearchEngines.OpenRemoveScreenExtra(currentEnginesCount))
            },
            onRestoreDefaultsClick = {
                val currentEnginesCount = components.store.state.search.searchEngines.size
                restoreDefaultSearchEngines(components)
                SearchEngines.restoreDefaultEngines.record(
                    SearchEngines.RestoreDefaultEnginesExtra(currentEnginesCount)
                )
            },
        )
    }

    InstalledSearchEnginesScreen(
        state = uiState,
        onEngineClick = { engineId -> selectSearchEngine(components, engineId) },
        onAddEngineClick = {
            components.appStore.dispatch(AppAction.OpenSettings(page = Screen.Settings.Page.SearchAdd))
            SearchEngines.addEngineTapped.record(NoExtras())
        },
    )
}

private fun selectSearchEngine(components: Components, engineId: String) {
    val searchState = components.store.state.search
    if (engineId == searchState.selectedOrDefaultSearchEngine?.id) {
        return
    }
    val engine = searchState.searchEngines.firstOrNull { it.id == engineId } ?: return

    components.searchUseCases.selectSearchEngine(engine)

    val source =
        if (engine.type == SearchEngine.Type.CUSTOM) {
            ENGINE_TYPE_CUSTOM
        } else {
            ENGINE_TYPE_BUNDLED
        }
    SearchEngines.setDefault.record(SearchEngines.SetDefaultExtra(source))
}

private fun SearchState.hasDefaultSearchEnginesOnly(): Boolean {
    return availableSearchEngines.isEmpty() && additionalSearchEngines.isEmpty() && customSearchEngines.isEmpty()
}

/** Removes the custom search engines and shows the hidden ones again. */
private fun restoreDefaultSearchEngines(components: Components) {
    val useCases = components.searchUseCases
    components.store.state.search.customSearchEngines.withEach { searchEngine ->
        useCases.removeSearchEngine(searchEngine)
    }
    components.store.state.search.hiddenSearchEngines.withEach { searchEngine ->
        useCases.addSearchEngine(searchEngine)
    }
}
