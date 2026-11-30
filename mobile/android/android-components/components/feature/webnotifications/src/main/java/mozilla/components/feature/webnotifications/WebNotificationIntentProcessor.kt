/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

package mozilla.components.feature.webnotifications

import android.content.Intent
import android.os.Parcelable
import mozilla.components.concept.engine.Engine
import mozilla.components.feature.intent.processing.IntentProcessor
import mozilla.components.support.utils.ext.getParcelableCompat

/**
 * Intent processor that tries matching a web notification and delegating a click interaction with it.
 *
 * @param engine The engine that handles the click.
 * @param launchProcessor If set, must also process the intent (e.g. to open an installed web app) for the click to be
 *   handled by this processor. Otherwise this processor does not handle the click, so register another
 *   [WebNotificationIntentProcessor] without a [launchProcessor] as a fallback.
 */
class WebNotificationIntentProcessor(
    private val engine: Engine,
    private val launchProcessor: IntentProcessor? = null,
) : IntentProcessor {
    // Notifications shown by older versions carry the action name in `Intent.action` and have no extra.
    private fun getAction(intent: Intent) =
        if (intent.hasExtra(NativeNotificationBridge.EXTRA_ON_CLICK_ACTION)) {
            intent.getStringExtra(NativeNotificationBridge.EXTRA_ON_CLICK_ACTION)
        } else {
            intent.action
        }

    /**
     * Processes an incoming intent expected to contain information about a web notification. If such information is
     * available this will inform the web notification about it being clicked.
     */
    override fun process(intent: Intent): Boolean {
        @Suppress("MoveVariableDeclarationIntoWhen")
        val engineNotification =
            intent.extras?.getParcelableCompat(NativeNotificationBridge.EXTRA_ON_CLICK, Parcelable::class.java)

        return when (engineNotification) {
            null -> false
            else -> {
                if (launchProcessor?.process(intent) == false) {
                    false
                } else {
                    engine.handleWebNotificationClick(engineNotification, getAction(intent))
                    true
                }
            }
        }
    }
}
