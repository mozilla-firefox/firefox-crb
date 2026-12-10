/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

package org.mozilla.fenix.home.toolbar

import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.layout.layout
import androidx.compose.ui.unit.dp
import kotlin.math.roundToInt

/**
 * State shared between the homepage middle search bar and the toolbar, for the address bar to move between the position
 * of the middle search bar and its own position when search starts and ends.
 */
@Stable
class MiddleSearchTransitionState {
    /** Bounds of the middle search bar in the root of the homepage, or null if it was never laid out. */
    var searchBarBounds by mutableStateOf<Rect?>(null)

    /**
     * Whether the address bar is shown in place of the middle search bar, while search is active or while it moves to
     * or from the middle search bar, which is hidden meanwhile. It is updated in the same frame as the address bar is
     * shown or hidden, so that exactly one of them is drawn.
     */
    var isAddressBarShown by mutableStateOf(false)
}

/**
 * Lays out the address bar over the middle search bar when [progress] is 0, and in its own position when [progress] is
 * 1, keeping the URL box over the middle search bar.
 *
 * @param state [MiddleSearchTransitionState] holding the position of the middle search bar.
 * @param restPosition Position of the address bar in the root of the homepage, without this transition.
 * @param progress Progress of the transition into search.
 */
internal fun Modifier.moveFromMiddleSearchBar(
    state: MiddleSearchTransitionState,
    restPosition: () -> Offset?,
    progress: () -> Float,
) = layout { measurable, constraints ->
    val fraction = progress()
    val searchBar = state.searchBarBounds.takeIf { fraction < 1f && constraints.hasBoundedWidth }
    val rest = restPosition()
    if (searchBar == null || rest == null) {
        val placeable = measurable.measure(constraints)
        return@layout layout(placeable.width, placeable.height) { placeable.place(0, 0) }
    }

    val urlBoxInset = URL_BOX_INSET.toPx()
    val startWidth = (searchBar.width + 2 * urlBoxInset).coerceAtMost(constraints.maxWidth.toFloat())
    val width = (startWidth + (constraints.maxWidth - startWidth) * fraction).roundToInt()
    val placeable = measurable.measure(constraints.copy(minWidth = width, maxWidth = width))
    val startX = searchBar.left - urlBoxInset - rest.x
    val startY = searchBar.center.y - placeable.height / 2f - rest.y

    layout(constraints.maxWidth, placeable.height) {
        placeable.place(x = (startX * (1f - fraction)).roundToInt(), y = (startY * (1f - fraction)).roundToInt())
    }
}

/**
 * Pushes the content up and out of its bounds as the address bar, of the same height, moves from the middle search bar
 * into the position of the content.
 *
 * @param state [MiddleSearchTransitionState] holding the position of the middle search bar.
 * @param restPosition Position of the content in the root of the homepage, without this transition.
 * @param progress Progress of the transition into search.
 */
internal fun Modifier.pushedByMiddleSearchBar(
    state: MiddleSearchTransitionState,
    restPosition: () -> Offset?,
    progress: () -> Float,
) = layout { measurable, constraints ->
    val placeable = measurable.measure(constraints)
    layout(placeable.width, placeable.height) {
        val searchBar = state.searchBarBounds
        val rest = restPosition()
        val offset =
            if (searchBar == null || rest == null) {
                if (progress() >= 1f) -placeable.height else 0
            } else {
                val startY = searchBar.center.y - placeable.height / 2f - rest.y
                val addressBarTop = startY * (1f - progress())
                (addressBarTop - placeable.height).roundToInt().coerceIn(-placeable.height, 0)
            }
        placeable.place(x = 0, y = offset)
    }
}

/** Padding between the edges of the address bar and its URL box, in the edit layout. */
private val URL_BOX_INSET = 8.dp
