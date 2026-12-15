/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

package org.mozilla.fenix.translations.text

import android.content.ComponentName
import android.content.Context
import android.content.pm.PackageManager
import androidx.lifecycle.DefaultLifecycleObserver
import androidx.lifecycle.LifecycleOwner
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.filterNotNull
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.onEach
import kotlinx.coroutines.launch
import mozilla.components.browser.state.store.BrowserStore
import org.mozilla.fenix.translations.TranslationsEnabledSettings

/**
 * Enables [TranslateTextActivity], and with it the entry Android shows for it in other apps, only while translations
 * are enabled and supported on the device.
 */
class TranslateTextActivityToggle(
    private val context: Context,
    private val browserStore: BrowserStore,
    private val translationsEnabledSettings: TranslationsEnabledSettings,
    private val scope: CoroutineScope,
    private val isFeatureEnabled: Boolean,
    private val recordExposure: () -> Unit = {},
) : DefaultLifecycleObserver {

    override fun onCreate(owner: LifecycleOwner) {
        super.onCreate(owner)

        scope.launch {
            combine(
                    browserStore.stateFlow.map { it.translationEngine.isEngineSupported }.filterNotNull(),
                    translationsEnabledSettings.isEnabled,
                ) { isEngineSupported, isEnabled ->
                    isEngineSupported && isEnabled
                }
                .distinctUntilChanged()
                .onEach { isOffered -> if (isOffered) recordExposure() }
                .collect { isOffered -> setActivityEnabled(isFeatureEnabled && isOffered) }
        }
    }

    private fun setActivityEnabled(isEnabled: Boolean) {
        setTranslateTextActivityEnabled(context, isEnabled)
    }
}

/** Enables or disables [TranslateTextActivity], and with it the entry Android shows for it in other apps. */
internal fun setTranslateTextActivityEnabled(context: Context, isEnabled: Boolean) {
    context.packageManager.setComponentEnabledSetting(
        ComponentName(context, TranslateTextActivity::class.java),
        if (isEnabled) {
            PackageManager.COMPONENT_ENABLED_STATE_ENABLED
        } else {
            PackageManager.COMPONENT_ENABLED_STATE_DISABLED
        },
        PackageManager.DONT_KILL_APP,
    )
}
