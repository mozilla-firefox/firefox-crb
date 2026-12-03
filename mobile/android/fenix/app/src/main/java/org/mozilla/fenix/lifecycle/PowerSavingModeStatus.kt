/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

package org.mozilla.fenix.lifecycle

import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import androidx.core.content.ContextCompat
import mozilla.components.support.base.android.DefaultPowerManagerInfoProvider
import mozilla.components.support.base.android.PowerManagerInfoProvider
import mozilla.components.support.utils.ext.registerReceiverCompat
import org.mozilla.fenix.components.appstate.AppState
import org.mozilla.fenix.utils.Settings

/**
 * Determines whether Power Saving Mode is active from its preferences, the OS power save mode and the battery state.
 *
 * [PowerSaveModeFeature] keeps [AppState.isPowerSavingModeActive] in sync with this while the app is in the foreground.
 * Use [isActiveAtStartup] only where that state isn't available yet, while the app starts.
 *
 * @param context [Context] used to read the current battery state.
 * @param settings Holds the Power Saving Mode preferences.
 * @param powerManagerInfoProvider Provides the current power save mode state.
 */
class PowerSavingModeStatus(
    private val context: Context,
    private val settings: Settings,
    private val powerManagerInfoProvider: PowerManagerInfoProvider = DefaultPowerManagerInfoProvider(context),
) {

    /**
     * Whether the battery state is needed to know if Power Saving Mode is active, i.e. its battery trigger can apply.
     */
    val shouldMonitorBattery: Boolean
        get() =
            settings.powerSavingModeAllowed &&
                settings.powerSavingModeAutoEnabled &&
                settings.powerSavingModeBatteryTriggerEnabled

    /**
     * Whether Power Saving Mode was active when this was first read. It is read once so that the components created
     * while the app starts agree on it, without reading the OS and battery states again for each of them.
     */
    val isActiveAtStartup: Boolean by lazy { isActive() }

    /** Returns whether Power Saving Mode is currently active, reading the current battery state if it is needed. */
    fun isActive(): Boolean = isActive(if (shouldMonitorBattery) readBatteryState() else null)

    /**
     * Returns whether Power Saving Mode is active: it must be allowed, and either turned on manually or turned on
     * automatically with one of its enabled triggers detected.
     *
     * @param batteryState The current battery state, or `null` if it is unknown, in which case the battery trigger does
     *   not apply.
     */
    internal fun isActive(batteryState: BatteryState?): Boolean {
        if (!settings.powerSavingModeAllowed) return false
        return settings.powerSavingModeManuallyEnabled ||
            (settings.powerSavingModeAutoEnabled && (isLowPowerTriggered || isBatteryTriggered(batteryState)))
    }

    private val isLowPowerTriggered: Boolean
        get() = settings.powerSavingModeLowPowerTriggerEnabled && powerManagerInfoProvider.isPowerSaveMode()

    private fun isBatteryTriggered(batteryState: BatteryState?): Boolean {
        val state = batteryState ?: return false
        return settings.powerSavingModeBatteryTriggerEnabled &&
            !state.isPluggedIn &&
            state.level <= settings.powerSavingModeBatteryThreshold
    }

    // The broadcast is sticky, so registering without a receiver returns the current battery state.
    private fun readBatteryState(): BatteryState? =
        BatteryState.fromIntent(
            context.registerReceiverCompat(
                null,
                IntentFilter(Intent.ACTION_BATTERY_CHANGED),
                ContextCompat.RECEIVER_NOT_EXPORTED,
            )
        )
}
