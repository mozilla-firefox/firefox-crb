/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

package org.mozilla.focus.ui.preferences

import mozilla.components.compose.draggable.ItemInteractionHandler

/**
 * Returns the keys with [sourceKey] moved next to [targetKey], after it if [placeAfter], before it otherwise. Returns
 * the keys unchanged if either key is missing or both are the same.
 */
internal fun List<String>.moved(sourceKey: String, targetKey: String, placeAfter: Boolean): List<String> {
    if (sourceKey == targetKey || sourceKey !in this || targetKey !in this) return this
    val result = toMutableList()
    result.remove(sourceKey)
    val targetIndex = result.indexOf(targetKey)
    result.add(if (placeAfter) targetIndex + 1 else targetIndex, sourceKey)
    return result
}

/**
 * Returns the keys with [key] moved by [offset] positions, stopping at the start or the end of the list. Returns the
 * keys unchanged if [key] is missing.
 */
internal fun List<String>.movedBy(key: String, offset: Int): List<String> {
    val from = indexOf(key)
    if (from == -1) return this
    val to = (from + offset).coerceIn(indices)
    if (to == from) return this
    val result = toMutableList()
    result.add(to, result.removeAt(from))
    return result
}

/**
 * Applies the moves of a live reordering drag to the order of a list, and reports the order once the drag ends if it
 * changed.
 *
 * @param currentOrder Returns the keys of the list in their current order.
 * @param onOrderChange Called with the new order and the key of the moved item after each move while dragging.
 * @param onReorder Called with the final order once the drag ends, if it differs from the order before the drag.
 */
internal class ReorderableListInteractionHandler(
    private val currentOrder: () -> List<String>,
    private val onOrderChange: (order: List<String>, movedKey: String) -> Unit,
    private val onReorder: (List<String>) -> Unit,
) : ItemInteractionHandler {
    private var orderBeforeDrag: List<String>? = null

    override fun onDragStart(sourceKey: Any, preserveSelectMode: Boolean) {
        orderBeforeDrag = currentOrder()
    }

    override fun onMove(sourceKey: Any, targetKey: Any?, placeAfter: Boolean) {
        val source = sourceKey as? String ?: return
        val target = targetKey as? String ?: return
        if (orderBeforeDrag == null) orderBeforeDrag = currentOrder()
        onOrderChange(currentOrder().moved(source, target, placeAfter), source)
    }

    override fun onDrop(sourceKey: Any, targetKey: Any) = Unit

    // Also called when the drag ends. A cancelled drag keeps the moves already shown, like the legacy lists did.
    override fun onDragCancel() {
        val before = orderBeforeDrag ?: return
        orderBeforeDrag = null
        val order = currentOrder()
        if (order != before) onReorder(order)
    }
}
