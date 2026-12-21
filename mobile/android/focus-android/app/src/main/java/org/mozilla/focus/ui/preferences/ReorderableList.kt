/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

package org.mozilla.focus.ui.preferences

import android.content.res.Configuration
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.sizeIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.selection.toggleable
import androidx.compose.material3.Checkbox
import androidx.compose.material3.CheckboxDefaults
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.MutableState
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalResources
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.colorResource
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.CustomAccessibilityAction
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.customActions
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.tooling.preview.Preview
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.delay
import mozilla.components.compose.draggable.InteractableDragItemContainer
import mozilla.components.compose.draggable.InteractionMode
import mozilla.components.compose.draggable.InteractionState
import mozilla.components.compose.draggable.ListInteractionState
import mozilla.components.compose.draggable.createListInteractionState
import mozilla.components.compose.draggable.detectListPressAndDrag
import org.mozilla.focus.R
import org.mozilla.focus.ui.theme.FocusTheme
import org.mozilla.focus.ui.theme.focusColors
import org.mozilla.focus.ui.theme.focusDimensions

private const val ANNOUNCEMENT_DURATION_MS = 1000L
private val TrailingWidgetSize = 48.dp

// Keeps the handle and the checkbox where the legacy layouts drew them, 16dp from the end of the row.
private val TrailingWidgetEndPadding = 4.dp

/**
 * An item of a [ReorderableList].
 *
 * @property key Stable identifier of the item, unique in the list.
 * @property text Text shown for the item.
 */
@Immutable
data class ReorderableListItem(
    val key: String,
    val text: String,
)

/** What a [ReorderableList] lets the user do with its items. */
@Immutable
sealed interface ReorderableListMode {
    /** The items can be reordered with their drag handle or the accessibility actions. */
    data object Reorder : ReorderableListMode

    /**
     * The items can be checked, for example to remove them.
     *
     * @property selectedKeys Keys of the checked items.
     */
    @Immutable data class Select(val selectedKeys: Set<String>) : ReorderableListMode
}

/**
 * Key of the footer of a [ReorderableList]. An Int, so that it cannot collide with the String keys of the items and is
 * saveable in a `Bundle`, as `LazyColumn` keys must be.
 */
private const val FOOTER_KEY = 0

/** Test tags of a [ReorderableList]. */
object ReorderableListTestTags {
    const val HANDLE = "reorderable_list_handle"
}

/**
 * List of items that the user can reorder by dragging their handle, or check in [ReorderableListMode.Select].
 *
 * Moves are shown while dragging and reported once the user lets go. Accessibility services get "Move up" and "Move
 * down" actions on each item, and an announcement of its new position after such a move.
 *
 * @param items The items, in their saved order. A change resets the order shown, so it is expected to happen only in
 *   response to [onReorder] or another user action, never while an item is dragged.
 * @param mode What the user can do with the items.
 * @param onReorder Invoked with the keys of all items in their new order, once the user moved an item. Saving that
 *   order and passing it back as [items] keeps the list as shown.
 * @param onSelectionChange Invoked with the key of the clicked item and whether it should be checked, in
 *   [ReorderableListMode.Select].
 * @param modifier Optional [Modifier] to be applied to the list.
 * @param reorderEnabled Whether the items can be reordered in [ReorderableListMode.Reorder]. Without it, the items show
 *   no handle.
 * @param rowTestTag Optional test tag of each item row.
 * @param footer Optional content shown after the items, which cannot be dragged and which items cannot be moved past,
 *   like the "Add custom URL" row of the legacy autocomplete list.
 */
