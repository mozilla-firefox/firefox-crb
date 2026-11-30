/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

package org.mozilla.fenix.components

import android.content.Intent
import androidx.core.net.toUri
import mozilla.components.concept.engine.webnotifications.WebNotification
import mozilla.components.feature.pwa.ManifestStorage
import mozilla.components.feature.pwa.intent.WebAppIntentProcessor
import mozilla.components.support.ktx.kotlin.getOrigin
import mozilla.components.support.ktx.kotlin.stripDefaultPort

/**
 * Provides the intent template that opens the recently used installed web app owning a [WebNotification], so that
 * tapping the notification brings that web app to the foreground.
 */
class WebAppNotificationLaunchIntentProvider(private val storage: ManifestStorage) {
    /** Returns the intent template for [notification], or null if no recently used web app owns it. */
    suspend operator fun invoke(notification: WebNotification): Intent? {
        if (notification.privateBrowsing) return null

        val sourceUrl = notification.sourceUrl ?: return null
        val candidates = listOfNotNull(sourceUrl, sourceUrl.getOrigin()?.stripDefaultPort()?.let { "$it/" })
        val url = candidates.firstOrNull { storage.hasRecentManifest(it) } ?: return null
        val manifest = storage.loadManifestsByScope(url).firstOrNull() ?: return null

        return Intent(WebAppIntentProcessor.ACTION_VIEW_PWA, manifest.startUrl.toUri())
    }
}
