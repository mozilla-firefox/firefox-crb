/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

package org.mozilla.fenix.shortcut

import android.content.Intent
import android.content.Intent.FLAG_ACTIVITY_CLEAR_TASK
import android.content.Intent.FLAG_ACTIVITY_NEW_TASK
import mozilla.components.feature.intent.processing.IntentProcessor
import mozilla.components.support.utils.SafeIntent
import org.mozilla.fenix.HomeActivity

/** Intent processor that will handle intents for the app icon shortcut */
class AppIconShortcutIntentProcessor : IntentProcessor {

    override fun process(intent: Intent): Boolean {
        val safeIntent = SafeIntent(intent)

        if (!safeIntent.action.equals(ACTION_OPEN_APP_ICON_SETTINGS)) {
            return false
        }

        intent.putExtra(HomeActivity.OPEN_APP_ICON_SETTINGS, true)
        intent.flags = intent.flags or FLAG_ACTIVITY_NEW_TASK or FLAG_ACTIVITY_CLEAR_TASK
        return true
    }

    companion object {
        const val ACTION_OPEN_APP_ICON_SETTINGS = "org.mozilla.fenix.OPEN_APP_ICON_SETTINGS"
    }
}
