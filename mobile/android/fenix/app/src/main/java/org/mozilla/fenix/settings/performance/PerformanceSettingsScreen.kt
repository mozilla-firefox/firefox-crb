/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

package org.mozilla.fenix.settings.performance

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Surface
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.tooling.preview.PreviewParameter
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import mozilla.components.compose.base.annotation.FlexibleWindowPreview
import mozilla.components.compose.base.theme.PreviewThemeProvider
import mozilla.components.compose.base.theme.Theme
import org.mozilla.fenix.R
import org.mozilla.fenix.compose.list.CheckboxListItem
import org.mozilla.fenix.compose.list.RadioButtonListItem
import org.mozilla.fenix.compose.list.SwitchListItem
import org.mozilla.fenix.theme.FirefoxTheme
import org.mozilla.fenix.utils.Settings

/** The battery levels, in percent, that can be picked as the automatic Power Saving Mode threshold. */
internal val POWER_SAVING_MODE_BATTERY_THRESHOLDS = listOf(10, 30, 50)

private val TRIGGER_INDENT = 16.dp
private val THRESHOLD_INDENT = 56.dp
private const val MAX_DESCRIPTION_LINES = 4

/**
 * The values displayed by [PerformanceSettingsScreen].
 *
 * @property autoEnabled Whether Power Saving Mode turns on automatically. The triggers can only be changed while this
 *   is on.
 * @property lowPowerTriggerEnabled Whether the OS low-power mode triggers Power Saving Mode. At least one trigger stays
 *   enabled, so this cannot be turned off while [batteryTriggerEnabled] is off.
 * @property batteryTriggerEnabled Whether reaching [batteryThreshold] triggers Power Saving Mode. The threshold can
 *   only be changed while this is on. At least one trigger stays enabled, so this cannot be turned off while
 *   [lowPowerTriggerEnabled] is off.
 * @property batteryThreshold The selected battery level threshold, in percent.
 */
internal data class PerformanceSettingsState(
    val autoEnabled: Boolean,
    val lowPowerTriggerEnabled: Boolean,
    val batteryTriggerEnabled: Boolean,
    val batteryThreshold: Int,
)

/**
 * The Performance settings screen, displaying the automatic Power Saving Mode preferences and saving their changes.
 *
 * @param settings The [Settings] holding the automatic Power Saving Mode preferences.
 */
@Composable
internal fun PerformanceSettingsScreen(settings: Settings) {
    var state by remember { mutableStateOf(settings.toPerformanceSettingsState()) }

    // Settings may refuse a change, so the state is read back from it rather than updated directly.
    fun update(change: () -> Unit) {
        change()
        state = settings.toPerformanceSettingsState()
    }

    PerformanceSettingsScreen(
        state = state,
        onAutoEnabledChange = { update { settings.powerSavingModeAutoEnabled = it } },
        onLowPowerTriggerChange = { update { settings.powerSavingModeLowPowerTriggerEnabled = it } },
        onBatteryTriggerChange = { update { settings.powerSavingModeBatteryTriggerEnabled = it } },
        onBatteryThresholdChange = { update { settings.powerSavingModeBatteryThreshold = it } },
    )
}

private fun Settings.toPerformanceSettingsState() =
    PerformanceSettingsState(
        autoEnabled = powerSavingModeAutoEnabled,
        lowPowerTriggerEnabled = powerSavingModeLowPowerTriggerEnabled,
        batteryTriggerEnabled = powerSavingModeBatteryTriggerEnabled,
        batteryThreshold = powerSavingModeBatteryThreshold,
    )

/**
 * The Performance settings screen, which configures automatic Power Saving Mode.
 *
 * @param state The values to display.
 * @param onAutoEnabledChange Called when the automatic Power Saving Mode switch is toggled.
 * @param onLowPowerTriggerChange Called when the low-power mode trigger is toggled.
 * @param onBatteryTriggerChange Called when the battery threshold trigger is toggled.
 * @param onBatteryThresholdChange Called when a battery level threshold is selected.
 */
