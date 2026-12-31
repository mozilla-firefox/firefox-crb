/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

package org.mozilla.focus.autocomplete

import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.platform.LocalContext
import org.mozilla.focus.GleanMetrics.Autocomplete
import org.mozilla.focus.R
import org.mozilla.focus.ext.components
import org.mozilla.focus.settings.BaseComposeFragment
import org.mozilla.focus.settings.RefreshOnResume
import org.mozilla.focus.settings.openInPrivateTab
import org.mozilla.focus.state.AppAction
import org.mozilla.focus.state.Screen
import org.mozilla.focus.utils.Settings
import org.mozilla.focus.utils.SupportUtils

/** Settings UI for configuring autocomplete. */
class AutocompleteSettingsFragment : BaseComposeFragment() {
    override val titleRes: Int = R.string.preference_subitem_autocomplete

    @Composable override fun Content() = AutocompleteSettingsPage()
}

/** Settings page for configuring autocomplete. */
@Composable
fun AutocompleteSettingsPage() {
    val context = LocalContext.current
    val components = context.components
    val stateHolder = remember { AutocompleteSettingsStateHolder(components.settings) }
    RefreshOnResume(stateHolder::refresh)

    AutocompleteSettingsScreen(
        state = stateHolder.state,
        onTopSitesChange = stateHolder::onTopSitesChange,
        onCustomSitesChange = stateHolder::onCustomSitesChange,
        onManageSitesClick = {
            components.appStore.dispatch(AppAction.OpenSettings(page = Screen.Settings.Page.SearchAutocompleteList))
        },
        onLearnMoreClick = {
            components.openInPrivateTab(
                SupportUtils.getSumoURLForTopic(
                    SupportUtils.getAppVersion(context),
                    SupportUtils.SumoTopic.AUTOCOMPLETE,
                )
            )
        },
    )
}

/**
 * Holds the state of the autocomplete settings page and saves its changes.
 *
 * @param settings The [Settings] that store the options.
 */
class AutocompleteSettingsStateHolder(private val settings: Settings) {
    /** The current state of the page. */
    var state by mutableStateOf(readState())
        private set

    /** Reads the state again from the stored options. */
    fun refresh() {
        state = readState()
    }

    /** Saves whether the URLs of the top sites are autocompleted. */
    fun onTopSitesChange(enabled: Boolean) {
        settings.setAutocompleteFromShippedDomainList(enabled)
        state = state.copy(topSitesEnabled = enabled)
        Autocomplete.topSitesSettingChanged.record(Autocomplete.TopSitesSettingChangedExtra(enabled))
    }

    /** Saves whether the custom URLs are autocompleted. */
    fun onCustomSitesChange(enabled: Boolean) {
        settings.setAutocompleteFromCustomDomainList(enabled)
        state = state.copy(customSitesEnabled = enabled)
        Autocomplete.favoriteSitesSettingChanged.record(Autocomplete.FavoriteSitesSettingChangedExtra(enabled))
    }

    private fun readState() =
        AutocompleteSettingsUiState(
            topSitesEnabled = settings.shouldAutocompleteFromShippedDomainList(),
            customSitesEnabled = settings.shouldAutocompleteFromCustomDomainList(),
        )
}
