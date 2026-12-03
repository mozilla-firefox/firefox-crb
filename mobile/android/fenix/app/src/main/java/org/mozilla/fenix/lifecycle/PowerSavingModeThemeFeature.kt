/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

package org.mozilla.fenix.lifecycle

import androidx.appcompat.app.AppCompatDelegate
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.cancel
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.map
import mozilla.components.lib.state.ext.flowScoped
import mozilla.components.support.base.feature.LifecycleAwareFeature
import org.mozilla.fenix.components.AppStore
import org.mozilla.fenix.components.appstate.AppState
import org.mozilla.fenix.theme.AppThemeResolver
import org.mozilla.fenix.utils.Settings

/**
 * [LifecycleAwareFeature] that forces a dark theme on the app and web content while [AppState.isPowerSavingModeActive]
 * is true, and restores the selected theme once it turns false.
 *
 * Changing the night mode recreates the started activities, and the recreated
 * [org.mozilla.fenix.browser.BaseBrowserFragment] then applies the matching web content color scheme. The night mode is
 * only set when it doesn't match the Power Saving Mode state, which it already does when the app starts.
 *
 * @param appStore [AppStore] to observe [AppState.isPowerSavingModeActive] on.
 * @param settings Holds the selected theme.
 * @param getNightMode Returns the current [AppCompatDelegate] night mode.
 * @param setNightMode Sets the [AppCompatDelegate] night mode.
 * @param mainDispatcher The [CoroutineDispatcher] on which the state observation and updates will occur.
 */
class PowerSavingModeThemeFeature(
    private val appStore: AppStore,
    private val settings: Settings,
    private val getNightMode: () -> Int = AppCompatDelegate::getDefaultNightMode,
    private val setNightMode: (Int) -> Unit = AppCompatDelegate::setDefaultNightMode,
    private val mainDispatcher: CoroutineDispatcher = Dispatchers.Main,
) : LifecycleAwareFeature {

    private var scope: CoroutineScope? = null

    override fun start() {
        scope =
            appStore.flowScoped(dispatcher = mainDispatcher) { flow ->
                flow.map { it.isPowerSavingModeActive }.distinctUntilChanged().collect(::applyTheme)
            }
    }

    override fun stop() {
        scope?.cancel()
        scope = null
    }

    private fun applyTheme(isPowerSavingModeActive: Boolean) {
        val nightMode = AppThemeResolver.nightMode(settings, isPowerSavingModeActive)
        if (getNightMode() != nightMode) {
            setNightMode(nightMode)
        }
    }
}
