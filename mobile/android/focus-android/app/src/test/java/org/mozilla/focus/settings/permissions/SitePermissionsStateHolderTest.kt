/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

package org.mozilla.focus.settings.permissions

import mozilla.components.support.test.robolectric.testContext
import org.junit.Assert.assertEquals
import org.junit.Test
import org.junit.runner.RunWith
import org.mozilla.focus.TestFocusApplication
import org.mozilla.focus.settings.permissions.permissionoptions.SitePermission
import org.mozilla.focus.settings.permissions.permissionoptions.SitePermissionOptionsStorage
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(application = TestFocusApplication::class)
class SitePermissionsStateHolderTest {

    @Test
    fun `WHEN an option is selected on the options page of a permission THEN refresh shows it`() {
        val storage = SitePermissionOptionsStorage(testContext)
        val stateHolder = SitePermissionsStateHolder(storage)
        val option = AutoplayOption.AllowAudioVideo()

        storage.saveCurrentSitePermissionOptionInSharePref(option, SitePermission.AUTOPLAY)
        stateHolder.refresh()

        assertEquals(testContext.getString(option.titleId), stateHolder.state.autoplaySummary)
    }
}