@Composable
fun ReorderableList(
    items: List<ReorderableListItem>,
    mode: ReorderableListMode,
    onReorder: (keys: List<String>) -> Unit,
    onSelectionChange: (key: String, selected: Boolean) -> Unit,
    modifier: Modifier = Modifier,
    reorderEnabled: Boolean = true,
    rowTestTag: String? = null,
    footer: (@Composable () -> Unit)? = null,
) {
    val listState = rememberLazyListState()
    val itemsByKey = remember(items) { items.associateBy { it.key } }
    // The order shown, updated while an item is dragged and reset when the saved items change.
    val orderState = remember(items) { mutableStateOf(items.map { it.key }) }
    val order = orderState.value
    val currentOnReorder by rememberUpdatedState(onReorder)
    val pendingPosition = remember { PendingListPosition() }
    SideEffect { pendingPosition.requestOn(listState) }
    val interactionState =
        rememberReorderInteractionState(listState, orderState, pendingPosition) { currentOnReorder(it) }
    var announcement by remember { mutableStateOf("") }
    val resources = LocalResources.current
    val canReorder = reorderEnabled && mode == ReorderableListMode.Reorder

    Box(modifier = modifier) {
        LazyColumn(
            state = listState,
            modifier =
                Modifier.fillMaxSize()
                    .detectListPressAndDrag(
                        listState = listState,
                        interactionState = interactionState,
                        shouldLongPressToDrag = false,
                    ),
            // Like the customize menu, only the drag scrolls the list while an item is dragged.
            userScrollEnabled = interactionState.draggedItem == InteractionState.List.None,
        ) {
            itemsIndexed(order, key = { _, key -> key }) { index, key ->
                val item = itemsByKey[key] ?: return@itemsIndexed
                InteractableDragItemContainer(state = interactionState, key = key, position = index) { itemState ->
                    val moves =
                        rowMoves(enabled = canReorder, index = index, lastIndex = order.lastIndex) { offset ->
                            orderState.moveItem(key, offset)?.let { newOrder ->
                                listState.moveAndKeepVisible(key, newOrder.indexOf(key), pendingPosition)
                                currentOnReorder(newOrder)
                                announcement =
                                    resources.getString(
                                        R.string.preference_reorderable_list_moved,
                                        item.text,
                                        newOrder.indexOf(key) + 1,
                                        newOrder.size,
                                    )
                            }
                        }
                    ReorderableListRow(
                        item = item,
                        mode = mode,
                        isDragged = itemState.isDragged,
                        moves = moves,
                        onSelectionChange = onSelectionChange,
                        modifier = rowTestTag?.let { Modifier.testTag(it) } ?: Modifier,
                        handleModifier =
                            Modifier.dragOnVerticalMove(
                                interactionState = interactionState,
                                listState = listState,
                                key = key,
                            ),
                    )
                }
            }
            footer?.let { content -> item(key = FOOTER_KEY) { content() } }
        }
        A11yAnnouncement(announcement = announcement, onAnnounced = { announcement = "" })
    }
}

/**
 * Remember the state of dragging the items of a list whose order is in [orderState]. Moves are applied to [orderState]
 * while an item is dragged, with the list position keeping the moved item in view set in [pendingPosition], and the
 * final order is passed to [onReorder] once the user lets go. [onReorder] is kept from the first composition, so it has
 * to call the latest callback itself.
 */
@Composable
private fun rememberReorderInteractionState(
    listState: LazyListState,
    orderState: MutableState<List<String>>,
    pendingPosition: PendingListPosition,
    onReorder: (keys: List<String>) -> Unit,
): ListInteractionState {
    val interactionHandler =
        remember(orderState) {
            ReorderableListInteractionHandler(
                currentOrder = { orderState.value },
                onOrderChange = { newOrder, movedKey ->
                    listState.keepDraggedItemInView(movedKey, newOrder, pendingPosition)
                    orderState.value = newOrder
                },
                onReorder = onReorder,
            )
        }
    return createListInteractionState(
        listState = listState,
        ignoredItems = setOf(FOOTER_KEY),
        liveReorderEnabled = true,
        itemInteractionHandler = interactionHandler,
        dragAndDropEnabled = false,
        // The rows have the same height, so the list scrolls while a dragged row is within a row of its edges.
        scrollZoneHeight = PreferenceMinHeight,
        interceptInteractionMode = { _, mode, _ -> mode.unlessOrderUnchanged(orderState.value) },
    )
}

