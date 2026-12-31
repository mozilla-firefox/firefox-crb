/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

package org.mozilla.focus.autocomplete

import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.platform.LocalContext
import mozilla.components.browser.domains.CustomDomains
import org.mozilla.focus.R
import org.mozilla.focus.ext.components
import org.mozilla.focus.settings.BaseComposeFragment
import org.mozilla.focus.settings.RefreshOnResume
import org.mozilla.focus.state.AppAction
import org.mozilla.focus.state.Screen

/** Settings fragment listing the custom autocomplete URLs entered by the user. */
class AutocompleteListFragment : BaseComposeFragment() {
    override val titleRes: Int = R.string.preference_autocomplete_subitem_manage_sites

    @Composable override fun Content() = AutocompleteListPage()
}

/** Settings page listing the custom autocomplete URLs entered by the user. */
@Composable
fun AutocompleteListPage() {
    val context = LocalContext.current
    val controller = remember {
        AutocompleteListController(
            loadDomains = { CustomDomains.load(context) },
            saveDomains = { domains -> CustomDomains.save(context, domains) },
            removeDomain = { domain -> CustomDomains.remove(context, listOf(domain)) },
        )
    }
    RefreshOnResume(controller::load)

    val domains = controller.domains
    val state = remember(domains) { AutocompleteListUiState(domains = domains.toCustomDomainItems()) }
    AutocompleteListScreen(
        state = state,
        onRemoveClick = { item -> controller.remove(item.domain) },
        onMove = controller::move,
        onMoveUp = { item -> controller.moveUp(item.domain) },
        onMoveDown = { item -> controller.moveDown(item.domain) },
        onAddClick = {
            context.components.appStore.dispatch(
                AppAction.OpenSettings(page = Screen.Settings.Page.SearchAutocompleteAdd)
            )
        },
    )
}
