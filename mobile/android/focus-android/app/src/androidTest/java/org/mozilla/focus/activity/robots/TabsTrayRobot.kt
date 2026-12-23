/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

package org.mozilla.focus.activity.robots

import androidx.test.uiautomator.UiObject
import androidx.test.uiautomator.UiSelector
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.mozilla.focus.helpers.TestHelper.mDevice
import org.mozilla.focus.helpers.TestHelper.packageName
import org.mozilla.focus.helpers.TestHelper.waitingTime
import org.mozilla.focus.helpers.TestHelper.waitingTimeShort
import org.mozilla.focus.session.ui.TabsPopupTestTags

class TabsTrayRobot {
    fun verifyTabsOrder(vararg tabTitle: String) {
        for (tab in tabTitle.indices) {
            assertTrue(
                mDevice
                    .findObject(
                        UiSelector()
                            .resourceId(TabsPopupTestTags.SESSION_ITEM)
                            .instance(tab)
                            .childSelector(UiSelector().textContains(tabTitle[tab]))
                    )
                    .waitForExists(waitingTime)
            )
        }
    }

    fun verifyCloseTabButton(tabTitle: String) = assertTrue(closeTabButton(tabTitle).waitForExists(waitingTime))

    fun verifyTheAddNewTabButtonIsDisplayed() {
        assertTrue(addNewTabButton().waitForExists(waitingTime))
    }

    fun verifyTheCloseOtherTabsButtonIsDisplayed() {
        assertTrue(closeOtherTabsButton().waitForExists(waitingTime))
    }

    fun verifyTheCloseOtherTabsButtonIsNotDisplayed() {
        assertTrue(addNewTabButton().waitForExists(waitingTime))
        assertFalse(closeOtherTabsButton().exists())
    }

    class Transition {
        fun selectTab(tabTitle: String, interact: BrowserRobot.() -> Unit): BrowserRobot.Transition {
            tabTitle(tabTitle).also { it.waitForExists(waitingTime) }.click()

            BrowserRobot().interact()
            return BrowserRobot.Transition()
        }

        fun closeTab(tabTitle: String, interact: BrowserRobot.() -> Unit): BrowserRobot.Transition {
            closeTabButton(tabTitle).click()
            // waiting for the tab to be completely gone before trying other actions on the toolbar
            mDevice
                .findObject(
                    UiSelector().resourceId("$packageName:id/mozac_browser_toolbar_url_view").textContains(tabTitle)
                )
                .waitUntilGone(waitingTimeShort)

            BrowserRobot().interact()
            return BrowserRobot.Transition()
        }

        fun clickTheAddNewTabButton(interact: BrowserRobot.() -> Unit): BrowserRobot.Transition {
            addNewTabButton().also { it.waitForExists(waitingTime) }.click()

            BrowserRobot().interact()
            return BrowserRobot.Transition()
        }
    }
}

private fun tabTitle(tabTitle: String): UiObject =
    mDevice.findObject(
        UiSelector().resourceId(TabsPopupTestTags.SESSION_ITEM).childSelector(UiSelector().textContains(tabTitle))
    )

private fun closeTabButton(tabTitle: String): UiObject {
    val title = tabTitle(tabTitle)
    title.waitForExists(waitingTime)
    return title.getFromParent(UiSelector().resourceId(TabsPopupTestTags.CLOSE_BUTTON))
}

private fun addNewTabButton(): UiObject = mDevice.findObject(UiSelector().resourceId(TabsPopupTestTags.ADD_NEW_TAB))

private fun closeOtherTabsButton(): UiObject =
    mDevice.findObject(UiSelector().resourceId(TabsPopupTestTags.CLOSE_OTHER_TABS))