@Composable
internal fun PerformanceSettingsScreen(
    state: PerformanceSettingsState,
    onAutoEnabledChange: (Boolean) -> Unit,
    onLowPowerTriggerChange: (Boolean) -> Unit,
    onBatteryTriggerChange: (Boolean) -> Unit,
    onBatteryThresholdChange: (Int) -> Unit,
) {
    Surface {
        Column(modifier = Modifier.fillMaxSize().verticalScroll(rememberScrollState())) {
            SwitchListItem(
                label = stringResource(R.string.preferences_performance_power_saving_mode_auto),
                checked = state.autoEnabled,
                maxLabelLines = 2,
                description = stringResource(R.string.preferences_performance_power_saving_mode_auto_description),
                maxDescriptionLines = MAX_DESCRIPTION_LINES,
                showSwitchAfter = true,
                onClick = onAutoEnabledChange,
            )

            CheckboxListItem(
                label = stringResource(R.string.preferences_performance_power_saving_mode_low_power_trigger),
                checked = state.lowPowerTriggerEnabled,
                maxLabelLines = 2,
                enabled = state.autoEnabled && (!state.lowPowerTriggerEnabled || state.batteryTriggerEnabled),
                contentPadding = indentedContentPadding(TRIGGER_INDENT),
                onClick = onLowPowerTriggerChange,
            )

            CheckboxListItem(
                label = stringResource(R.string.preferences_performance_power_saving_mode_battery_trigger),
                checked = state.batteryTriggerEnabled,
                maxLabelLines = 2,
                enabled = state.autoEnabled && (!state.batteryTriggerEnabled || state.lowPowerTriggerEnabled),
                contentPadding = indentedContentPadding(TRIGGER_INDENT),
                onClick = onBatteryTriggerChange,
            )

            Column(modifier = Modifier.selectableGroup()) {
                POWER_SAVING_MODE_BATTERY_THRESHOLDS.forEach { threshold ->
                    RadioButtonListItem(
                        label =
                            stringResource(
                                R.string.preferences_performance_power_saving_mode_battery_threshold,
                                threshold,
                            ),
                        selected = state.batteryThreshold == threshold,
                        enabled = state.autoEnabled && state.batteryTriggerEnabled,
                        contentPadding = indentedContentPadding(THRESHOLD_INDENT),
                        onClick = { onBatteryThresholdChange(threshold) },
                    )
                }
            }
        }
    }
}

/** The default list item content padding, with [indent] added at the start so the indent stays clickable. */
@Composable
private fun indentedContentPadding(indent: Dp) =
    PaddingValues(
        start = FirefoxTheme.layout.space.dynamic200 + indent,
        top = FirefoxTheme.layout.space.static150,
        end = FirefoxTheme.layout.space.dynamic200,
        bottom = FirefoxTheme.layout.space.static150,
    )

@FlexibleWindowPreview
@Composable
private fun PerformanceSettingsScreenPreview(@PreviewParameter(PreviewThemeProvider::class) theme: Theme) {
    FirefoxTheme(theme) {
        PerformanceSettingsScreen(
            state =
                PerformanceSettingsState(
                    autoEnabled = true,
                    lowPowerTriggerEnabled = true,
                    batteryTriggerEnabled = true,
                    batteryThreshold = 10,
                ),
            onAutoEnabledChange = {},
            onLowPowerTriggerChange = {},
            onBatteryTriggerChange = {},
            onBatteryThresholdChange = {},
        )
    }
}

@FlexibleWindowPreview
@Composable
private fun PerformanceSettingsScreenDisabledPreview(@PreviewParameter(PreviewThemeProvider::class) theme: Theme) {
    FirefoxTheme(theme) {
        PerformanceSettingsScreen(
            state =
                PerformanceSettingsState(
                    autoEnabled = false,
                    lowPowerTriggerEnabled = true,
                    batteryTriggerEnabled = false,
                    batteryThreshold = 10,
                ),
            onAutoEnabledChange = {},
            onLowPowerTriggerChange = {},
            onBatteryTriggerChange = {},
            onBatteryThresholdChange = {},
        )
    }
}