/**
 * [InteractionMode.List.None] instead of a placement that leaves [order] unchanged, for which the list would otherwise
 * still scroll when the dragged item is the first visible one.
 */
private fun InteractionMode.List.unlessOrderUnchanged(order: List<String>): InteractionMode.List {
    if (this !is InteractionMode.List.Reordering) return this
    val sourceKey = source.key as? String ?: return this
    val targetKey = target.key as? String ?: return this
    return if (order.moved(sourceKey, targetKey, placeAfter) == order) InteractionMode.List.None else this
}

/**
 * A list position to request once the order it was computed for is composed. Requested right away, while the list still
 * has the previous order, it would be used up by any layout pass running before the next composition, such as the one
 * before the next touch event, and the list would then keep its position by key again.
 */
private class PendingListPosition {
    private var position: Pair<Int, Int>? = null

    /** Set the [index] and [scrollOffset] to request. */
    fun set(index: Int, scrollOffset: Int) {
        position = index to scrollOffset
    }

    /** Request the position that was set, if any, from [listState]. */
    fun requestOn(listState: LazyListState) {
        val requested = position ?: return
        position = null
        listState.requestScrollToItem(requested.first, requested.second)
    }
}

/**
 * Keep the item with [movedKey] in view when a drag moves it in [newOrder] to the position of the first visible item or
 * above it, by setting the list position in [pendingPosition]. The list keeps its position by the key of its first
 * visible item, which would otherwise lay the moved item out above the visible area.
 */
private fun LazyListState.keepDraggedItemInView(
    movedKey: String,
    newOrder: List<String>,
    pendingPosition: PendingListPosition,
) {
    val newIndex = newOrder.indexOf(movedKey)
    val firstVisibleIndex = firstVisibleItemIndex
    if (newIndex in 0..firstVisibleIndex) {
        pendingPosition.set(newIndex, if (newIndex == firstVisibleIndex) firstVisibleItemScrollOffset else 0)
    }
}

/**
 * Keep the item with [key] where it is in view, or bring it into view, once it moves to [index] in the list, for it to
 * stay laid out and keep the focus of accessibility services. The position is set in [pendingPosition].
 *
 * Adapted from `moveAndKeepVisible` of the android-components customize menu (`CustomizeMenuScreen.kt`).
 */
private fun LazyListState.moveAndKeepVisible(key: Any, index: Int, pendingPosition: PendingListPosition) {
    val layout = layoutInfo
    val item = layout.visibleItemsInfo.firstOrNull { it.key == key }
    if (item == null) {
        pendingPosition.set(index, 0)
        return
    }
    val lastFullyVisibleOffset = (layout.viewportEndOffset - item.size).coerceAtLeast(layout.viewportStartOffset)
    val offset = item.offset.coerceIn(layout.viewportStartOffset, lastFullyVisibleOffset)
    pendingPosition.set(index, -offset)
}

/**
 * How the item of a row can be moved.
 *
 * @property canMoveUp Whether the item can be moved one position up.
 * @property canMoveDown Whether the item can be moved one position down.
 * @property onMoveBy Moves the item by the given number of positions.
 */
@Immutable
private data class ReorderableListRowMoves(
    val canMoveUp: Boolean,
    val canMoveDown: Boolean,
    val onMoveBy: (offset: Int) -> Unit,
)

/**
 * How the item at [index] can be moved, calling [onMoveBy] with the number of positions, or `null` unless [enabled].
 */
private fun rowMoves(
    enabled: Boolean,
    index: Int,
    lastIndex: Int,
    onMoveBy: (offset: Int) -> Unit,
): ReorderableListRowMoves? =
    if (enabled) {
        ReorderableListRowMoves(canMoveUp = index > 0, canMoveDown = index < lastIndex, onMoveBy = onMoveBy)
    } else {
        null
    }

