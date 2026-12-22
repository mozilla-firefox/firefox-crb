/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

package mozilla.components.compose.browser.toolbar.ui

import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.calculateEndPadding
import androidx.compose.foundation.layout.calculateStartPadding
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.layout.layout
import androidx.compose.ui.unit.constrainHeight
import androidx.compose.ui.unit.constrainWidth
import androidx.compose.ui.unit.lerp
import androidx.compose.ui.unit.offset
import kotlin.math.roundToInt
import mozilla.components.compose.base.theme.AcornTheme

/** Padding around the URL box of the edit toolbar. */
@Composable internal fun editUrlBoxPadding() = PaddingValues(all = AcornTheme.layout.space.static100)

/** Padding going from [from] to [to] as [progress] goes from 0 to 1, applied without recomposing. */
internal fun Modifier.transitionPadding(from: PaddingValues, to: PaddingValues, progress: () -> Float) =
    layout { measurable, constraints ->
        val fraction = progress()
        val start =
            lerp(from.calculateStartPadding(layoutDirection), to.calculateStartPadding(layoutDirection), fraction)
                .roundToPx()
        val end =
            lerp(from.calculateEndPadding(layoutDirection), to.calculateEndPadding(layoutDirection), fraction)
                .roundToPx()
        val top = lerp(from.calculateTopPadding(), to.calculateTopPadding(), fraction).roundToPx()
        val bottom = lerp(from.calculateBottomPadding(), to.calculateBottomPadding(), fraction).roundToPx()

        val placeable = measurable.measure(constraints.offset(-(start + end), -(top + bottom)))
        layout(
            constraints.constrainWidth(placeable.width + start + end),
            constraints.constrainHeight(placeable.height + top + bottom),
        ) {
            placeable.placeRelative(start, top)
        }
    }

/**
 * Shrinks the width of browser actions to 0 while fading them out as [progress] goes from 0 to 1, sliding them out of
 * the toolbar edge they are next to.
 *
 * @param isAtStart Whether the browser actions are at the start of the toolbar rather than at its end.
 * @param progress Progress of the transition into the edit toolbar.
 */
internal fun Modifier.collapseBrowserActions(isAtStart: Boolean, progress: () -> Float) =
    clipToBounds()
        .layout { measurable, constraints ->
            val placeable = measurable.measure(constraints.copy(minWidth = 0))
            val width = (placeable.width * (1f - progress())).roundToInt()
            layout(width, placeable.height) {
                placeable.placeRelative(x = if (isAtStart) width - placeable.width else 0, y = 0)
            }
        }
        .graphicsLayer { alpha = 1f - progress() }
