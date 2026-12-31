/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

package org.mozilla.focus.settings

import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import mozilla.components.compose.settings.accessibility.AccessibilitySettingChanged
import mozilla.components.compose.settings.accessibility.AccessibilitySettings
import mozilla.components.concept.engine.Settings as EngineSettings
import mozilla.components.feature.session.SessionUseCases
import org.mozilla.focus.R
import org.mozilla.focus.ext.components
import org.mozilla.focus.utils.Settings

/** Settings fragment that changes the font size of websites. */
class AccessibilityFragment : BaseComposeFragment() {
    override val titleRes: Int = R.string.preference_category_accessibility

    @Composable override fun Content() = AccessibilityPage()

    /**
     * Saves the accessibility changes in Focus [Settings] and reloads the current page.
     *
     * @param focusPreferences The [Settings] that store the values.
     * @param engineSettings The engine settings that are kept in sync with the stored values.
     * @param sessionUseCases Used to reload the current page after a change.
     */
    class SettingStorageDelegate(
        private val focusPreferences: Settings,
        private val engineSettings: EngineSettings,
        private val sessionUseCases: SessionUseCases,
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
            sessionUseCases.reload()
        }
    }
}

/** Settings page that changes the font size of websites. */
@Composable
fun AccessibilityPage() {
    val components = LocalContext.current.components
    val storage = remember {
        AccessibilityFragment.SettingStorageDelegate(
            focusPreferences = components.settings,
            engineSettings = components.engine.settings,
            sessionUseCases = components.sessionUseCases,
        )
    }

    AccessibilitySettings(
        engineSettings = components.engine.settings,
        initialFontSizeFactor = components.settings.fontSizeFactor,
        settingChanged = storage,
        modifier = Modifier.fillMaxSize(),
    )
}