/**
 * Moves the item with [key] by [offset] positions in this order. Reads the current order rather than the one last
 * shown, for quick successive moves not to undo each other. Returns the new order, or `null` if the item did not move.
 */
private fun MutableState<List<String>>.moveItem(key: String, offset: Int): List<String>? {
    val newOrder = value.movedBy(key, offset)
    if (newOrder == value) return null
    value = newOrder
    return newOrder
}

/**
 * The "Move up" and "Move down" accessibility actions of an item, calling [ReorderableListRowMoves.onMoveBy] with -1
 * or 1. An action that cannot be done is left out, and there are none without [moves].
 */
@Composable
private fun moveActions(moves: ReorderableListRowMoves?): List<CustomAccessibilityAction> {
    if (moves == null) return emptyList()
    val moveUp = stringResource(R.string.preference_reorderable_list_move_up)
    val moveDown = stringResource(R.string.preference_reorderable_list_move_down)
    return listOfNotNull(
        CustomAccessibilityAction(moveUp) {
                moves.onMoveBy(-1)
                true
            }
            .takeIf { moves.canMoveUp },
        CustomAccessibilityAction(moveDown) {
                moves.onMoveBy(1)
                true
            }
            .takeIf { moves.canMoveDown },
    )
}

@Composable
private fun ReorderableListRow(
    item: ReorderableListItem,
    mode: ReorderableListMode,
    isDragged: Boolean,
    moves: ReorderableListRowMoves?,
    onSelectionChange: (key: String, selected: Boolean) -> Unit,
    modifier: Modifier = Modifier,
    handleModifier: Modifier = Modifier,
) {
    val moveActions = moveActions(moves)
    // Tinted with `disabled` like the dragged rows of the legacy lists, over the settings background for the rows
    // under it not to show through the translucent tint.
    val draggedBackground =
        if (isDragged) {
            Modifier.background(colorResource(R.color.settings_background)).background(colorResource(R.color.disabled))
        } else {
            Modifier
        }

    Row(
        modifier =
            modifier
                .fillMaxWidth()
                .then(draggedBackground)
                .rowInteraction(item, mode, moveActions, onSelectionChange)
                .heightIn(min = PreferenceMinHeight),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text(
            text = item.text,
            color = colorResource(R.color.primaryText),
            style = MaterialTheme.typography.bodyLarge,
            maxLines = 1,
            // Like the legacy lists, a long domain keeps both its start and its end visible.
            overflow = TextOverflow.MiddleEllipsis,
            modifier = Modifier.weight(1f).padding(horizontal = focusDimensions.paddingDefault),
        )
        ReorderableListRowEnd(item = item, mode = mode, showHandle = moves != null, modifier = handleModifier)
    }
}

/**
 * Make the row toggle its item in [ReorderableListMode.Select], or a single node with [moveActions] for accessibility
 * services in [ReorderableListMode.Reorder].
 */
private fun Modifier.rowInteraction(
    item: ReorderableListItem,
    mode: ReorderableListMode,
    moveActions: List<CustomAccessibilityAction>,
    onSelectionChange: (key: String, selected: Boolean) -> Unit,
): Modifier =
    when (mode) {
        is ReorderableListMode.Select ->
            this.toggleable(
                value = item.key in mode.selectedKeys,
                role = Role.Checkbox,
                onValueChange = { onSelectionChange(item.key, it) },
            )

        ReorderableListMode.Reorder ->
            this.semantics(mergeDescendants = true) {
                if (moveActions.isNotEmpty()) customActions = moveActions
            }
    }

/**
 * The checkbox of a row in [ReorderableListMode.Select], or its drag handle if [showHandle].
 *
 * @param item The item of the row.
 * @param mode What the user can do with the items.
 * @param showHandle Whether to show the drag handle in [ReorderableListMode.Reorder].
 * @param modifier Optional [Modifier] applied to the drag handle, which gets the drag gesture.
 */
