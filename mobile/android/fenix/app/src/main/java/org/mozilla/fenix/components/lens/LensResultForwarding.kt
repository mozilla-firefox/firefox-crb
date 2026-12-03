/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

package org.mozilla.fenix.components.lens

import android.app.Activity
import android.content.Intent
import mozilla.components.feature.intent.ext.sanitize
import org.mozilla.fenix.HomeActivity
import org.mozilla.fenix.IntentReceiverActivity

/**
 * Hands [urlOrSearchTerm] to the browser through [IntentReceiverActivity], where
 * [org.mozilla.fenix.home.intent.LensResultIntentProcessor] loads it. Used by the standalone Lens activities, which run
 * outside the browser task and so cannot reach the tabs use cases directly.
 */
internal fun Activity.forwardLensResultToBrowser(urlOrSearchTerm: String) {
    val intent =
        Intent(this, IntentReceiverActivity::class.java).apply {
            putExtra(HomeActivity.OPEN_TO_BROWSER_AND_LOAD, true)
            putExtra(HomeActivity.LENS_RESULT_URL, urlOrSearchTerm)
        }
    startActivity(intent.sanitize())
}
