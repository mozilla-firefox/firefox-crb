/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

package org.mozilla.fenix.settings.performance

import androidx.compose.ui.test.assertHasClickAction
import androidx.compose.ui.test.assertHasNoClickAction
import androidx.compose.ui.test.assertIsEnabled
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.assertIsOff
import androidx.compose.ui.test.assertIsOn
import androidx.compose.ui.test.assertIsSelected
import androidx.compose.ui.test.assertLeftPositionInRootIsEqualTo
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.unit.dp
import androidx.test.ext.junit.runners.AndroidJUnit4
import mozilla.components.compose.base.theme.Theme
import mozilla.components.support.test.robolectric.testContext
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.mozilla.fenix.R
import org.mozilla.fenix.theme.FirefoxTheme
import org.mozilla.fenix.utils.Settings

@RunWith(AndroidJUnit4::class)
class PerformanceSettingsScreenTest {
    @get:Rule val composeTestRule = createComposeRule()

    private val autoLabel = testContext.getString(R.string.preferences_performance_power_saving_mode_auto)
    private val lowPowerLabel =
        testContext.getString(R.string.preferences_performance_power_saving_mode_low_power_trigger)
    private val batteryLabel = testContext.getString(R.string.preferences_performance_power_saving_mode_battery_trigger)

    private fun thresholdLabel(threshold: Int) =
        testContext.getString(R.string.preferences_performance_power_saving_mode_battery_threshold, threshold)

    private fun assertEnabled(label: String) {
        composeTestRule.onNodeWithText(label).assertHasClickAction().assertIsEnabled()
    }

    private fun assertDisabled(label: String) {
        composeTestRule.onNodeWithText(label).assertHasNoClickAction().assertIsNotEnabled()
    }

    private fun setContent(
        autoEnabled: Boolean = true,
        lowPowerTriggerEnabled: Boolean = true,
        batteryTriggerEnabled: Boolean = true,
    ) {
        composeTestRule.setContent {
            FirefoxTheme(theme = Theme.Light) {
                PerformanceSettingsScreen(
                    state =
                        PerformanceSettingsState(
                            autoEnabled = autoEnabled,
                            lowPowerTriggerEnabled = lowPowerTriggerEnabled,
                            batteryTriggerEnabled = batteryTriggerEnabled,
                            batteryThreshold = 10,
                        ),
                    onAutoEnabledChange = {},
                    onLowPowerTriggerChange = {},
                    onBatteryTriggerChange = {},
                    onBatteryThresholdChange = {},
                )
            }
        }
    }

    @Test
    fun `GIVEN the battery thresholds WHEN checking the default THEN it is one of the thresholds`() {
        assertTrue(Settings.DEFAULT_POWER_SAVING_MODE_BATTERY_THRESHOLD in POWER_SAVING_MODE_BATTERY_THRESHOLDS)
    }

    @Test
    fun `GIVEN automatic Power Saving Mode is off WHEN the screen is shown THEN the triggers and thresholds are disabled`() {
        setContent(autoEnabled = false)

        assertEnabled(autoLabel)
        assertDisabled(lowPowerLabel)
        assertDisabled(batteryLabel)
        POWER_SAVING_MODE_BATTERY_THRESHOLDS.forEach { assertDisabled(thresholdLabel(it)) }
    }

    @Test
    fun `GIVEN both triggers are on WHEN the screen is shown THEN the triggers and thresholds are enabled`() {
        setContent(lowPowerTriggerEnabled = true, batteryTriggerEnabled = true)

        assertEnabled(lowPowerLabel)
        assertEnabled(batteryLabel)
        POWER_SAVING_MODE_BATTERY_THRESHOLDS.forEach { assertEnabled(thresholdLabel(it)) }
    }

    @Test
    fun `GIVEN only the low-power trigger is on WHEN the screen is shown THEN it and the thresholds are disabled`() {
        setContent(lowPowerTriggerEnabled = true, batteryTriggerEnabled = false)

        assertDisabled(lowPowerLabel)
        assertEnabled(batteryLabel)
        POWER_SAVING_MODE_BATTERY_THRESHOLDS.forEach { assertDisabled(thresholdLabel(it)) }
    }

    @Test
    fun `GIVEN only the battery trigger is on WHEN the screen is shown THEN only the battery trigger is disabled`() {
        setContent(lowPowerTriggerEnabled = false, batteryTriggerEnabled = true)

        assertEnabled(lowPowerLabel)
        assertDisabled(batteryLabel)
        POWER_SAVING_MODE_BATTERY_THRESHOLDS.forEach { assertEnabled(thresholdLabel(it)) }
    }

    @Test
    fun `GIVEN the indented triggers and thresholds WHEN the screen is shown THEN they span the full width`() {
        setContent()

        composeTestRule.onNodeWithText(lowPowerLabel).assertLeftPositionInRootIsEqualTo(0.dp)
        composeTestRule.onNodeWithText(batteryLabel).assertLeftPositionInRootIsEqualTo(0.dp)
        POWER_SAVING_MODE_BATTERY_THRESHOLDS.forEach {
            composeTestRule.onNodeWithText(thresholdLabel(it)).assertLeftPositionInRootIsEqualTo(0.dp)
        }
    }

    private fun setContent(settings: Settings) {
        composeTestRule.setContent {
            FirefoxTheme(theme = Theme.Light) { PerformanceSettingsScreen(settings = settings) }
        }
    }

    @Test
    fun `GIVEN stored preferences WHEN the screen is shown with settings THEN the controls reflect them`() {
        val settings = Settings(testContext)
        settings.powerSavingModeAutoEnabled = true
        settings.powerSavingModeBatteryTriggerEnabled = true
        settings.powerSavingModeLowPowerTriggerEnabled = false
        settings.powerSavingModeBatteryThreshold = 50

        setContent(settings)

        composeTestRule.onNodeWithText(autoLabel).assertIsSelected()
        composeTestRule.onNodeWithText(lowPowerLabel).assertIsOff()
        composeTestRule.onNodeWithText(batteryLabel).assertIsOn()
        composeTestRule.onNodeWithText(thresholdLabel(50)).assertIsSelected()
    }

    @Test
    fun `GIVEN the screen is shown with settings WHEN the controls are clicked THEN the preferences are saved`() {
        val settings = Settings(testContext)
        setContent(settings)

        composeTestRule.onNodeWithText(autoLabel).performClick()
        composeTestRule.onNodeWithText(batteryLabel).performClick()
        composeTestRule.onNodeWithText(lowPowerLabel).performClick()
        composeTestRule.onNodeWithText(thresholdLabel(30)).performClick()

        assertTrue(settings.powerSavingModeAutoEnabled)
        assertFalse(settings.powerSavingModeLowPowerTriggerEnabled)
        assertTrue(settings.powerSavingModeBatteryTriggerEnabled)
        assertEquals(30, settings.powerSavingModeBatteryThreshold)
        composeTestRule.onNodeWithText(autoLabel).assertIsSelected()
        composeTestRule.onNodeWithText(lowPowerLabel).assertIsOff()
        composeTestRule.onNodeWithText(batteryLabel).assertIsOn()
        composeTestRule.onNodeWithText(thresholdLabel(30)).assertIsSelected()
    }
}
