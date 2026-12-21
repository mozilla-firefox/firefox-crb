/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

package org.mozilla.focus.ui.preferences

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class ReorderableListOrderTest {

    private val keys = listOf("a", "b", "c", "d")

    @Test
    fun `moved places the item before or after the target`() {
        assertEquals(listOf("b", "c", "a", "d"), keys.moved("a", "c", placeAfter = true))
        assertEquals(listOf("b", "a", "c", "d"), keys.moved("a", "c", placeAfter = false))
        assertEquals(listOf("d", "a", "b", "c"), keys.moved("d", "a", placeAfter = false))
        assertEquals(listOf("a", "b", "c", "d"), keys.moved("d", "c", placeAfter = true))
    }

    @Test
    fun `moved leaves the order unchanged for unknown or identical keys`() {
        assertEquals(keys, keys.moved("x", "a", placeAfter = true))
        assertEquals(keys, keys.moved("a", "x", placeAfter = true))
        assertEquals(keys, keys.moved("b", "b", placeAfter = false))
    }

    @Test
    fun `movedBy moves the item by the offset and stops at the ends`() {
        assertEquals(listOf("b", "a", "c", "d"), keys.movedBy("a", 1))
        assertEquals(listOf("a", "c", "b", "d"), keys.movedBy("c", -1))
        assertEquals(keys, keys.movedBy("a", -1))
        assertEquals(keys, keys.movedBy("d", 1))
        assertEquals(keys, keys.movedBy("x", 1))
    }

    @Test
    fun `interaction handler shows each move and reports the final order once`() {
        var order = keys
        val movedKeys = mutableListOf<String>()
        val reported = mutableListOf<List<String>>()
        val handler =
            ReorderableListInteractionHandler(
                currentOrder = { order },
                onOrderChange = { newOrder, movedKey ->
                    order = newOrder
                    movedKeys.add(movedKey)
                },
                onReorder = { reported.add(it) },
            )

        handler.onDragStart("a", preserveSelectMode = false)
        handler.onMove("a", "b", placeAfter = true)
        handler.onMove("a", "c", placeAfter = true)

        assertEquals(listOf("b", "c", "a", "d"), order)
        assertEquals(listOf("a", "a"), movedKeys)
        assertTrue(reported.isEmpty())

        handler.onDragEnd()

        assertEquals(listOf(listOf("b", "c", "a", "d")), reported)
    }

    @Test
    fun `interaction handler reports nothing when the order did not change`() {
        var order = keys
        val reported = mutableListOf<List<String>>()
        val handler =
            ReorderableListInteractionHandler(
                currentOrder = { order },
                onOrderChange = { newOrder, _ -> order = newOrder },
                onReorder = { reported.add(it) },
            )

        handler.onDragStart("a", preserveSelectMode = false)
        handler.onMove("a", "b", placeAfter = true)
        handler.onMove("a", "b", placeAfter = false)
        handler.onDragCancel()

        assertEquals(keys, order)
        assertTrue(reported.isEmpty())
    }
}
