/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

package org.mozilla.fenix.ui.efficiency.tests

import org.junit.Test
import org.mozilla.fenix.R
import org.mozilla.fenix.customannotations.SmokeTest
import org.mozilla.fenix.helpers.AppAndSystemHelper.isDefaultPinnedShortcutsOnHomepage
import org.mozilla.fenix.helpers.Constants.defaultPinnedShortcutTitles
import org.mozilla.fenix.helpers.DataGenerationHelper.getSponsoredShortcutTitle
import org.mozilla.fenix.helpers.DataGenerationHelper.getStringResource
import org.mozilla.fenix.helpers.TestAssetHelper.waitingTimeLong
import org.mozilla.fenix.ui.efficiency.helpers.BaseTest
import org.mozilla.fenix.ui.efficiency.selectors.HomeSelectors
import org.mozilla.fenix.ui.efficiency.selectors.SettingsHomepageSelectors.SPONSORED_SHORTCUTS_CHECKBOX

class SponsoredShortcutsTest : BaseTest() {

    // TestRail link: https://mozilla.testrail.io/index.php?/cases/view/1729331
    // Expected for en-us defaults
    @SmokeTest
    @Test
    fun verifySponsoredShortcutsListTest() {
        val sponsoredShortcut = HomeSelectors.TOP_SITE_ITEM(getStringResource(R.string.top_sites_sponsored_label))

        on.home
            .navigateToPage()
            .mozVerify(HomeSelectors.TOP_SITES_LIST_COMPOSE, timeout = waitingTimeLong)
            .mozVerify(sponsoredShortcut, timeout = waitingTimeLong)
        listOf(getSponsoredShortcutTitle(1), getSponsoredShortcutTitle(2)).forEach {
            on.home.mozVerify(HomeSelectors.TOP_SITE_ITEM(it))
        }
        if (isDefaultPinnedShortcutsOnHomepage()) {
            defaultPinnedShortcutTitles.forEach { on.home.mozVerify(HomeSelectors.TOP_SITE_ITEM(it)) }
        }
        on.home.mozVerify(HomeSelectors.ADD_SHORTCUT_BUTTON_WITH_TITLE)

        on.settingsHomepage
            .navigateToPage()
            .mozVerifyOptionCheckBoxIsChecked(SPONSORED_SHORTCUTS_CHECKBOX)
            .mozClick(SPONSORED_SHORTCUTS_CHECKBOX)
            .mozVerifyOptionCheckBoxIsNotChecked(SPONSORED_SHORTCUTS_CHECKBOX)

        on.home.navigateToPage().mozWaitUntilAbsent(sponsoredShortcut)
        if (isDefaultPinnedShortcutsOnHomepage()) {
            on.home.mozVerify(HomeSelectors.ADD_SHORTCUT_BUTTON_WITH_TITLE)
        }
    }
}
