/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

package org.mozilla.fenix.home.toolbar

import androidx.compose.foundation.layout.Box
import androidx.compose.runtime.Composable
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.layout.layout
import kotlin.math.roundToInt
import mozilla.components.compose.browser.toolbar.utils.rememberSearchTransitionProgress

/**
 * Collapses [content] vertically while fading it out as search starts, in sync with the keyboard, and expands it back
 * as search ends. [content] is removed once fully collapsed.
 *
 * @param isSearching Whether search is active.
 * @param content The content to collapse, told whether a transition into or out of search is ongoing or done, during
 *   which it shouldn't hide itself.
 */
@Composable
internal fun CollapseOnSearch(
    isSearching: Boolean,
    content: @Composable (isInSearchTransition: Boolean) -> Unit,
) {
    val progress by rememberSearchTransitionProgress(isSearching)
    val isCollapsed by remember { derivedStateOf { progress == 1f } }
    val isInSearchTransition by remember { derivedStateOf { progress > 0f } }
    if (isCollapsed) return

    Box(
        modifier =
            Modifier.clipToBounds()
                .layout { measurable, constraints ->
                    val placeable = measurable.measure(constraints.copy(minHeight = 0))
                    val height = (placeable.height * (1f - progress)).roundToInt()
                    layout(placeable.width, height) { placeable.placeRelative(0, 0) }
                }
                .graphicsLayer { alpha = 1f - progress }
    ) {
        content(isInSearchTransition)
    }
}