@Composable
private fun ReorderableListRowEnd(
    item: ReorderableListItem,
    mode: ReorderableListMode,
    showHandle: Boolean,
    modifier: Modifier = Modifier,
) {
    when (mode) {
        is ReorderableListMode.Select ->
            Checkbox(
                checked = item.key in mode.selectedKeys,
                onCheckedChange = null,
                colors =
                    CheckboxDefaults.colors(
                        checkedColor = MaterialTheme.colorScheme.primary,
                        uncheckedColor = focusColors.settingsTextSummaryColor,
                    ),
                modifier = Modifier.padding(end = focusDimensions.paddingDefault),
            )

        ReorderableListMode.Reorder ->
            if (showHandle) {
                Box(
                    modifier =
                        modifier
                            .padding(end = TrailingWidgetEndPadding)
                            .sizeIn(minWidth = TrailingWidgetSize, minHeight = TrailingWidgetSize)
                            .testTag(ReorderableListTestTags.HANDLE),
                    contentAlignment = Alignment.Center,
                ) {
                    Image(painter = painterResource(R.drawable.ic_reorder), contentDescription = null)
                }
            }
    }
}

/**
 * Tells accessibility services [announcement] politely, without moving focus, then calls [onAnnounced] so that the same
 * announcement can be made again and is not read when moving through the screen.
 */
@Composable
private fun A11yAnnouncement(announcement: String, onAnnounced: () -> Unit) {
    Box(
        modifier =
            Modifier.size(1.dp).clearAndSetSemantics {
                liveRegion = LiveRegionMode.Polite
                if (announcement.isNotEmpty()) contentDescription = announcement
            }
    )
    LaunchedEffect(announcement) {
        if (announcement.isNotEmpty()) {
            delay(ANNOUNCEMENT_DURATION_MS)
            onAnnounced()
        }
    }
}

private val PreviewItems =
    listOf(
        ReorderableListItem(key = "mozilla.org", text = "mozilla.org"),
        ReorderableListItem(key = "example.com", text = "example.com"),
        ReorderableListItem(
            key = "long",
            text = "a-very-long-domain-name-that-does-not-fit-on-one-line.example.org",
        ),
    )

@Composable
private fun ReorderableListPreviewContent(mode: ReorderableListMode) {
    FocusTheme {
        ReorderableList(
            items = PreviewItems,
            mode = mode,
            onReorder = {},
            onSelectionChange = { _, _ -> },
            modifier = Modifier.background(colorResource(R.color.settings_background)),
            footer = {
                Box(
                    modifier = Modifier.fillMaxWidth().heightIn(min = PreferenceMinHeight),
                    contentAlignment = Alignment.CenterStart,
                ) {
                    Text(
                        text = stringResource(R.string.preference_autocomplete_action_add),
                        color = colorResource(R.color.primaryText),
                        style = MaterialTheme.typography.bodyLarge,
                        modifier = Modifier.padding(horizontal = focusDimensions.paddingDefault),
                    )
                }
            },
        )
    }
}

@Preview(name = "reorder light theme", showBackground = true, uiMode = Configuration.UI_MODE_NIGHT_NO)
@Preview(name = "reorder dark theme", showBackground = true, uiMode = Configuration.UI_MODE_NIGHT_YES)
@Composable
private fun ReorderableListReorderPreview() {
    ReorderableListPreviewContent(mode = ReorderableListMode.Reorder)
}

@Preview(name = "select light theme", showBackground = true, uiMode = Configuration.UI_MODE_NIGHT_NO)
@Preview(name = "select dark theme", showBackground = true, uiMode = Configuration.UI_MODE_NIGHT_YES)
@Composable
private fun ReorderableListSelectPreview() {
    ReorderableListPreviewContent(mode = ReorderableListMode.Select(selectedKeys = setOf("example.com")))
}
