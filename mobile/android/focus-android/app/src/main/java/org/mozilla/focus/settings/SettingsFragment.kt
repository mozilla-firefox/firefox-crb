/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

package org.mozilla.focus.settings

import androidx.compose.runtime.Composable
import androidx.compose.ui.platform.LocalContext
import org.mozilla.focus.R
import org.mozilla.focus.ext.components
import org.mozilla.focus.state.AppAction

/** A fragment that displays the main settings screen. */
class SettingsFragment : BaseComposeFragment() {
    override val titleRes: Int = R.string.menu_settings

    @Composable override fun Content() = SettingsPage()
}

/**
 * The main settings page. When a user interacts with a setting that opens a sub-page (e.g., "Search"), it dispatches an
 * [AppAction.OpenSettings] action to handle the navigation.
 */
@Composable
fun SettingsPage() {
    val appStore = LocalContext.current.components.appStore
    SettingsScreen { page -> appStore.dispatch(AppAction.OpenSettings(page)) }
}
