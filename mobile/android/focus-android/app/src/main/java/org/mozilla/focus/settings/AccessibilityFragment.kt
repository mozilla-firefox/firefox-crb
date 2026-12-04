/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

package org.mozilla.focus.settings

import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.lifecycle.LifecycleCoroutineScope
import androidx.lifecycle.lifecycleScope
import kotlinx.coroutines.Dispatchers.Main
import kotlinx.coroutines.launch
import mozilla.components.compose.settings.accessibility.AccessibilitySettingChanged
import mozilla.components.compose.settings.accessibility.AccessibilitySettings
import mozilla.components.concept.engine.Settings as EngineSettings
import mozilla.components.feature.session.SessionUseCases
import org.mozilla.focus.R
import org.mozilla.focus.ext.requireComponents
import org.mozilla.focus.utils.Settings

/** Settings screen that changes the font size of websites. */
class AccessibilityFragment : BaseComposeFragment() {
    override val titleRes: Int = R.string.preference_category_accessibility

    @Composable
    override fun Content() {
        val components = requireComponents
        val storage =
            SettingStorageDelegate(
                focusPreferences = components.settings,
                engineSettings = components.engine.settings,
                sessionUseCases = components.sessionUseCases,
                scope = lifecycleScope,
            )

        AccessibilitySettings(
            engineSettings = components.engine.settings,
            initialFontSizeFactor = components.settings.fontSizeFactor,
            settingChanged = storage,
            modifier = Modifier.fillMaxSize(),
        )
    }

    class SettingStorageDelegate(
        private val focusPreferences: Settings,
        private val engineSettings: EngineSettings,
        private val sessionUseCases: SessionUseCases,
        private val scope: LifecycleCoroutineScope,
    ) : AccessibilitySettingChanged {
        override fun onAutoSizeChanged(enabled: Boolean) {
            focusPreferences.shouldUseAutoSize = enabled
            engineSettings.fontInflationEnabled = enabled
            reloadPage()
        }

        override fun onFontSizeFactorChanged(factor: Float) {
            focusPreferences.fontSizeFactor = factor
            reloadPage()
        }

        override fun onForceZoomChanged(enabled: Boolean) {
            focusPreferences.forceEnableZoom = enabled
            reloadPage()
        }

        private fun reloadPage() {
            scope.launch(Main) { sessionUseCases.reload() }
        }
    }
}
