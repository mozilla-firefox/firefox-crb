/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

package mozilla.components.browser.icons.compose

import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Shape
import androidx.compose.ui.unit.Dp
import mozilla.components.browser.icons.compose.Favicon as BrowserIconsFavicon
import mozilla.components.compose.base.favicon.FaviconRenderer

/** [FaviconRenderer] that loads favicons with [Favicon]. */
object BrowserIconsFaviconRenderer : FaviconRenderer {
    @Composable
    override fun Favicon(url: String, size: Dp, modifier: Modifier, shape: Shape, isPrivate: Boolean) {
        BrowserIconsFavicon(
            url = url,
            modifier = modifier,
            size = size,
            isPrivate = isPrivate,
            shape = shape,
        )
    }
}
