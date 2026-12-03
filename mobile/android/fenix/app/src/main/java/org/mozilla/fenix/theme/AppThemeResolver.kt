/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

package org.mozilla.fenix.theme

import android.os.Build
import android.os.Build.VERSION.SDK_INT
import androidx.appcompat.app.AppCompatDelegate
import mozilla.components.concept.engine.mediaquery.PreferredColorScheme
import org.mozilla.fenix.utils.Settings

/**
 * Resolves the app theme from the theme the user selected and whether Power Saving Mode is active, which forces a dark
 * theme to reduce the light emitted by the screen.
 */
object AppThemeResolver {

    /**
     * Returns the [AppCompatDelegate] night mode to apply.
     *
     * @param settings The [Settings] holding the selected theme.
     * @param isPowerSavingModeActive Whether Power Saving Mode is active, in which case a dark theme is forced.
     * @param sdkInt The SDK version of the device.
     */
    fun nightMode(settings: Settings, isPowerSavingModeActive: Boolean, sdkInt: Int = SDK_INT): Int =
        if (isPowerSavingModeActive) {
            AppCompatDelegate.MODE_NIGHT_YES
        } else {
            selectedNightMode(settings, sdkInt) ?: defaultNightMode(sdkInt)
        }

    /**
     * Returns whether one of the themes available on this device was selected, i.e. whether the theme is no longer the
     * first run default.
     *
     * @param settings The [Settings] holding the selected theme.
     * @param sdkInt The SDK version of the device.
     */
    fun hasSelectedTheme(settings: Settings, sdkInt: Int = SDK_INT): Boolean =
        selectedNightMode(settings, sdkInt) != null

    /**
     * Returns whether the OLED theme should be displayed: either it was selected, or Power Saving Mode is active while
     * the OLED theme is available. This is what the OLED theme should be applied from.
     *
     * @param settings The [Settings] holding the selected theme and whether the OLED theme is available.
     * @param isPowerSavingModeActive Whether Power Saving Mode is active.
     */
    fun isOledThemeActive(settings: Settings, isPowerSavingModeActive: Boolean): Boolean =
        settings.shouldUseOledTheme || (isPowerSavingModeActive && settings.enableOledTheme)

    /**
     * Returns the [PreferredColorScheme] web content should be displayed with.
     *
     * @param settings The [Settings] holding the selected theme.
     * @param isPowerSavingModeActive Whether Power Saving Mode is active, in which case a dark color scheme is forced.
     * @param isSystemInDarkMode Whether the current configuration is in night mode.
     */
    fun preferredColorScheme(
        settings: Settings,
        isPowerSavingModeActive: Boolean,
        isSystemInDarkMode: Boolean,
    ): PreferredColorScheme =
        when {
            isPowerSavingModeActive -> PreferredColorScheme.Dark
            isDarkThemeSelected(settings) -> PreferredColorScheme.Dark
            settings.shouldUseLightTheme -> PreferredColorScheme.Light
            isSystemInDarkMode -> PreferredColorScheme.Dark
            else -> PreferredColorScheme.Light
        }

    private fun selectedNightMode(settings: Settings, sdkInt: Int): Int? =
        when {
            settings.shouldUseLightTheme -> AppCompatDelegate.MODE_NIGHT_NO
            isDarkThemeSelected(settings) -> AppCompatDelegate.MODE_NIGHT_YES
            sdkInt < Build.VERSION_CODES.P && settings.shouldUseAutoBatteryTheme ->
                AppCompatDelegate.MODE_NIGHT_AUTO_BATTERY
            sdkInt >= Build.VERSION_CODES.P && settings.shouldFollowDeviceTheme ->
                AppCompatDelegate.MODE_NIGHT_FOLLOW_SYSTEM
            else -> null
        }

    private fun defaultNightMode(sdkInt: Int): Int =
        if (sdkInt >= Build.VERSION_CODES.P) {
            AppCompatDelegate.MODE_NIGHT_FOLLOW_SYSTEM
        } else {
            AppCompatDelegate.MODE_NIGHT_NO
        }

    private fun isDarkThemeSelected(settings: Settings): Boolean =
        settings.shouldUseDarkTheme || isOledThemeActive(settings, isPowerSavingModeActive = false)
}
