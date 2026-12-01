/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

package mozilla.components.compose.base.favicon

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.size
import androidx.compose.material3.MaterialTheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Shape
import androidx.compose.ui.unit.Dp

/** Renders the favicon of a website for the components in compose-base that display one. */
interface FaviconRenderer {
    /**
     * Displays the favicon of a website.
     *
     * @param url Website URL for which the favicon will be shown.
     * @param size [Dp] height and width of the favicon.
     * @param modifier [Modifier] to be applied to the favicon.
     * @param shape The shape used to clip the favicon.
     * @param isPrivate Whether or not a private request (like in private browsing) should be used to download the
     *   favicon (if needed).
     */
    @Composable fun Favicon(url: String, size: Dp, modifier: Modifier, shape: Shape, isPrivate: Boolean)
}

private object PlaceholderFaviconRenderer : FaviconRenderer {
    @Composable
    override fun Favicon(url: String, size: Dp, modifier: Modifier, shape: Shape, isPrivate: Boolean) {
        Box(modifier = modifier.size(size).clip(shape).background(MaterialTheme.colorScheme.surfaceContainerHighest))
    }
}

/** The [FaviconRenderer] used by the components in compose-base to display favicons. */
val LocalFaviconRenderer = staticCompositionLocalOf<FaviconRenderer> { PlaceholderFaviconRenderer }
