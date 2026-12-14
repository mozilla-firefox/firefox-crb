/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

package org.mozilla.fenix.ui.efficiency.core

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.size
import androidx.compose.material3.Text
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.test.assertHasClickAction
import androidx.compose.ui.test.assertIsNotDisplayed
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.unit.dp
import androidx.test.ext.junit.runners.AndroidJUnit4
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.mozilla.fenix.ui.efficiency.helpers.Selector
import org.mozilla.fenix.ui.efficiency.helpers.SelectorStrategy

@RunWith(AndroidJUnit4::class)
class ComposeLocatorContractTest {
    @get:Rule val composeRule = createComposeRule()

    @Test
    fun hiddenUnmergedTextDoesNotHideTheClickableMergedMatch() {
        val label = "Bookmarks"
        var clicked = false
        composeRule.setContent {
            Box(Modifier.size(128.dp).clipToBounds().clickable { clicked = true }) {
                Text(label, Modifier.offset(y = 256.dp))
            }
        }
        composeRule.onNodeWithText(label, useUnmergedTree = true).assertIsNotDisplayed()

        val selector = Selector(SelectorStrategy.COMPOSE_BY_TEXT, label, description = label)
        val locator = STRATEGY_LOCATORS.getValue(selector.strategy)
        val node = checkNotNull(Resolvers.displayed(composeRule, locator, selector))
        val element = ComposeUiElement(node)

        assertTrue(ElementState.probe(element, ElementState.Trait.DISPLAYED))
        UiActions.click(element)
        composeRule.runOnIdle { assertTrue(clicked) }
    }

    @Test
    fun compoundLocatorKeepsBothConstraintsWhenFallingBackToTheMergedTree() {
        val label = "Bookmarks"
        val tag = "menu-item"
        var clicked = false
        composeRule.setContent {
            Column {
                Text("History", Modifier.testTag(tag))
                Text(label, Modifier.testTag("other-item"))
                Box(Modifier.size(64.dp).clipToBounds().testTag(tag).clickable { clicked = true }) {
                    Text(label, Modifier.offset(y = 128.dp).testTag(tag))
                }
            }
        }

        val selector = Selector(SelectorStrategy.COMPOSE_BY_TAG_AND_TEXT, tag, label, description = label)
        val locator = STRATEGY_LOCATORS.getValue(selector.strategy)
        val node = checkNotNull(Resolvers.displayed(composeRule, locator, selector))

        node.assertHasClickAction()
        UiActions.click(ComposeUiElement(node))
        composeRule.runOnIdle { assertTrue(clicked) }
    }
}
