/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

package org.mozilla.focus.settings

import android.os.Bundle
import android.view.LayoutInflater
import android.view.View
import android.view.ViewGroup
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.produceState
import androidx.core.content.ContextCompat
import androidx.fragment.app.Fragment
import androidx.fragment.compose.content
import kotlinx.coroutines.flow.filter
import kotlinx.coroutines.flow.map
import mozilla.components.lib.state.ext.flow
import org.mozilla.focus.R
import org.mozilla.focus.ext.hideToolbar
import org.mozilla.focus.ext.requireComponents
import org.mozilla.focus.state.AppStore
import org.mozilla.focus.state.Screen

/** Fragment showing every settings screen, switching between their pages as the [Screen] of the app changes. */
class SettingsHostFragment : Fragment() {

    override fun onCreateView(
        inflater: LayoutInflater,
        container: ViewGroup?,
        savedInstanceState: Bundle?,
    ): View {
        val appStore = requireComponents.appStore
        return content {
            SettingsHost(
                appStore = appStore,
                onNavigateUp = { activity?.onBackPressedDispatcher?.onBackPressed() },
            )
        }
            .apply {
                isTransitionGroup = true
                setBackgroundColor(ContextCompat.getColor(requireContext(), R.color.settings_background))
            }
    }

    override fun onViewCreated(view: View, savedInstanceState: Bundle?) {
        super.onViewCreated(view, savedInstanceState)
        hideToolbar()
    }

    companion object {
        const val FRAGMENT_TAG = "settings"
    }
}

/**
 * Shows the page of the current settings screen. While the app moves to a screen outside of settings, the last settings
 * screen stays shown until this host is replaced.
 *
 * @param appStore The [AppStore] giving the current screen.
 * @param onNavigateUp Invoked when the up button is clicked.
 */
@Composable
internal fun SettingsHost(appStore: AppStore, onNavigateUp: () -> Unit) {
    val screen by
        produceState(appStore.state.screen.takeIf { it.isSettingsScreen() }, appStore) {
            appStore.flow().map { it.screen }.filter { it.isSettingsScreen() }.collect { value = it }
        }

    screen?.let { settingsScreen ->
        SettingsPageScaffold(title = settingsScreenTitle(settingsScreen), onNavigateUp = onNavigateUp) {
            // Each screen starts with fresh state, as when it had its own fragment.
            key(settingsScreen) { SettingsScreenContent(settingsScreen) }
        }
    }
}
