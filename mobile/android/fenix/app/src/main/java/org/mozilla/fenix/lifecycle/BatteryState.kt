/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

package org.mozilla.fenix.lifecycle

import android.content.Intent
import android.os.BatteryManager

/**
 * The device battery state carried by an [Intent.ACTION_BATTERY_CHANGED] broadcast.
 *
 * @property level The remaining battery capacity, in percent.
 * @property isPluggedIn Whether the device is connected to a power source, whether or not it is charging.
 */
internal data class BatteryState(val level: Int, val isPluggedIn: Boolean) {
    companion object {
        private const val PERCENT = 100

        /** Returns the [BatteryState] carried by [intent], or `null` if it does not report a valid battery level. */
        fun fromIntent(intent: Intent?): BatteryState? {
            if (intent == null) return null
            val level = intent.getIntExtra(BatteryManager.EXTRA_LEVEL, -1)
            val scale = intent.getIntExtra(BatteryManager.EXTRA_SCALE, -1)
            if (level < 0 || scale <= 0 || level > scale) return null

            return BatteryState(
                level = level * PERCENT / scale,
                isPluggedIn = intent.getIntExtra(BatteryManager.EXTRA_PLUGGED, 0) != 0,
            )
        }
    }
}
