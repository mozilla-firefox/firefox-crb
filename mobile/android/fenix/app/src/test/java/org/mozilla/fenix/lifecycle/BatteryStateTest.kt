/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

package org.mozilla.fenix.lifecycle

import android.content.Intent
import android.os.BatteryManager
import androidx.test.ext.junit.runners.AndroidJUnit4
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test
import org.junit.runner.RunWith

@RunWith(AndroidJUnit4::class)
class BatteryStateTest {

    private fun batteryIntent(level: Int? = null, scale: Int? = null, plugged: Int? = null, status: Int? = null) =
        Intent(Intent.ACTION_BATTERY_CHANGED).apply {
            level?.let { putExtra(BatteryManager.EXTRA_LEVEL, it) }
            scale?.let { putExtra(BatteryManager.EXTRA_SCALE, it) }
            plugged?.let { putExtra(BatteryManager.EXTRA_PLUGGED, it) }
            status?.let { putExtra(BatteryManager.EXTRA_STATUS, it) }
        }

    @Test
    fun `GIVEN no intent WHEN it is parsed THEN the state is unknown`() {
        assertNull(BatteryState.fromIntent(null))
    }

    @Test
    fun `GIVEN an intent with a missing or invalid level WHEN it is parsed THEN the state is unknown`() {
        assertNull(BatteryState.fromIntent(batteryIntent(scale = 100)))
        assertNull(BatteryState.fromIntent(batteryIntent(level = 50)))
        assertNull(BatteryState.fromIntent(batteryIntent(level = 50, scale = 0)))
        assertNull(BatteryState.fromIntent(batteryIntent(level = 101, scale = 100)))
    }

    @Test
    fun `GIVEN an intent with a non-percent scale WHEN it is parsed THEN the level is converted to percent`() {
        val state = BatteryState.fromIntent(batteryIntent(level = 5, scale = 50))

        assertEquals(BatteryState(level = 10, isPluggedIn = false), state)
    }

    @Test
    fun `GIVEN a plugged in device that is not charging WHEN it is parsed THEN the device is plugged in`() {
        val intent =
            batteryIntent(
                level = 10,
                scale = 100,
                plugged = BatteryManager.BATTERY_PLUGGED_AC,
                status = BatteryManager.BATTERY_STATUS_NOT_CHARGING,
            )

        assertEquals(BatteryState(level = 10, isPluggedIn = true), BatteryState.fromIntent(intent))
    }

    @Test
    fun `GIVEN an unplugged device that reports full WHEN it is parsed THEN the device is not plugged in`() {
        val intent = batteryIntent(level = 100, scale = 100, plugged = 0, status = BatteryManager.BATTERY_STATUS_FULL)

        assertEquals(BatteryState(level = 100, isPluggedIn = false), BatteryState.fromIntent(intent))
    }
}
