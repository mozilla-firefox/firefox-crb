/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

package org.mozilla.fenix.compose

import androidx.compose.animation.core.EaseInOut
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawWithCache
import androidx.compose.ui.graphics.BlendMode
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.CompositingStrategy
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp

private const val FADE_STEPS = 8

/**
 * Fades the content out towards its end edge (right in left-to-right layouts, left in right-to-left), so that content
 * clipped at that edge dissolves into whatever is drawn behind it instead of ending on a hard line.
 *
 * @param fadeLength The distance over which the content fades out.
 * @param endFadeStart Distance from the end edge where the end fade starts. The content beyond it is hidden.
 */
fun Modifier.horizontalFadingEdge(
    fadeLength: Dp,
    endFadeStart: Dp = 0.dp,
): Modifier = graphicsLayer {
    compositingStrategy = CompositingStrategy.Offscreen
}
    .drawWithCache {
        val fadeWidth = fadeLength.toPx().coerceAtMost(size.width / 2)
        val endInset = endFadeStart.toPx().coerceIn(0f, size.width - fadeWidth)
        // The alpha follows an ease-in-out curve across the fade, so it eases out of the solid content and tails off
        // gently towards transparent instead of changing at a constant rate.
        val fadeColors =
            (0..FADE_STEPS).map { step ->
                Color.Black.copy(alpha = EaseInOut.transform(step.toFloat() / FADE_STEPS))
            }
        val reversedFadeColors = fadeColors.reversed()

        onDrawWithContent {
            drawContent()
            val mask =
                if (layoutDirection == LayoutDirection.Rtl) {
                    Brush.horizontalGradient(fadeColors, startX = endInset, endX = endInset + fadeWidth)
                } else {
                    Brush.horizontalGradient(
                        reversedFadeColors,
                        startX = size.width - endInset - fadeWidth,
                        endX = size.width - endInset,
                    )
                }
            drawRect(brush = mask, blendMode = BlendMode.DstIn)
        }
    }
