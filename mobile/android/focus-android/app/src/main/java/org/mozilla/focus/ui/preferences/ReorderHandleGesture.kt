/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

package org.mozilla.focus.ui.preferences

import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.gestures.awaitVerticalTouchSlopOrCancellation
import androidx.compose.foundation.gestures.verticalDrag
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.ui.Modifier
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.input.pointer.positionChange
import mozilla.components.compose.draggable.InteractionState
import mozilla.components.compose.draggable.ListInteractionState

/**
 * Drag the list item with [key] as soon as the user moves vertically where this is applied, without a long press. A
 * touch that does not move vertically is left to the list.
 *
 * Adapted from the drag handle gesture of the android-components customize menu (`CustomizeMenuDragGestures.kt`),
 * without its long press action.
 *
 * @param interactionState State of dragging the items of the list.
 * @param listState State of the list showing the item.
 * @param key Key of the list item to drag.
 */
internal fun Modifier.dragOnVerticalMove(
    interactionState: ListInteractionState,
    listState: LazyListState,
    key: Any,
): Modifier =
    this.pointerInput(interactionState, listState, key) {
        val gesture = ListItemDragGesture(interactionState, listState, key)
        awaitEachGesture {
            val down = awaitFirstDown()
            val slopChange =
                awaitVerticalTouchSlopOrCancellation(down.id) { change, _ ->
                    if (gesture.start()) change.consume()
                } ?: return@awaitEachGesture
            try {
                // Everything moved since the finger went down, for the item not to stay behind by the touch slop.
                gesture.drag(slopChange.position.y - down.position.y)
                val isCompleted =
                    verticalDrag(slopChange.id) { change ->
                        gesture.drag(change.positionChange().y)
                        change.consume()
                    }
                if (isCompleted) gesture.end()
            } finally {
                gesture.cancel()
            }
        }
    }

/**
 * Drags the list item with [key] for one gesture at a time. A gesture drags only if no other item is dragged when it
 * starts, and leaves the drag of another gesture alone, as the state it drives is shared by all items of the list.
 */
private class ListItemDragGesture(
    private val interactionState: ListInteractionState,
    private val listState: LazyListState,
    private val key: Any,
) {
    private var isDragging = false

    /** Pick the item up, if no other item is dragged. Returns whether the item is dragged by this gesture. */
    fun start(): Boolean {
        val center = listState.centerOf(key)
        if (center != null && interactionState.draggedItem == InteractionState.List.None) {
            interactionState.onTouchSlopPassed(center, shouldLongPress = false)
            isDragging = interactionState.draggedItem != InteractionState.List.None
        }
        return isDragging
    }

    fun drag(offset: Float) {
        if (isDragging) interactionState.onDrag(offset, false)
    }

    fun end() {
        if (isDragging) interactionState.onDragEnd()
        isDragging = false
    }

    fun cancel() {
        if (isDragging) interactionState.onDragCancelled()
        isDragging = false
    }
}

/** Position in the list of the center of the item with [key], if it is shown. */
private fun LazyListState.centerOf(key: Any): Float? =
    layoutInfo.visibleItemsInfo.firstOrNull { it.key == key }?.let { it.offset + it.size / 2f }
