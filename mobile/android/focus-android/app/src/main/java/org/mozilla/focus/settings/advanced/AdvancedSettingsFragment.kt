/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

package org.mozilla.focus.settings.advanced

import android.content.Context
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.platform.LocalContext
import androidx.core.content.edit
import androidx.preference.PreferenceManager
import mozilla.components.concept.engine.Settings as EngineSettings
import org.mozilla.focus.GleanMetrics.AdvancedSettings
import org.mozilla.focus.R
import org.mozilla.focus.ext.application
import org.mozilla.focus.ext.components
import org.mozilla.focus.settings.BaseComposeFragment
import org.mozilla.focus.settings.RefreshOnResume
import org.mozilla.focus.state.AppAction
import org.mozilla.focus.state.AppStore
import org.mozilla.focus.state.Screen
import org.mozilla.focus.utils.AppConstants.isDevBuild
import org.mozilla.focus.utils.Settings

/** Fragment responsible for displaying and managing advanced settings. */
class AdvancedSettingsFragment : BaseComposeFragment() {
    override val titleRes: Int = R.string.preference_category_advanced

    @Composable override fun Content() = AdvancedSettingsPage()
}

/** Settings page for the advanced options. */
@Composable
fun AdvancedSettingsPage() {
    val context = LocalContext.current
    val components = context.components
    val stateHolder = remember {
        AdvancedSettingsStateHolder(
            context = context,
            settings = components.settings,
            appStore = components.appStore,
            engineSettings = components.engine.settings,
            updateLeakCanaryState = { enabled -> context.application.updateLeakCanaryState(enabled) },
        )
    }
    RefreshOnResume(stateHolder::refresh)

    AdvancedSettingsScreen(
        state = stateHolder.state,
        onRemoteDebuggingChange = stateHolder::onRemoteDebuggingChange,
        onOpenLinksInAppsChange = stateHolder::onOpenLinksInAppsChange,
        onLeakCanaryChange = stateHolder::onLeakCanaryChange,
        onSecretSettingsClick = {
            components.appStore.dispatch(AppAction.OpenSettings(page = Screen.Settings.Page.SecretSettings))
        },
    )
}

/**
 * Holds the state of the advanced settings page and saves its changes.
 *
 * @param context The [Context] used to read the preferences and their keys.
 * @param settings The [Settings] that store the options.
 * @param appStore The [AppStore] telling whether the secret settings are unlocked.
 * @param engineSettings The engine settings that are kept in sync with remote debugging.
 * @param updateLeakCanaryState Turns LeakCanary on or off.
 */
class AdvancedSettingsStateHolder(
    private val context: Context,
    private val settings: Settings,
    private val appStore: AppStore,
    private val engineSettings: EngineSettings,
    private val updateLeakCanaryState: (enabled: Boolean) -> Unit,
) {
    private val preferences = PreferenceManager.getDefaultSharedPreferences(context)

    /** The current state of the page. */
    var state by mutableStateOf(readState())
        private set

    /** Reads the state again, as the secret settings can be unlocked on another page. */
    fun refresh() {
        state = readState()
    }

    /** Saves whether remote debugging is enabled, and applies it to the engine. */
    fun onRemoteDebuggingChange(enabled: Boolean) {
        preferences.edit { putBoolean(context.getString(R.string.pref_key_remote_debugging), enabled) }
        state = state.copy(remoteDebuggingEnabled = enabled)
        engineSettings.remoteDebuggingEnabled = enabled
        AdvancedSettings.remoteDebugSettingChanged.record(AdvancedSettings.RemoteDebugSettingChangedExtra(enabled))
    }

    /** Saves whether links are opened in other apps. */
    fun onOpenLinksInAppsChange(enabled: Boolean) {
        preferences.edit { putBoolean(context.getString(R.string.pref_key_open_links_in_external_app), enabled) }
        state = state.copy(openLinksInExternalApp = enabled)
        AdvancedSettings.openLinksSettingChanged.record(AdvancedSettings.OpenLinksSettingChangedExtra(enabled))
    }

    /** Saves whether LeakCanary is enabled, and turns it on or off. */
    fun onLeakCanaryChange(enabled: Boolean) {
        preferences.edit { putBoolean(context.getString(R.string.pref_key_leakcanary), enabled) }
        state = state.copy(leakCanaryEnabled = enabled)
        updateLeakCanaryState(enabled)
    }

    private fun readState() =
        AdvancedSettingsUiState(
            remoteDebuggingEnabled = settings.shouldEnableRemoteDebugging(),
            openLinksInExternalApp = settings.openLinksInExternalApp,
            leakCanaryEnabled = preferences.getBoolean(context.getString(R.string.pref_key_leakcanary), true),
            showLeakCanary = isDevBuild,
            showSecretSettings = appStore.state.secretSettingsEnabled,
        )
}
