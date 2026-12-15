/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

package org.mozilla.fenix.ui.efficiency.tests

import org.junit.After
import org.junit.Before
import org.junit.Test
import org.mozilla.fenix.customannotations.SmokeTest
import org.mozilla.fenix.ext.components
import org.mozilla.fenix.helpers.TestHelper.appContext
import org.mozilla.fenix.ui.efficiency.helpers.BaseTest
import org.mozilla.fenix.ui.efficiency.selectors.BrowserPageSelectors

/**
 * Verifies the "Check Archived Version" (Wayback Machine) button shows on the "Address Not Found" error page.
 *
 * Uses a reserved `.invalid` host (RFC 6761): always NXDOMAIN -> ERROR_UNKNOWN_HOST, no real dead domain needed. Must
 * run online, else improveErrorType() downgrades it to "no internet" (the harness connects the device by default).
 *
 * Only button presence is checked; the click-driven archive.org flows can't be stubbed here and are covered by
 * AppRequestInterceptorTest.
 */
class WaybackMachineErrorPageTest : BaseTest() {

    private val addressNotFoundUrl = "https://firefox-wayback-test.invalid/"

    @Before
    fun enableArchivedVersionButton() {
        appContext.components.settings.isWaybackMachineEnabled = true
    }

    @After
    fun disableArchivedVersionButton() {
        appContext.components.settings.isWaybackMachineEnabled = false
    }

    // TestRail link: https://mozilla.testrail.io/index.php?/cases/view/4562723
    @SmokeTest
    @Test
    fun verifyAddressNotFoundErrorPageTest() {
        on.browserPage
            .navigateToPage(addressNotFoundUrl)
            .mozVerify(BrowserPageSelectors.ADDRESS_NOT_FOUND_ERROR_TITLE)
            .mozVerifyElementsByGroup(BrowserPageSelectors.Group.ARCHIVE_ERROR_PAGE)
            .mozClick(BrowserPageSelectors.ERROR_TRY_AGAIN_BUTTON)
            .mozVerifyElementsByGroup(BrowserPageSelectors.Group.ARCHIVE_ERROR_PAGE)
    }
}
