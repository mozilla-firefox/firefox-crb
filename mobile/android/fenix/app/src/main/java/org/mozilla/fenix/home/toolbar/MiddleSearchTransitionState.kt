/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

package org.mozilla.fenix.home.toolbar

import androidx.compose.foundation.layout.BoxScope
import androidx.compose.material3.ColorScheme
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Stable
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.graphics.TransformOrigin
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.layout.layout
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.lerp
import androidx.compose.ui.unit.sp
import kotlin.math.roundToInt
import mozilla.components.compose.browser.toolbar.ui.BrowserToolbarUrlBoxHeight
import org.mozilla.fenix.R
import org.mozilla.fenix.home.ui.SearchBar
import org.mozilla.fenix.home.ui.searchBarHintStart
import org.mozilla.fenix.home.ui.searchBarHintStyle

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

    /** Colors the middle search bar is drawn with, or null if it was never shown. */
    var searchBarColorScheme by mutableStateOf<ColorScheme?>(null)

    /**
     * Returns the height of the URL box of the address bar, going from the height of the middle search bar to its own
     * height as [progress] goes from 0 to 1.
     */
    fun urlBoxHeight(progress: Float, density: Density): Dp {
        val searchBarHeight = searchBarBounds?.height ?: return BrowserToolbarUrlBoxHeight
        val startHeight = with(density) { searchBarHeight.toDp() }
        return startHeight + (BrowserToolbarUrlBoxHeight - startHeight) * progress.coerceIn(0f, 1f)
    }
}

/**
 * Returns the opacity of the copy of the middle search bar drawn over the URL box of the address bar, which fades out
 * over the first part of the transition into search, and back in over the last part of the transition out of it.
 */
internal fun middleSearchBarCopyAlpha(progress: Float) = 1f - (progress / SEARCH_BAR_COPY_FADE_END).coerceIn(0f, 1f)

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

/**
 * A copy of the middle search bar, drawn over the URL box of the address bar while it is close to the middle search
 * bar, so that the address bar starts and ends looking like it, and crossfades into its own look as it moves.
 *
 * @param state [MiddleSearchTransitionState] holding the colors of the middle search bar.
 * @param progress Progress of the transition into search.
 * @param urlBoxHeight Height of the URL box of the address bar.
 */
@Composable
internal fun BoxScope.MiddleSearchBarCopy(
    state: MiddleSearchTransitionState,
    progress: () -> Float,
    urlBoxHeight: () -> Dp,
) {
    val isShown by remember { derivedStateOf { middleSearchBarCopyAlpha(progress()) > 0f } }
    if (!isShown) return

    MaterialTheme(colorScheme = state.searchBarColorScheme ?: MaterialTheme.colorScheme) {
        SearchBar(
            modifier =
                // Takes the size of the address bar rather than the space available to it, which spans the search
                // suggestions while searching.
                Modifier.matchParentSize()
                    .clearAndSetSemantics {}
                    .layout { measurable, constraints ->
                        val inset = URL_BOX_INSET.roundToPx()
                        val width = (constraints.maxWidth - 2 * inset).coerceAtLeast(0)
                        val height = urlBoxHeight().roundToPx()
                        val placeable = measurable.measure(Constraints.fixed(width, height))
                        layout(constraints.maxWidth, constraints.maxHeight) {
                            placeable.placeRelative(x = inset, y = (constraints.maxHeight - height) / 2)
                        }
                    }
                    .graphicsLayer { alpha = middleSearchBarCopyAlpha(progress()) },
            onClick = null,
            isHintShown = false,
        )
    }
}

/**
 * The hint of the middle search bar, moving and scaling to the position and size of the hint of the address bar over
 * the first part of the transition into search, and back over the last part of the transition out of it. The hint of
 * the address bar is hidden meanwhile, and shown in its place once they line up.
 *
 * @param state [MiddleSearchTransitionState] holding the colors of the middle search bar.
 * @param progress Progress of the transition into search.
 */
@Composable
internal fun BoxScope.MiddleSearchBarHint(
    state: MiddleSearchTransitionState,
    progress: () -> Float,
) {
    val isShown by remember { derivedStateOf { middleSearchBarCopyAlpha(progress()) > 0f } }
    if (!isShown) return

    val searchBarColors = state.searchBarColorScheme ?: MaterialTheme.colorScheme
    val style = searchBarHintStyle.merge(color = searchBarColors.onSurfaceVariant)
    val searchBarStart = searchBarHintStart
    // Scaling the laid out text, rather than laying it out again in each size, keeps it from shifting as it resizes.
    val endScale = if (style.fontSize.isSp) ADDRESS_BAR_HINT_SIZE.value / style.fontSize.value else 1f
    val isRtl = LocalLayoutDirection.current == LayoutDirection.Rtl
    val morph = { 1f - middleSearchBarCopyAlpha(progress()) }

    Text(
        text = stringResource(R.string.search_hint),
        style = style,
        maxLines = 1,
        softWrap = false,
        overflow = TextOverflow.Clip,
        modifier =
            Modifier.align(Alignment.CenterStart)
                .clearAndSetSemantics {}
                .layout { measurable, constraints ->
                    val x = (URL_BOX_INSET + lerp(searchBarStart, ADDRESS_BAR_HINT_START, morph())).roundToPx()
                    val maxWidth = (constraints.maxWidth - x - URL_BOX_INSET.roundToPx()).coerceAtLeast(0)
                    val placeable = measurable.measure(constraints.copy(minWidth = 0, maxWidth = maxWidth))
                    layout(placeable.width + x, placeable.height) { placeable.placeRelative(x, 0) }
                }
                .graphicsLayer {
                    val scale = 1f + (endScale - 1f) * morph()
                    scaleX = scale
                    scaleY = scale
                    transformOrigin = TransformOrigin(pivotFractionX = if (isRtl) 1f else 0f, pivotFractionY = 0.5f)
                },
    )
}

/** Padding between the edges of the address bar and its URL box, in the edit layout. */
private val URL_BOX_INSET = 8.dp

/** Distance from the start of the URL box of the address bar to its hint, after the search engine selector. */
private val ADDRESS_BAR_HINT_START = 60.dp

/** Size of the hint of the address bar. */
private val ADDRESS_BAR_HINT_SIZE = 15.sp

/** Progress of the transition into search at which the copy of the middle search bar has fully faded out. */
private const val SEARCH_BAR_COPY_FADE_END = 0.5f
