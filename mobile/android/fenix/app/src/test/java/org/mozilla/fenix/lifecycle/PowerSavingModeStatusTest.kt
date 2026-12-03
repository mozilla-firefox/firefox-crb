/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

package org.mozilla.fenix.lifecycle

import android.content.Intent
import android.os.BatteryManager
import android.os.Looper.getMainLooper
import mozilla.components.support.base.android.PowerManagerInfoProvider
import mozilla.components.support.test.robolectric.testContext
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.mozilla.fenix.utils.Settings
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf

@RunWith(RobolectricTestRunner::class)
class PowerSavingModeStatusTest {

    private lateinit var settings: Settings

    private class FakePowerManagerInfoProvider(var powerSaveMode: Boolean = false) : PowerManagerInfoProvider {
        override fun isIgnoringBatteryOptimizations(): Boolean = false

        override fun isPowerSaveMode(): Boolean = powerSaveMode
    }

    @Before
    fun setUp() {
        settings = Settings(testContext)
    }

    private fun status(powerSaveMode: Boolean = false) =
        PowerSavingModeStatus(testContext, settings, FakePowerManagerInfoProvider(powerSaveMode))

    private fun setBattery(level: Int, pluggedIn: Boolean = false) {
        val intent =
            Intent(Intent.ACTION_BATTERY_CHANGED)
                .putExtra(BatteryManager.EXTRA_LEVEL, level)
                .putExtra(BatteryManager.EXTRA_SCALE, 100)
                .putExtra(BatteryManager.EXTRA_PLUGGED, if (pluggedIn) BatteryManager.BATTERY_PLUGGED_AC else 0)
        @Suppress("DEPRECATION") testContext.sendStickyBroadcast(intent)
        shadowOf(getMainLooper()).idle()
    }

    private fun enableBatteryTrigger(threshold: Int) {
        settings.powerSavingModeAllowed = true
        settings.powerSavingModeAutoEnabled = true
        settings.powerSavingModeBatteryTriggerEnabled = true
        settings.powerSavingModeBatteryThreshold = threshold
    }

    @Test
    fun `GIVEN Power Saving Mode is not allowed WHEN its state is read THEN it is not active`() {
        settings.powerSavingModeAllowed = false
        settings.powerSavingModeManuallyEnabled = true

        assertFalse(status().isActive())
    }

    @Test
    fun `GIVEN Power Saving Mode is enabled manually WHEN its state is read THEN it is active`() {
        settings.powerSavingModeAllowed = true
        settings.powerSavingModeManuallyEnabled = true

        assertTrue(status().isActive())
    }

    @Test
    fun `GIVEN the low-power trigger is on WHEN power save mode is on THEN it is active`() {
        settings.powerSavingModeAllowed = true
        settings.powerSavingModeAutoEnabled = true
        settings.powerSavingModeLowPowerTriggerEnabled = true

        assertTrue(status(powerSaveMode = true).isActive())
        assertFalse(status(powerSaveMode = false).isActive())
    }

    @Test
    fun `GIVEN the battery trigger is on WHEN the battery is at the threshold and unplugged THEN it is active`() {
        enableBatteryTrigger(threshold = 30)
        setBattery(level = 30)

        assertTrue(status().isActive())
    }

    @Test
    fun `GIVEN the battery trigger is on WHEN the battery is above the threshold THEN it is not active`() {
        enableBatteryTrigger(threshold = 30)
        setBattery(level = 31)

        assertFalse(status().isActive())
    }

    @Test
    fun `GIVEN the battery trigger is on WHEN the battery is below the threshold but plugged in THEN it is not active`() {
        enableBatteryTrigger(threshold = 30)
        setBattery(level = 5, pluggedIn = true)

        assertFalse(status().isActive())
    }

    @Test
    fun `GIVEN its startup state was read WHEN Power Saving Mode turns on THEN the startup state is unchanged`() {
        settings.powerSavingModeAllowed = true
        val status = status()
        assertFalse(status.isActiveAtStartup)

        settings.powerSavingModeManuallyEnabled = true

        assertTrue(status.isActive())
        assertFalse(status.isActiveAtStartup)
    }

    @Test
    fun `GIVEN the battery trigger is off WHEN a battery state below the threshold is given THEN it is not active`() {
        enableBatteryTrigger(threshold = 30)
        settings.powerSavingModeLowPowerTriggerEnabled = true
        settings.powerSavingModeBatteryTriggerEnabled = false

        assertFalse(status().isActive(BatteryState(level = 5, isPluggedIn = false)))
    }
}
