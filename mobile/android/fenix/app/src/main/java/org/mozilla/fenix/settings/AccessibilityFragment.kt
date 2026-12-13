/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

package org.mozilla.fenix.settings

import android.os.Bundle
import android.view.LayoutInflater
import android.view.View
import android.view.ViewGroup
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.Icon
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.material3.TopAppBar
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import androidx.fragment.app.Fragment
import androidx.fragment.compose.content
import androidx.navigation.fragment.findNavController
import androidx.navigation.fragment.navArgs
import mozilla.components.compose.base.button.IconButton
import mozilla.components.compose.base.utils.BackInvokedHandler
import mozilla.components.compose.settings.accessibility.AccessibilitySettingChanged
import mozilla.components.compose.settings.accessibility.AccessibilitySettings
import mozilla.components.concept.engine.Settings as EngineSettings
import mozilla.components.feature.session.SessionUseCases
import mozilla.components.ui.icons.R as iconsR
import org.mozilla.fenix.R
import org.mozilla.fenix.e2e.SystemInsetsPaddedFragment
import org.mozilla.fenix.ext.hideToolbar
import org.mozilla.fenix.ext.requireComponents
import org.mozilla.fenix.theme.FirefoxTheme
import org.mozilla.fenix.utils.Settings

/**
 * Displays font size controls for accessibility.
 *
 * Includes an automatic font sizing toggle. When turned on, font sizing follows the Android device settings. When
 * turned off, the font sizing can be controlled manually within the app.
 */
class AccessibilityFragment : Fragment(), SystemInsetsPaddedFragment {

    private val args by navArgs<AccessibilityFragmentArgs>()

    override fun onResume() {
        super.onResume()
        hideToolbar()
    }

    override fun onCreateView(
        inflater: LayoutInflater,
        container: ViewGroup?,
        savedInstanceState: Bundle?,
    ): View {
        val components = requireComponents
        val itemToScrollTo =
            AccessibilitySettingsSearchProvider.itemForPreferenceKey(requireContext(), args.preferenceToScrollTo)
        val settingChanged =
            SettingStorageDelegate(
                settings = components.settings,
                engineSettings = components.core.engine.settings,
                sessionUseCases = components.useCases.sessionUseCases,
            )

        return content {
            FirefoxTheme {
                val onNavigationIconClick: () -> Unit = { findNavController().popBackStack() }

                BackInvokedHandler(onBack = onNavigationIconClick)

                Scaffold(topBar = { AccessibilityTopAppBar(onNavigationIconClick = onNavigationIconClick) }) {
                    paddingValues ->
                    AccessibilitySettings(
                        engineSettings = components.core.engine.settings,
                        initialFontSizeFactor = components.settings.fontSizeFactor,
                        settingChanged = settingChanged,
                        modifier = Modifier.padding(paddingValues).fillMaxSize(),
                        itemToScrollTo = itemToScrollTo,
                    )
                }
            }
        }
    }

    @Composable
    private fun AccessibilityTopAppBar(onNavigationIconClick: () -> Unit) {
        TopAppBar(
            title = {
                Text(
                    text = stringResource(R.string.preferences_accessibility),
                    style = FirefoxTheme.typography.headline5,
                )
            },
            navigationIcon = {
                IconButton(
                    onClick = onNavigationIconClick,
                    contentDescription = stringResource(R.string.action_bar_up_description),
                ) {
                    Icon(painter = painterResource(iconsR.drawable.mozac_ic_back_24), contentDescription = null)
                }
            },
            windowInsets = WindowInsets(top = 0.dp, bottom = 0.dp),
        )
    }

    /**
     * Saves the accessibility changes in Fenix [Settings] and reloads the current page when the font size changes.
     *
     * @param settings The [Settings] that store the values.
     * @param engineSettings The engine settings that are kept in sync with the stored values.
     * @param sessionUseCases Used to reload the current page after a change.
     */
    class SettingStorageDelegate(
        private val settings: Settings,
        private val engineSettings: EngineSettings,
        private val sessionUseCases: SessionUseCases,
    ) : AccessibilitySettingChanged {
        override fun onAutoSizeChanged(enabled: Boolean) {
            settings.shouldUseAutoSize = enabled
            engineSettings.fontInflationEnabled = enabled
            reloadPage()
        }

        override fun onFontSizeFactorChanged(factor: Float) {
            settings.fontSizeFactor = factor
            reloadPage()
        }

        override fun onForceZoomChanged(enabled: Boolean) {
            settings.forceEnableZoom = enabled
        }

        private fun reloadPage() {
            sessionUseCases.reload()
        }
    }
}
