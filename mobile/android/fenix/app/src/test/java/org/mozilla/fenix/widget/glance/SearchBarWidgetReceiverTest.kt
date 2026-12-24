/*
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */

package org.mozilla.fenix.widget.glance

import android.content.Intent
import kotlin.test.assertContains
import mozilla.components.support.test.robolectric.testContext
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

@RunWith(RobolectricTestRunner::class)
class SearchBarWidgetReceiverTest {

    @Test
    fun `GIVEN the app manifest WHEN the system locale changes THEN every seach bar widget receiver is notified`() {
        val intent = Intent(Intent.ACTION_LOCALE_CHANGED).setPackage(testContext.packageName)

        val notifiedReceivers =
            testContext.packageManager.queryBroadcastReceivers(intent, 0).map { it.activityInfo.name }

        assertContains(notifiedReceivers, SearchBarWidgetReceiver::class.java.name)
        assertContains(notifiedReceivers, SearchBarWithLensWidgetReceiver::class.java.name)
        assertContains(notifiedReceivers, CompactSearchBarWidgetReceiver::class.java.name)
    }
}
