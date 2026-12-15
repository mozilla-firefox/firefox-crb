/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

package org.mozilla.fenix.shortcut

import android.content.Intent
import android.content.Intent.FLAG_ACTIVITY_CLEAR_TASK
import android.content.Intent.FLAG_ACTIVITY_NEW_TASK
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.mozilla.fenix.HomeActivity
import org.robolectric.RobolectricTestRunner

@RunWith(RobolectricTestRunner::class)
class AppIconShortcutIntentProcessorTest {

    private val processor = AppIconShortcutIntentProcessor()

    @Test
    fun `GIVEN an intent with another action WHEN it is processed THEN it is not handled`() {
        val intent = Intent("test-action")

        assertFalse(processor.process(intent))
        assertFalse(intent.hasExtra(HomeActivity.OPEN_APP_ICON_SETTINGS))
    }

    @Test
    fun `GIVEN an app icon shortcut intent WHEN it is processed THEN it adds the extra and task flags`() {
        val intent = Intent(AppIconShortcutIntentProcessor.ACTION_OPEN_APP_ICON_SETTINGS)

        assertTrue(processor.process(intent))
        assertTrue(intent.getBooleanExtra(HomeActivity.OPEN_APP_ICON_SETTINGS, false))
        assertEquals(FLAG_ACTIVITY_NEW_TASK or FLAG_ACTIVITY_CLEAR_TASK, intent.flags)
    }
}
