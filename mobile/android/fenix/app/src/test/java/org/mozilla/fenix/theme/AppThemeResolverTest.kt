/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

package org.mozilla.fenix.theme

import android.os.Build
import androidx.appcompat.app.AppCompatDelegate.MODE_NIGHT_AUTO_BATTERY
import androidx.appcompat.app.AppCompatDelegate.MODE_NIGHT_FOLLOW_SYSTEM
import androidx.appcompat.app.AppCompatDelegate.MODE_NIGHT_NO
import androidx.appcompat.app.AppCompatDelegate.MODE_NIGHT_YES
import mozilla.components.concept.engine.mediaquery.PreferredColorScheme
import mozilla.components.support.test.robolectric.testContext
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.mozilla.fenix.R
import org.mozilla.fenix.ext.getPreferenceKey
import org.mozilla.fenix.utils.Settings
import org.robolectric.RobolectricTestRunner

@RunWith(RobolectricTestRunner::class)
class AppThemeResolverTest {

    private lateinit var settings: Settings

    @Before
    fun setUp() {
        settings = Settings(testContext)
    }

    // shouldUseAutoBatteryTheme has no setter, as it is only written by its radio button preference.
    private fun selectAutoBatteryTheme() {
        settings.preferences
            .edit()
            .putBoolean(testContext.getPreferenceKey(R.string.pref_key_auto_battery_theme), true)
            .apply()
    }

    @Test
    fun `GIVEN the light theme is selected WHEN Power Saving Mode is inactive THEN night mode is off`() {
        settings.shouldUseLightTheme = true

        assertEquals(MODE_NIGHT_NO, AppThemeResolver.nightMode(settings, isPowerSavingModeActive = false))
    }

    @Test
    fun `GIVEN the light theme is selected WHEN Power Saving Mode is active THEN night mode is on`() {
        settings.shouldUseLightTheme = true

        assertEquals(MODE_NIGHT_YES, AppThemeResolver.nightMode(settings, isPowerSavingModeActive = true))
    }

    @Test
    fun `GIVEN the dark theme is selected WHEN Power Saving Mode is inactive THEN night mode is on`() {
        settings.shouldUseDarkTheme = true

        assertEquals(MODE_NIGHT_YES, AppThemeResolver.nightMode(settings, isPowerSavingModeActive = false))
    }

    @Test
    fun `GIVEN the OLED theme is selected WHEN Power Saving Mode is inactive THEN night mode is on`() {
        settings.shouldUseOledTheme = true

        assertEquals(MODE_NIGHT_YES, AppThemeResolver.nightMode(settings, isPowerSavingModeActive = false))
    }

    @Test
    fun `GIVEN following the device theme is selected on Android P+ WHEN Power Saving Mode is inactive THEN night mode follows the system`() {
        settings.shouldFollowDeviceTheme = true

        assertEquals(
            MODE_NIGHT_FOLLOW_SYSTEM,
            AppThemeResolver.nightMode(settings, isPowerSavingModeActive = false, sdkInt = Build.VERSION_CODES.P),
        )
    }

    @Test
    fun `GIVEN following the device theme is selected on Android P+ WHEN Power Saving Mode is active THEN night mode is on`() {
        settings.shouldFollowDeviceTheme = true

        assertEquals(
            MODE_NIGHT_YES,
            AppThemeResolver.nightMode(settings, isPowerSavingModeActive = true, sdkInt = Build.VERSION_CODES.P),
        )
    }

    @Test
    fun `GIVEN the auto battery theme is selected below Android P WHEN Power Saving Mode is inactive THEN night mode follows the battery`() {
        selectAutoBatteryTheme()

        assertEquals(
            MODE_NIGHT_AUTO_BATTERY,
            AppThemeResolver.nightMode(settings, isPowerSavingModeActive = false, sdkInt = Build.VERSION_CODES.O_MR1),
        )
    }

    @Test
    fun `GIVEN the auto battery theme is selected below Android P WHEN Power Saving Mode is active THEN night mode is on`() {
        selectAutoBatteryTheme()

        assertEquals(
            MODE_NIGHT_YES,
            AppThemeResolver.nightMode(settings, isPowerSavingModeActive = true, sdkInt = Build.VERSION_CODES.O_MR1),
        )
    }

