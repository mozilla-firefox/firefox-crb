/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

package org.mozilla.fenix.components.toolbar.gestures

import android.app.Activity
import android.graphics.PointF
import android.graphics.Rect
import android.view.View
import io.mockk.mockk
import io.mockk.verify
import mozilla.components.browser.state.state.BrowserState
import mozilla.components.browser.state.state.createTab
import mozilla.components.browser.state.store.BrowserStore
import mozilla.components.support.test.robolectric.testContext
import org.junit.Test
import org.junit.runner.RunWith
import org.mozilla.fenix.browser.TabPreview
import org.robolectric.RobolectricTestRunner
import org.robolectric.Robolectric

@RunWith(RobolectricTestRunner::class)
class ToolbarHorizontalGesturesHandlerTest {
    private val tabPreview: TabPreview = mockk(relaxed = true)
    private var closedGroupTabIds = emptySet<String>()

    private fun swipe(selectedTabId: String, toLeft: Boolean) {
        val handler =
            ToolbarHorizontalGesturesHandler(
                activity = Robolectric.buildActivity(Activity::class.java).setup().get(),
                contentLayout = View(testContext),
                tabPreview = tabPreview,
                toolbarLayoutRect = { Rect(0, 0, 1000, 100) },
                store =
                    BrowserStore(
                        BrowserState(
                            tabs = listOf("a", "b", "c").map { createTab("https://$it.com", id = it) },
                            selectedTabId = selectedTabId,
                        )
                    ),
                selectTabUseCase = mockk(relaxed = true),
                onSwipeStarted = {},
                closedGroupTabIds = { closedGroupTabIds },
            )

        handler.onSwipeStarted(PointF(500f, 50f), PointF(if (toLeft) 0f else 1000f, 50f))
    }

    private fun verifyPreviewed(tabId: String?) {
        if (tabId == null) {
            verify(exactly = 0) { tabPreview.loadDestinationPreview(any()) }
        } else {
            verify(exactly = 1) { tabPreview.loadDestinationPreview(match { it.id == tabId }) }
        }
    }

    @Test
    fun `GIVEN no closed group tabs WHEN swiping left THEN the next tab is previewed`() {
        swipe(selectedTabId = "a", toLeft = true)

        verifyPreviewed("b")
    }

    @Test
    fun `GIVEN the next tab is in a closed group WHEN swiping left THEN it is skipped`() {
        closedGroupTabIds = setOf("b")

        swipe(selectedTabId = "a", toLeft = true)

        verifyPreviewed("c")
    }

    @Test
    fun `GIVEN the previous tab is in a closed group WHEN swiping right THEN it is skipped`() {
        closedGroupTabIds = setOf("b")

        swipe(selectedTabId = "c", toLeft = false)

        verifyPreviewed("a")
    }

    @Test
    fun `GIVEN all following tabs are in closed groups WHEN swiping left THEN no tab is previewed`() {
        closedGroupTabIds = setOf("b", "c")

        swipe(selectedTabId = "a", toLeft = true)

        verifyPreviewed(null)
    }

    @Test
    fun `GIVEN the selected tab is in a closed group WHEN swiping THEN no tab is previewed`() {
        closedGroupTabIds = setOf("b")

        swipe(selectedTabId = "b", toLeft = true)

        verifyPreviewed(null)
    }
}
