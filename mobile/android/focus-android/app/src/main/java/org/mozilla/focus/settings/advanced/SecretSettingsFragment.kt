/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

package org.mozilla.focus.settings.advanced

import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.platform.LocalContext
import kotlin.system.exitProcess
import org.mozilla.focus.R
import org.mozilla.focus.ext.components
import org.mozilla.focus.settings.BaseComposeFragment
import org.mozilla.focus.settings.RefreshOnResume
import org.mozilla.focus.utils.Settings

/** Settings fragment for secret/debug options. */
class SecretSettingsFragment : BaseComposeFragment() {
    override val titleRes: Int = R.string.preference_secret_settings

    @Composable override fun Content() = SecretSettingsPage()
}

/** Settings page for secret/debug options. */
@Composable
fun SecretSettingsPage() {
    val components = LocalContext.current.components
    val stateHolder = remember {
        SecretSettingsStateHolder(
            settings = components.settings,
            setRemoteSettingsSync = { enabled ->
                if (enabled) {
                    components.remoteSettingsSyncScheduler.registerForSync()
                } else {
                    components.remoteSettingsSyncScheduler.unregisterForSync()
                }
            },
        )
    }
    RefreshOnResume(stateHolder::refresh)

    SecretSettingsScreen(
        state = stateHolder.state,
        onNimbusPreviewChange = stateHolder::onNimbusPreviewChange,
        onRemoteServerProdChange = stateHolder::onRemoteServerProdChange,
        onRemoteSearchConfigurationChange = stateHolder::onRemoteSearchConfigurationChange,
        onSearchConfigV3Change = stateHolder::onSearchConfigV3Change,
    )
}

/**
 * Holds the state of the secret settings page and saves its changes.
 *
 * @param settings The [Settings] that store the options.
 * @param setRemoteSettingsSync Registers for, or unregisters from, the remote settings sync.
 * @param quitApp Quits the app, which is needed for the Nimbus preview change to take effect.
 */
class SecretSettingsStateHolder(
    private val settings: Settings,
    private val setRemoteSettingsSync: (enabled: Boolean) -> Unit,
    private val quitApp: () -> Unit = { exitProcess(0) },
) {
    /** The current state of the page. */
    var state by mutableStateOf(readState())
        private set

    /** Reads the state again from the stored options. */
    fun refresh() {
        state = readState()
    }

    /** Saves whether the Nimbus preview collection is used, then quits the app for it to take effect. */
    fun onNimbusPreviewChange(enabled: Boolean) {
        settings.shouldUseNimbusPreview = enabled
        state = state.copy(useNimbusPreview = enabled)
        quitApp()
    }

    /** Saves whether the production remote settings server is used. */
    fun onRemoteServerProdChange(enabled: Boolean) {
        settings.useProductionRemoteSettingsServer = enabled
        state = state.copy(useProductionRemoteSettingsServer = enabled)
    }

    /** Saves whether the remote search configuration is used, and registers for its sync accordingly. */
    fun onRemoteSearchConfigurationChange(enabled: Boolean) {
        setRemoteSettingsSync(enabled)
        settings.useRemoteSearchConfiguration = enabled
        state = state.copy(useRemoteSearchConfiguration = enabled)
    }

    /** Saves whether the search configuration v3 is used. */
    fun onSearchConfigV3Change(enabled: Boolean) {
        settings.useSearchConfigV3 = enabled
        state = state.copy(useSearchConfigV3 = enabled)
    }

    private fun readState() =
        SecretSettingsUiState(
            useNimbusPreview = settings.shouldUseNimbusPreview,
            useProductionRemoteSettingsServer = settings.useProductionRemoteSettingsServer,
            useRemoteSearchConfiguration = settings.useRemoteSearchConfiguration,
            useSearchConfigV3 = settings.useSearchConfigV3,
        )
}
