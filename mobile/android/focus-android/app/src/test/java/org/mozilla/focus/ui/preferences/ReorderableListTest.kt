/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

package org.mozilla.focus.ui.preferences

import androidx.compose.foundation.layout.height
import androidx.compose.material3.Text
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.test.SemanticsNodeInteraction
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertIsOff
import androidx.compose.ui.test.assertIsOn
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.unit.dp
import mozilla.components.support.test.robolectric.testContext
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.mozilla.focus.R
import org.mozilla.focus.TestFocusApplication
import org.mozilla.focus.ui.theme.FocusTheme
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(application = TestFocusApplication::class, qualifiers = "en")
class ReorderableListTest {

    @get:Rule val composeTestRule = createComposeRule()

    private val items = listOf("a.org", "b.org", "c.org").map { ReorderableListItem(key = it, text = it) }
    private val reorders = mutableListOf<List<String>>()
    private val selectionChanges = mutableListOf<Pair<String, Boolean>>()

    private fun setContent(
        mode: ReorderableListMode = ReorderableListMode.Reorder,
        reorderEnabled: Boolean = true,
        withFooter: Boolean = false,
    ) {
        composeTestRule.setContent {
            FocusTheme {
                ReorderableList(
                    items = items,
                    mode = mode,
                    onReorder = { reorders.add(it) },
                    onSelectionChange = { key, selected -> selectionChanges.add(key to selected) },
                    modifier = Modifier.height(400.dp),
                    reorderEnabled = reorderEnabled,
                    footer = if (withFooter) ({ Text(FOOTER) }) else null,
                )
            }
        }
    }

    private fun handles() = composeTestRule.onAllNodesWithTag(ReorderableListTestTags.HANDLE, useUnmergedTree = true)

    private fun SemanticsNodeInteraction.customActionLabels(): List<String> =
        fetchSemanticsNode().config.getOrElse(SemanticsActions.CustomActions) { emptyList() }.map { it.label }

    private fun SemanticsNodeInteraction.performCustomAction(label: String) {
        val action = fetchSemanticsNode().config[SemanticsActions.CustomActions].first { it.label == label }
        composeTestRule.runOnIdle { action.action() }
    }

    private fun dragHandle(index: Int, rows: Float) {
        handles()[index].performTouchInput {
            down(center)
            moveBy(Offset(0f, viewConfiguration.touchSlop + 1f))
        }
        val step = 8.dp
        val steps = (rows * ROW_HEIGHT.value / step.value).toInt()
        repeat(steps) { handles()[index].performTouchInput { moveBy(Offset(0f, step.toPx())) } }
        handles()[index].performTouchInput { up() }
        composeTestRule.waitForIdle()
    }

    @Test
    fun `reorder mode shows each item with a handle`() {
        setContent()

        items.forEach { composeTestRule.onNodeWithText(it.text).assertIsDisplayed() }
        assertEquals(items.size, handles().fetchSemanticsNodes().size)
    }

    @Test
    fun `items have no handle when reordering is disabled or in select mode`() {
        setContent(reorderEnabled = false)

        assertTrue(handles().fetchSemanticsNodes().isEmpty())
        assertTrue(composeTestRule.onNodeWithText("a.org").customActionLabels().isEmpty())
    }

    @Test
    fun `select mode reflects and reports the checked items`() {
        setContent(mode = ReorderableListMode.Select(selectedKeys = setOf("b.org")))

        assertTrue(handles().fetchSemanticsNodes().isEmpty())
        composeTestRule.onNodeWithText("a.org").assertIsOff()
        composeTestRule.onNodeWithText("b.org").assertIsOn()

        composeTestRule.onNodeWithText("a.org").performClick()
        composeTestRule.onNodeWithText("b.org").performClick()

        assertEquals(listOf("a.org" to true, "b.org" to false), selectionChanges)
    }

    @Test
    fun `accessibility actions move items up and down`() {
        setContent()
        val moveUp = testContext.getString(R.string.preference_reorderable_list_move_up)
        val moveDown = testContext.getString(R.string.preference_reorderable_list_move_down)

        assertEquals(listOf(moveDown), composeTestRule.onNodeWithText("a.org").customActionLabels())
        assertEquals(listOf(moveUp, moveDown), composeTestRule.onNodeWithText("b.org").customActionLabels())
        assertEquals(listOf(moveUp), composeTestRule.onNodeWithText("c.org").customActionLabels())

        composeTestRule.onNodeWithText("a.org").performCustomAction(moveDown)
        composeTestRule.onNodeWithText("c.org").performCustomAction(moveUp)

        assertEquals(
            listOf(listOf("b.org", "a.org", "c.org"), listOf("b.org", "c.org", "a.org")),
            reorders,
        )
    }

    @Test
    fun `dragging a handle reorders the items once the user lets go`() {
        setContent()

        dragHandle(index = 0, rows = 1.5f)

        assertEquals(listOf(listOf("b.org", "a.org", "c.org")), reorders)
    }

    /** Drags the text of the first row down by two rows, away from its handle. */
    private fun dragFirstRowText() {
        composeTestRule.onNodeWithText("a.org", useUnmergedTree = true).performTouchInput {
            down(center)
            moveBy(Offset(0f, 2 * ROW_HEIGHT.toPx()))
            up()
        }
        composeTestRule.waitForIdle()
    }

    @Test
    fun `dragging a row outside its handle does not reorder the items`() {
        setContent()

        dragFirstRowText()

        assertTrue(reorders.isEmpty())
    }

    @Test
    fun `dragging a row does not reorder the items when reordering is disabled`() {
        setContent(reorderEnabled = false)

        dragFirstRowText()

        assertTrue(reorders.isEmpty())
    }

    @Test
    fun `dragging a row does not reorder the items in select mode`() {
        setContent(mode = ReorderableListMode.Select(selectedKeys = emptySet()))

        dragFirstRowText()

        assertTrue(reorders.isEmpty())
    }

    @Test
    fun `items cannot be moved past the footer`() {
        setContent(withFooter = true)

        composeTestRule.onNodeWithText(FOOTER).assertIsDisplayed()
        dragHandle(index = 2, rows = 2f)

        assertTrue(reorders.isEmpty())
    }

    private companion object {
        const val FOOTER = "Add custom URL"
        val ROW_HEIGHT = 48.dp
    }
}
