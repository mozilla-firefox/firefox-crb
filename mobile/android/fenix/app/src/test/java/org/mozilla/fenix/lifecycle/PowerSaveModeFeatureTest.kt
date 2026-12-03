/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

package org.mozilla.fenix.lifecycle

import android.content.Intent
import android.os.BatteryManager
import android.os.Looper.getMainLooper
import android.os.PowerManager
import androidx.test.core.app.ApplicationProvider
import mozilla.components.support.base.android.PowerManagerInfoProvider
import mozilla.components.support.test.robolectric.testContext
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.mozilla.fenix.GleanMetrics.PowerSavingMode
import org.mozilla.fenix.components.AppStore
import org.mozilla.fenix.helpers.FenixGleanTestRule
import org.mozilla.fenix.utils.Settings
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf

@RunWith(RobolectricTestRunner::class)
class PowerSaveModeFeatureTest {

    @get:Rule val gleanRule = FenixGleanTestRule(ApplicationProvider.getApplicationContext())

    private val appStore = AppStore()

    private lateinit var settings: Settings

    private class FakePowerManagerInfoProvider(var powerSaveMode: Boolean = false) : PowerManagerInfoProvider {
        override fun isIgnoringBatteryOptimizations(): Boolean = false

        override fun isPowerSaveMode(): Boolean = powerSaveMode
    }

    @Before
    fun setUp() {
        settings = Settings(testContext)
    }

    private fun feature(provider: PowerManagerInfoProvider) =
        PowerSaveModeFeature(testContext, appStore, settings, provider)

    private fun sendPowerSaveModeChanged() {
        testContext.sendBroadcast(Intent(PowerManager.ACTION_POWER_SAVE_MODE_CHANGED))
        shadowOf(getMainLooper()).idle()
    }

