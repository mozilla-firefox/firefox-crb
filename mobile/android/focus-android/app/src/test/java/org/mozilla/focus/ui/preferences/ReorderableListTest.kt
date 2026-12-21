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
import androidx.compose.ui.test.assertIsNotDisplayed
import androidx.compose.ui.test.assertIsOff
import androidx.compose.ui.test.assertIsOn
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.unit.Dp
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
        listItems: List<ReorderableListItem> = items,
        height: Dp = 400.dp,
    ) {
        composeTestRule.setContent {
            FocusTheme {
                ReorderableList(
                    items = listItems,
                    mode = mode,
                    onReorder = { reorders.add(it) },
                    onSelectionChange = { key, selected -> selectionChanges.add(key to selected) },
                    modifier = Modifier.height(height),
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
    fun `items have no handle or move actions when reordering is disabled`() {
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

    @Test
    fun `a row dragged past the footer is placed after the last item`() {
        setContent(withFooter = true)

        handles()[0].performTouchInput {
            down(center)
            moveBy(Offset(0f, viewConfiguration.touchSlop + 1f))
        }
        // In one move, for the footer to be the closest row when the list looks for where to place the dragged one.
        handles()[0].performTouchInput { moveBy(Offset(0f, 4 * ROW_HEIGHT.toPx())) }
        handles()[0].performTouchInput { up() }
        composeTestRule.waitForIdle()

        assertEquals(listOf(listOf("b.org", "c.org", "a.org")), reorders)
    }

    @Test
    fun `dragging a row's text scrolls a long list without reordering it`() {
        setLongList()

        composeTestRule.onNodeWithText(longItemText(2), useUnmergedTree = true).performTouchInput {
            down(center)
            repeat(DRAG_STEPS) { moveBy(Offset(0f, -ROW_HEIGHT.toPx() / 2)) }
            up()
        }
        composeTestRule.waitForIdle()

        assertNotShown(longItemText(0))
        assertTrue(reorders.isEmpty())
    }

    @Test
    fun `a small drag of the first row does not scroll a long list`() {
        setLongList()

        handles()[0].performTouchInput {
            down(center)
            moveBy(Offset(0f, viewConfiguration.touchSlop + 1f))
            moveBy(Offset(0f, ROW_HEIGHT.toPx() / 4))
            up()
        }
        composeTestRule.waitForIdle()

        composeTestRule.onNodeWithText(longItemText(0)).assertIsDisplayed()
        assertTrue(reorders.isEmpty())
    }

    @Test
    fun `dragging a row to the bottom edge scrolls a long list`() {
        setLongList()

        handles()[0].performTouchInput {
            down(center)
            moveBy(Offset(0f, viewConfiguration.touchSlop + 1f))
        }
        repeat(DRAG_STEPS) { handles()[0].performTouchInput { moveBy(Offset(0f, ROW_HEIGHT.toPx() / 2)) } }
        // The list scrolls a bit for each move once the row went past its bottom edge.
        repeat(DRAG_STEPS) {
            handles()[0].performTouchInput { moveBy(Offset(0f, ROW_HEIGHT.toPx() / 4)) }
            composeTestRule.waitForIdle()
        }

        // The rows that were shown scrolled away.
        (1..LONG_LIST_VISIBLE_ROWS).forEach { index -> assertNotShown(longItemText(index)) }
        handles()[0].performTouchInput { up() }
    }

    @Test
    fun `dragging a row above the first visible one keeps it in view`() {
        setLongList()

        handles()[1].performTouchInput {
            down(center)
            moveBy(Offset(0f, -viewConfiguration.touchSlop - 1f))
            moveBy(Offset(0f, -ROW_HEIGHT.toPx()))
        }
        handles()[1].performTouchInput { up() }
        composeTestRule.waitForIdle()

        composeTestRule.onNodeWithText(longItemText(1)).assertIsDisplayed()
        assertEquals(longItemText(1), reorders.single().first())
    }

    @Test
    fun `moving down the last visible row keeps it in view`() {
        setLongList()
        val moveDown = testContext.getString(R.string.preference_reorderable_list_move_down)

        composeTestRule.onNodeWithText(longItemText(LONG_LIST_VISIBLE_ROWS)).performCustomAction(moveDown)

        composeTestRule.onNodeWithText(longItemText(LONG_LIST_VISIBLE_ROWS)).assertIsDisplayed()
    }

    @Test
    fun `moving up the second row of a long list keeps it in view`() {
        setLongList()
        val moveUp = testContext.getString(R.string.preference_reorderable_list_move_up)

        composeTestRule.onNodeWithText(longItemText(1)).performCustomAction(moveUp)

        composeTestRule.onNodeWithText(longItemText(1)).assertIsDisplayed()
        assertEquals(longItemText(1), reorders.single().first())
    }

    @Test
    fun `moving an item announces its new position`() {
        setContent()
        val moveUp = testContext.getString(R.string.preference_reorderable_list_move_up)
        val announcement = testContext.getString(R.string.preference_reorderable_list_moved, "b.org", 1, 3)

        // The announcement is cleared after a while, which the test clock would otherwise skip at once.
        composeTestRule.mainClock.autoAdvance = false
        composeTestRule.onNodeWithText("b.org").performCustomAction(moveUp)
        composeTestRule.waitForIdle()
        composeTestRule.mainClock.advanceTimeBy(ANNOUNCEMENT_CHECK_DELAY_MS)

        composeTestRule.onNodeWithContentDescription(announcement).assertExists()
    }

    /** Shows a list of 20 rows, which is taller than its viewport. */
    private fun setLongList() {
        setContent(
            listItems = List(LONG_LIST_SIZE) { index -> longItemText(index) }.map { ReorderableListItem(it, it) },
            height = ROW_HEIGHT * LONG_LIST_VISIBLE_ROWS + ROW_HEIGHT / 2,
        )
    }

    /** Asserts that no row shows [text] on screen, including when the list no longer lays it out. */
    private fun assertNotShown(text: String) {
        if (composeTestRule.onAllNodesWithText(text).fetchSemanticsNodes().isNotEmpty()) {
            composeTestRule.onNodeWithText(text).assertIsNotDisplayed()
        }
    }

    private fun longItemText(index: Int) = "item${index.toString().padStart(2, '0')}.org"

    private companion object {
        const val FOOTER = "Add custom URL"
        val ROW_HEIGHT = 48.dp
        const val LONG_LIST_SIZE = 20

        // Rows fully shown in the long list, which also shows half of the next one.
        const val LONG_LIST_VISIBLE_ROWS = 4
        const val DRAG_STEPS = 8

        // Several frames, well before the announcement is cleared after a second.
        const val ANNOUNCEMENT_CHECK_DELAY_MS = 100L
    }
}