    @Test
    fun `GIVEN no theme is selected on Android P+ WHEN Power Saving Mode is inactive THEN night mode follows the system`() {
        assertFalse(AppThemeResolver.hasSelectedTheme(settings, sdkInt = Build.VERSION_CODES.P))
        assertEquals(
            MODE_NIGHT_FOLLOW_SYSTEM,
            AppThemeResolver.nightMode(settings, isPowerSavingModeActive = false, sdkInt = Build.VERSION_CODES.P),
        )
    }

    @Test
    fun `GIVEN no theme is selected below Android P WHEN Power Saving Mode is inactive THEN night mode is off`() {
        assertFalse(AppThemeResolver.hasSelectedTheme(settings, sdkInt = Build.VERSION_CODES.O_MR1))
        assertEquals(
            MODE_NIGHT_NO,
            AppThemeResolver.nightMode(settings, isPowerSavingModeActive = false, sdkInt = Build.VERSION_CODES.O_MR1),
        )
    }

    @Test
    fun `GIVEN only the theme of another Android version is selected WHEN checking for a selected theme THEN there is none`() {
        settings.shouldFollowDeviceTheme = true

        assertTrue(AppThemeResolver.hasSelectedTheme(settings, sdkInt = Build.VERSION_CODES.P))
        assertFalse(AppThemeResolver.hasSelectedTheme(settings, sdkInt = Build.VERSION_CODES.O_MR1))
    }

    @Test
    fun `GIVEN the OLED theme is available WHEN Power Saving Mode is active THEN the OLED theme is active`() {
        settings.shouldUseLightTheme = true
        settings.enableOledTheme = true

        assertTrue(AppThemeResolver.isOledThemeActive(settings, isPowerSavingModeActive = true))
        assertFalse(AppThemeResolver.isOledThemeActive(settings, isPowerSavingModeActive = false))
    }

    @Test
    fun `GIVEN the OLED theme is not available WHEN Power Saving Mode is active THEN the OLED theme is not active`() {
        settings.shouldUseLightTheme = true
        settings.enableOledTheme = false

        assertFalse(AppThemeResolver.isOledThemeActive(settings, isPowerSavingModeActive = true))
    }

    @Test
    fun `GIVEN the OLED theme is selected WHEN Power Saving Mode is inactive THEN the OLED theme is active`() {
        settings.shouldUseOledTheme = true
        settings.enableOledTheme = true

        assertTrue(AppThemeResolver.isOledThemeActive(settings, isPowerSavingModeActive = false))
    }

    @Test
    fun `GIVEN the light theme is selected WHEN Power Saving Mode is active THEN web content is dark`() {
        settings.shouldUseLightTheme = true

        assertEquals(
            PreferredColorScheme.Dark,
            AppThemeResolver.preferredColorScheme(
                settings,
                isPowerSavingModeActive = true,
                isSystemInDarkMode = false,
            ),
        )
    }

    @Test
    fun `GIVEN the light theme is selected WHEN Power Saving Mode is inactive THEN web content is light`() {
        settings.shouldUseLightTheme = true

        assertEquals(
            PreferredColorScheme.Light,
            AppThemeResolver.preferredColorScheme(
                settings,
                isPowerSavingModeActive = false,
                isSystemInDarkMode = true,
            ),
        )
    }

    @Test
    fun `GIVEN the OLED theme is selected WHEN Power Saving Mode is inactive THEN web content is dark`() {
        settings.shouldUseOledTheme = true

        assertEquals(
            PreferredColorScheme.Dark,
            AppThemeResolver.preferredColorScheme(
                settings,
                isPowerSavingModeActive = false,
                isSystemInDarkMode = false,
            ),
        )
    }

    @Test
    fun `GIVEN following the device theme is selected WHEN Power Saving Mode is inactive THEN web content follows the system`() {
        settings.shouldFollowDeviceTheme = true

        assertEquals(
            PreferredColorScheme.Dark,
            AppThemeResolver.preferredColorScheme(
                settings,
                isPowerSavingModeActive = false,
                isSystemInDarkMode = true,
            ),
        )
        assertEquals(
            PreferredColorScheme.Light,
            AppThemeResolver.preferredColorScheme(
                settings,
                isPowerSavingModeActive = false,
                isSystemInDarkMode = false,
            ),
        )
    }
}
