/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

@file:OptIn(ExperimentalAndroidComponentsApi::class)

package org.mozilla.fenix.ui.efficiency.helpers

import androidx.test.platform.app.InstrumentationRegistry
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import mozilla.components.ExperimentalAndroidComponentsApi
import mozilla.components.concept.engine.preferences.Branch
import mozilla.components.concept.engine.preferences.SetBrowserPreference
import org.mozilla.fenix.ext.components
import org.mozilla.fenix.helpers.TestAssetHelper.waitingTime
import org.mozilla.fenix.helpers.TestHelper.appContext

private const val TRACKING_TEST_ENTRIES_PREF = "urlclassifier.trackingTable.testEntries"
private const val CONTENT_CLASSIFIER_MIRROR_MODE_PREF = "privacy.trackingprotection.content.mirror.mode"
private const val DISABLE_URL_CLASSIFIER_PREF =
    "privacy.trackingprotection.urlclassifier.disable_for_channel_classifier"

/**
 * Blocks [hosts] as trackers through Gecko's `urlclassifier.trackingTable.testEntries`, which the URL classifier checks
 * before its lists, so they are blocked without waiting for any tracker lists to download. Nightly blocks with the
 * content classifier instead, which ignores that pref, so this also keeps blocking on the URL classifier.
 */
fun blockTrackersByHost(vararg hosts: String) {
    val prefs =
        listOf(
            SetBrowserPreference.setIntPref(CONTENT_CLASSIFIER_MIRROR_MODE_PREF, 0, Branch.USER),
            SetBrowserPreference.setBoolPref(DISABLE_URL_CLASSIFIER_PREF, false, Branch.USER),
            SetBrowserPreference.setStringPref(TRACKING_TEST_ENTRIES_PREF, hosts.joinToString(","), Branch.USER),
        )
    val latch = CountDownLatch(1)
    var results: Map<String, Boolean> = emptyMap()
    var error: Throwable? = null
    InstrumentationRegistry.getInstrumentation().runOnMainSync {
        appContext.components.core.engine.setBrowserPrefs(
            prefs,
            onSuccess = {
                results = it
                latch.countDown()
            },
            onError = {
                error = it
                latch.countDown()
            },
        )
    }
    check(latch.await(waitingTime, TimeUnit.MILLISECONDS)) { "Timed out setting the tracking protection prefs" }
    error?.let { throw AssertionError("Failed to set the tracking protection prefs", it) }
    val failed = prefs.map { it.pref }.filter { results[it] != true }
    check(failed.isEmpty()) { "Failed to set $failed" }
}
