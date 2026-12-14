/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

package org.mozilla.fenix.ui.efficiency.core

import android.view.ViewGroup
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.size
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.platform.ComposeView
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.test.assertIsNotDisplayed
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.unit.dp
import androidx.test.ext.junit.runners.AndroidJUnit4
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.mozilla.fenix.ui.efficiency.helpers.BasePage
import org.mozilla.fenix.ui.efficiency.helpers.BaseTest
import org.mozilla.fenix.ui.efficiency.helpers.Selector
import org.mozilla.fenix.ui.efficiency.helpers.SelectorContainer
import org.mozilla.fenix.ui.efficiency.helpers.SelectorStrategy

@RunWith(AndroidJUnit4::class)
class ComposeLongPressContractTest : BaseTest() {
    @Test
    fun pollingWaitsForADisplayedLongPressTarget() {
        val hiddenTag = "hidden-bookmark"
        val displayedTag = "displayed-bookmark"
        var longPressed = false
        val content = composeRule.runOnUiThread {
            val activity = composeRule.activity
            ComposeView(activity).apply {
                setContent {
                    Column {
                        Box(Modifier.size(64.dp).clipToBounds()) {
                            Box(Modifier.offset(y = 128.dp).size(48.dp).testTag(hiddenTag))
                        }
                        Box(
                            Modifier.size(64.dp)
                                .testTag(displayedTag)
                                .combinedClickable(onClick = {}, onLongClick = { longPressed = true })
                        )
                    }
                }
                activity.addContentView(
                    this,
                    ViewGroup.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT),
                )
            }
        }

        try {
            val hiddenNode = composeRule.onNodeWithTag(hiddenTag).assertIsNotDisplayed()
            val displayedNode = composeRule.onNodeWithTag(displayedTag)
            var lookups = 0
            val page =
                object : BasePage(composeRule) {
                    override val pageName = "ComposeLongPressContractPage"
                    override val selectorCatalog = object : SelectorContainer {}

                    override fun locate(selector: Selector, applyPreconditions: Boolean): ElementResolution {
                        val node = if (lookups++ == 0) hiddenNode else displayedNode
                        return ElementResolution.Found(ComposeUiElement(node))
                    }
                }

            page.mozLongClick(
                Selector(SelectorStrategy.COMPOSE_BY_TAG, displayedTag, description = "Bookmark"),
                WaitPolicy.Poll(timeout = 5_000, interval = 50),
            )

            composeRule.runOnIdle { assertTrue(longPressed) }
        } finally {
            composeRule.runOnUiThread { (content.parent as ViewGroup).removeView(content) }
        }
    }
}