    private fun setBattery(level: Int?, pluggedIn: Boolean = false) {
        val intent = Intent(Intent.ACTION_BATTERY_CHANGED)
        if (level != null) {
            intent.putExtra(BatteryManager.EXTRA_LEVEL, level).putExtra(BatteryManager.EXTRA_SCALE, 100)
        }
        intent.putExtra(BatteryManager.EXTRA_PLUGGED, if (pluggedIn) BatteryManager.BATTERY_PLUGGED_AC else 0)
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
    fun `GIVEN power save mode has never been observed WHEN the app starts THEN the current state is persisted`() {
        assertNull(settings.lastKnownPowerSaveMode)

        feature(FakePowerManagerInfoProvider(powerSaveMode = true)).start()

        assertEquals(true, settings.lastKnownPowerSaveMode)
    }

    @Test
    fun `GIVEN the app is running WHEN power save mode turns on THEN an enabled event is recorded`() {
        val provider = FakePowerManagerInfoProvider(powerSaveMode = false)
        feature(provider).start()

        provider.powerSaveMode = true
        sendPowerSaveModeChanged()

        val events = PowerSavingMode.changed.testGetValue()!!
        assertEquals(1, events.size)
        assertEquals("true", events.single().extra?.get("enabled"))
    }

    @Test
    fun `GIVEN power save mode is on WHEN it turns off THEN a disabled event is recorded`() {
        val provider = FakePowerManagerInfoProvider(powerSaveMode = true)
        feature(provider).start()

        provider.powerSaveMode = false
        sendPowerSaveModeChanged()

        val events = PowerSavingMode.changed.testGetValue()!!
        assertEquals(1, events.size)
        assertEquals("false", events.single().extra?.get("enabled"))
    }

    @Test
    fun `GIVEN power save mode did not change WHEN the broadcast is received THEN no event is recorded`() {
        val provider = FakePowerManagerInfoProvider(powerSaveMode = true)
        feature(provider).start()

        sendPowerSaveModeChanged()
        sendPowerSaveModeChanged()

        assertNull(PowerSavingMode.changed.testGetValue())
    }

    @Test
    fun `GIVEN power save mode turned on while backgrounded WHEN the app starts again THEN one event is recorded`() {
        val provider = FakePowerManagerInfoProvider(powerSaveMode = false)
        val feature = feature(provider)
        feature.start()
        feature.stop()

        provider.powerSaveMode = true
        feature.start()

        val events = PowerSavingMode.changed.testGetValue()!!
        assertEquals(1, events.size)
        assertEquals("true", events.single().extra?.get("enabled"))
    }

    @Test
    fun `GIVEN power save mode turned on while the process was gone WHEN the app starts THEN one event is recorded`() {
        val provider = FakePowerManagerInfoProvider(powerSaveMode = false)
        feature(provider).start()

        provider.powerSaveMode = true
        // A new feature reading a new Settings stands in for a restarted app process.
        PowerSaveModeFeature(testContext, appStore, Settings(testContext), provider).start()

        val events = PowerSavingMode.changed.testGetValue()!!
        assertEquals(1, events.size)
        assertEquals("true", events.single().extra?.get("enabled"))
    }

    @Test
    fun `GIVEN the app is stopped WHEN power save mode changes THEN no event is recorded`() {
        val provider = FakePowerManagerInfoProvider(powerSaveMode = false)
        val feature = feature(provider)
        feature.start()
        feature.stop()

        provider.powerSaveMode = true
        sendPowerSaveModeChanged()

        assertNull(PowerSavingMode.changed.testGetValue())
    }

    @Test
    fun `WHEN the app starts and stops THEN the receiver is registered and unregistered`() {
        val feature = feature(FakePowerManagerInfoProvider())

        assertFalse(feature.isRegistered)

        feature.start()
        assertTrue(feature.isRegistered)

        feature.stop()
        assertFalse(feature.isRegistered)
    }

    @Test
    fun `GIVEN neither preference is enabled WHEN the app starts THEN Power Saving Mode is not active`() {
        feature(FakePowerManagerInfoProvider(powerSaveMode = true)).start()

        assertFalse(appStore.state.isPowerSavingModeActive)
    }

    @Test
    fun `GIVEN Power Saving Mode is enabled manually WHEN the app starts THEN it is active`() {
        settings.powerSavingModeAllowed = true
        settings.powerSavingModeManuallyEnabled = true

        feature(FakePowerManagerInfoProvider(powerSaveMode = false)).start()

        assertTrue(appStore.state.isPowerSavingModeActive)
    }

    @Test
    fun `GIVEN Power Saving Mode follows the OS WHEN power save mode is off THEN it is not active`() {
        settings.powerSavingModeAllowed = true
        settings.powerSavingModeAutoEnabled = true

        feature(FakePowerManagerInfoProvider(powerSaveMode = false)).start()

        assertFalse(appStore.state.isPowerSavingModeActive)
    }

    @Test
    fun `GIVEN Power Saving Mode follows the OS WHEN power save mode turns on THEN it becomes active`() {
        settings.powerSavingModeAllowed = true
        settings.powerSavingModeAutoEnabled = true
        val provider = FakePowerManagerInfoProvider(powerSaveMode = false)
        feature(provider).start()

        provider.powerSaveMode = true
        sendPowerSaveModeChanged()

        assertTrue(appStore.state.isPowerSavingModeActive)
    }

    @Test
    fun `GIVEN the app is started WHEN the manual preference is turned on THEN Power Saving Mode becomes active`() {
        settings.powerSavingModeAllowed = true
        feature(FakePowerManagerInfoProvider(powerSaveMode = false)).start()

        settings.powerSavingModeManuallyEnabled = true

        assertTrue(appStore.state.isPowerSavingModeActive)
    }

    @Test
    fun `GIVEN Power Saving Mode is active WHEN the manual preference is turned off THEN it becomes inactive`() {
        settings.powerSavingModeAllowed = true
        settings.powerSavingModeManuallyEnabled = true
        feature(FakePowerManagerInfoProvider(powerSaveMode = false)).start()

        settings.powerSavingModeManuallyEnabled = false

        assertFalse(appStore.state.isPowerSavingModeActive)
    }

    @Test
    fun `GIVEN Power Saving Mode is enabled manually but not allowed WHEN the app starts THEN it is not active`() {
        settings.powerSavingModeAllowed = false
        settings.powerSavingModeManuallyEnabled = true

        feature(FakePowerManagerInfoProvider(powerSaveMode = false)).start()

        assertFalse(appStore.state.isPowerSavingModeActive)
    }

    @Test
    fun `GIVEN Power Saving Mode is enabled manually but not allowed WHEN it becomes allowed THEN it becomes active`() {
        settings.powerSavingModeAllowed = false
        settings.powerSavingModeManuallyEnabled = true
        feature(FakePowerManagerInfoProvider(powerSaveMode = false)).start()
        assertFalse(appStore.state.isPowerSavingModeActive)

        settings.powerSavingModeAllowed = true

        assertTrue(appStore.state.isPowerSavingModeActive)
    }

    @Test
    fun `GIVEN the low-power trigger is off WHEN power save mode is on THEN Power Saving Mode is not active`() {
        settings.powerSavingModeAllowed = true
        settings.powerSavingModeAutoEnabled = true
        settings.powerSavingModeBatteryTriggerEnabled = true
        settings.powerSavingModeLowPowerTriggerEnabled = false
        setBattery(level = 80)

        feature(FakePowerManagerInfoProvider(powerSaveMode = true)).start()

        assertFalse(appStore.state.isPowerSavingModeActive)
    }

    @Test
    fun `GIVEN both triggers are on WHEN only the low-power trigger is detected THEN it is active`() {
        enableBatteryTrigger(threshold = 30)
        setBattery(level = 80)

        feature(FakePowerManagerInfoProvider(powerSaveMode = true)).start()

        assertTrue(appStore.state.isPowerSavingModeActive)
    }

    @Test
    fun `GIVEN the battery trigger is on WHEN the battery is at the threshold and unplugged THEN it is active`() {
        enableBatteryTrigger(threshold = 30)
        setBattery(level = 30)

        feature(FakePowerManagerInfoProvider()).start()

        assertTrue(appStore.state.isPowerSavingModeActive)
    }

    @Test
    fun `GIVEN the battery trigger is on WHEN the battery is above the threshold THEN it is not active`() {
        enableBatteryTrigger(threshold = 30)
        setBattery(level = 31)

        feature(FakePowerManagerInfoProvider()).start()

        assertFalse(appStore.state.isPowerSavingModeActive)
    }

    @Test
    fun `GIVEN the battery trigger is on WHEN the battery is below the threshold but plugged in THEN it is not active`() {
        enableBatteryTrigger(threshold = 30)
        setBattery(level = 10, pluggedIn = true)

        feature(FakePowerManagerInfoProvider()).start()

        assertFalse(appStore.state.isPowerSavingModeActive)
    }

    @Test
    fun `GIVEN the battery trigger is on WHEN the battery level is unknown THEN it is not active`() {
        enableBatteryTrigger(threshold = 30)
        setBattery(level = null)

        feature(FakePowerManagerInfoProvider()).start()

        assertFalse(appStore.state.isPowerSavingModeActive)
    }

    @Test
    fun `GIVEN the battery trigger is off WHEN the battery is below the threshold THEN it is not monitored or active`() {
        enableBatteryTrigger(threshold = 30)
        settings.powerSavingModeBatteryTriggerEnabled = false
        setBattery(level = 10)

        val feature = feature(FakePowerManagerInfoProvider())
        feature.start()

        assertFalse(feature.isBatteryReceiverRegistered)
        assertFalse(appStore.state.isPowerSavingModeActive)
    }

    @Test
    fun `GIVEN it is not automatic WHEN the battery is below the threshold THEN it is not monitored or active`() {
        enableBatteryTrigger(threshold = 30)
        settings.powerSavingModeAutoEnabled = false
        setBattery(level = 10)

        val feature = feature(FakePowerManagerInfoProvider())
        feature.start()

        assertFalse(feature.isBatteryReceiverRegistered)
        assertFalse(appStore.state.isPowerSavingModeActive)
    }

    @Test
    fun `GIVEN the battery trigger is on WHEN the battery drops to the threshold THEN it becomes active`() {
        enableBatteryTrigger(threshold = 30)
        setBattery(level = 50)
        feature(FakePowerManagerInfoProvider()).start()
        assertFalse(appStore.state.isPowerSavingModeActive)

        setBattery(level = 30)

        assertTrue(appStore.state.isPowerSavingModeActive)
    }

    @Test
    fun `GIVEN it is active from the battery trigger WHEN the device is plugged in THEN it becomes inactive`() {
        enableBatteryTrigger(threshold = 30)
        setBattery(level = 10)
        feature(FakePowerManagerInfoProvider()).start()
        assertTrue(appStore.state.isPowerSavingModeActive)

        setBattery(level = 10, pluggedIn = true)

        assertFalse(appStore.state.isPowerSavingModeActive)
    }

    @Test
    fun `GIVEN the battery trigger is on WHEN the threshold is raised above the battery level THEN it becomes active`() {
        enableBatteryTrigger(threshold = 10)
        setBattery(level = 25)
        feature(FakePowerManagerInfoProvider()).start()
        assertFalse(appStore.state.isPowerSavingModeActive)

        settings.powerSavingModeBatteryThreshold = 30

        assertTrue(appStore.state.isPowerSavingModeActive)
    }

    @Test
    fun `GIVEN the battery is below the threshold WHEN the battery trigger is turned on THEN it is monitored and active`() {
        enableBatteryTrigger(threshold = 30)
        settings.powerSavingModeBatteryTriggerEnabled = false
        setBattery(level = 10)
        val feature = feature(FakePowerManagerInfoProvider())
        feature.start()
        assertFalse(appStore.state.isPowerSavingModeActive)

        settings.powerSavingModeBatteryTriggerEnabled = true

        assertTrue(feature.isBatteryReceiverRegistered)
        assertTrue(appStore.state.isPowerSavingModeActive)
    }

    @Test
    fun `GIVEN it is active from the battery trigger WHEN the trigger is turned off THEN it is no longer monitored or active`() {
        enableBatteryTrigger(threshold = 30)
        setBattery(level = 10)
        val feature = feature(FakePowerManagerInfoProvider())
        feature.start()
        assertTrue(feature.isBatteryReceiverRegistered)
        assertTrue(appStore.state.isPowerSavingModeActive)

        settings.powerSavingModeBatteryTriggerEnabled = false

        assertFalse(feature.isBatteryReceiverRegistered)
        assertFalse(appStore.state.isPowerSavingModeActive)
    }

    @Test
    fun `GIVEN the battery is monitored WHEN the app stops THEN battery changes are no longer observed`() {
        enableBatteryTrigger(threshold = 30)
        setBattery(level = 50)
        val feature = feature(FakePowerManagerInfoProvider())
        feature.start()
        assertTrue(feature.isBatteryReceiverRegistered)

        feature.stop()
        setBattery(level = 10)

        assertFalse(feature.isBatteryReceiverRegistered)
        assertFalse(appStore.state.isPowerSavingModeActive)
    }
}
