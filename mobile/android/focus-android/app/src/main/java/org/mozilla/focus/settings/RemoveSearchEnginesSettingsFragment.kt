/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

package org.mozilla.focus.settings

import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.platform.LocalContext
import mozilla.components.browser.state.state.SearchState
import mozilla.components.browser.state.state.searchEngines
import mozilla.components.browser.state.state.selectedOrDefaultSearchEngine
import mozilla.components.lib.state.ext.observeAsComposableState
import org.mozilla.focus.Components
import org.mozilla.focus.GleanMetrics.SearchEngines
import org.mozilla.focus.R
import org.mozilla.focus.ext.components
import org.mozilla.focus.state.AppAction

/** Settings fragment for removing search engines. */
class RemoveSearchEnginesSettingsFragment : BaseComposeFragment() {
    override val titleRes: Int = R.string.preference_search_remove_title

    @Composable override fun Content() = RemoveSearchEnginesPage()
}

/** Settings page for checking search engines and removing them. */
@Composable
fun RemoveSearchEnginesPage() {
    val components = LocalContext.current.components
    var checkedEngineIds by rememberSaveable { mutableStateOf(emptySet<String>()) }
    val searchState by components.store.observeAsComposableState { it.search }
    val removableEngineIds = removableEngineIds(checkedEngineIds, searchState)
    val engines = remember(searchState.searchEngines) { searchState.searchEngines.toSearchEngineItems() }

    PageTopBarActions {
        DeleteSearchEnginesAction(
            enabled = removableEngineIds.isNotEmpty(),
            onClick = { removeSearchEngines(components, checkedEngineIds) },
        )
    }

    RemoveSearchEnginesScreen(
        state =
            RemoveSearchEnginesUiState(
                engines = engines,
                defaultEngineId = searchState.selectedOrDefaultSearchEngine?.id,
                checkedEngineIds = removableEngineIds,
            ),
        onEngineCheckedChange = { engineId, checked ->
            checkedEngineIds = if (checked) checkedEngineIds + engineId else checkedEngineIds - engineId
        },
    )
}

/**
 * Returns the ids among [checkedEngineIds] that can be removed from [search]. Ids restored from the saved state can
 * belong to engines that no longer exist or that became the default engine.
 */
private fun removableEngineIds(checkedEngineIds: Set<String>, search: SearchState): Set<String> {
    val defaultEngineId = search.selectedOrDefaultSearchEngine?.id
    val engineIds = search.searchEngines.mapTo(HashSet()) { it.id }
    return checkedEngineIds.filterTo(HashSet()) { id -> id != defaultEngineId && id in engineIds }
}

private fun removeSearchEngines(components: Components, checkedEngineIds: Set<String>) {
    val searchState = components.store.state.search
    val enginesToRemove = removableEngineIds(checkedEngineIds, searchState)
    val removedEngines = searchState.searchEngines.filter { searchEngine -> searchEngine.id in enginesToRemove }

    removedEngines.forEach { searchEngine -> components.searchUseCases.removeSearchEngine(searchEngine) }

    SearchEngines.removeEngines.record(SearchEngines.RemoveEnginesExtra(removedEngines.size))

    components.appStore.dispatch(AppAction.NavigateUp(components.store.state.selectedTabId))
}
