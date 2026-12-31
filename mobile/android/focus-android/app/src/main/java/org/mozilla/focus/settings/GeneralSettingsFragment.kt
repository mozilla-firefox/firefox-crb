/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

package org.mozilla.focus.settings

import android.content.Context
import android.os.Build
import androidx.activity.compose.LocalActivity
import androidx.annotation.VisibleForTesting
import androidx.appcompat.app.AppCompatDelegate
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.platform.LocalContext
import androidx.core.content.edit
import androidx.preference.PreferenceManager
import mozilla.components.concept.engine.Settings as EngineSettings
import mozilla.components.support.utils.Browsers
import org.mozilla.focus.R
import org.mozilla.focus.ext.components
import org.mozilla.focus.locale.screen.LanguageStorage.Companion.LOCALE_SYSTEM_DEFAULT
import org.mozilla.focus.locale.screen.LocaleDescriptor
import org.mozilla.focus.state.AppAction
import org.mozilla.focus.state.Screen
import org.mozilla.focus.utils.Settings

/** Settings fragment for general application settings like theme and language. */
class GeneralSettingsFragment : BaseComposeFragment() {
    override val titleRes: Int = R.string.preference_category_general

    @Composable override fun Content() = GeneralSettingsPage()
}

/** Settings page for general application settings like theme and language. */
@Composable
fun GeneralSettingsPage() {
    val context = LocalContext.current
    val activity = LocalActivity.current
    val components = context.components
    val stateHolder = remember {
        GeneralSettingsStateHolder(
            context = context,
            settings = components.settings,
            engineSettings = components.engine.settings,
            reloadPage = { components.sessionUseCases.reload.invoke() },
            recreateActivity = { activity?.recreate() },
        )
    }
    RefreshOnResume(stateHolder::refresh)

    GeneralSettingsScreen(
        state = stateHolder.state,
        onThemeSelected = stateHolder::onThemeSelected,
        onLanguageClick = { components.appStore.dispatch(AppAction.OpenSettings(Screen.Settings.Page.Locale)) },
        onDefaultBrowserClick = { activity?.let { requestDefaultBrowser(it) } },
    )
}

/**
 * Holds the state of the general settings page and saves its changes.
 *
 * @param context The [Context] used to read the preferences and whether Focus is the default browser.
 * @param settings The [Settings] giving the color scheme of websites for the selected theme.
 * @param engineSettings The engine settings that are kept in sync with the selected theme.
 * @param reloadPage Reloads the current page, for it to follow a new theme.
 * @param recreateActivity Recreates the activity, for it to follow a new theme.
 * @param localeNativeName Returns the native name of the locale with the given tag, if known.
 */
class GeneralSettingsStateHolder(
    private val context: Context,
    private val settings: Settings,
    private val engineSettings: EngineSettings,
    private val reloadPage: () -> Unit,
    private val recreateActivity: () -> Unit,
    private val localeNativeName: (localeTag: String) -> String? = { LocaleDescriptor(it).getNativeName() },
) {
    private val preferences = PreferenceManager.getDefaultSharedPreferences(context)

    /** The current state of the page. */
    var state by mutableStateOf(readState())
        private set

    /** Reads the state again, as the language and the default browser change elsewhere. */
    fun refresh() {
        state = readState()
    }

    /** Saves and applies the selected theme. */
    fun onThemeSelected(option: ThemeOption) {
        preferences.edit {
            putBoolean(context.getString(R.string.pref_key_light_theme), option == ThemeOption.Light)
            putBoolean(context.getString(R.string.pref_key_dark_theme), option == ThemeOption.Dark)
            putBoolean(context.getString(R.string.pref_key_default_theme), option == ThemeOption.FollowDevice)
        }
        state = state.copy(selectedTheme = option)

        when (option) {
            ThemeOption.Light -> setNewTheme(AppCompatDelegate.MODE_NIGHT_NO)
            ThemeOption.Dark -> setNewTheme(AppCompatDelegate.MODE_NIGHT_YES)
            ThemeOption.FollowDevice -> setDefaultTheme()
        }
    }

    /** Returns the name of the selected language, or "System default". */
    @VisibleForTesting
    internal fun getLocaleSummary(): String {
        val value = preferences.getString(context.getString(R.string.pref_key_locale), LOCALE_SYSTEM_DEFAULT)
        val defaultLocaleSummary = context.getString(R.string.preference_language_systemdefault)

        return when {
            value.isNullOrEmpty() || value == LOCALE_SYSTEM_DEFAULT -> defaultLocaleSummary
            else -> localeNativeName(value) ?: defaultLocaleSummary
        }
    }

    private fun readState(): GeneralSettingsUiState {
        val selectedTheme =
            when {
                preferences.getBoolean(context.getString(R.string.pref_key_light_theme), false) -> ThemeOption.Light
                preferences.getBoolean(context.getString(R.string.pref_key_dark_theme), false) -> ThemeOption.Dark
                else -> ThemeOption.FollowDevice
            }
        val followDeviceTitleRes =
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                R.string.preference_follow_device_theme
            } else {
                R.string.preference_auto_battery_theme
            }

        return GeneralSettingsUiState(
            selectedTheme = selectedTheme,
            followDeviceTitleRes = followDeviceTitleRes,
            localeSummary = getLocaleSummary(),
            isDefaultBrowser = Browsers.isDefaultBrowser(context),
        )
    }

    private fun setNewTheme(mode: Int) {
        if (AppCompatDelegate.getDefaultNightMode() == mode) return
        AppCompatDelegate.setDefaultNightMode(mode)
        recreateActivity()

        engineSettings.preferredColorScheme = settings.getPreferredColorScheme()
        reloadPage()
    }

    private fun setDefaultTheme() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            AppCompatDelegate.setDefaultNightMode(AppCompatDelegate.MODE_NIGHT_FOLLOW_SYSTEM)
        } else {
            AppCompatDelegate.setDefaultNightMode(AppCompatDelegate.MODE_NIGHT_AUTO_BATTERY)
        }
    }
}
