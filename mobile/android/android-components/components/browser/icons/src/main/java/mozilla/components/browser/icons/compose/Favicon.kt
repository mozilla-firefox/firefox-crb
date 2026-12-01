/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

package mozilla.components.browser.icons.compose

import androidx.annotation.DrawableRes
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Shape
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalInspectionMode
import androidx.compose.ui.res.dimensionResource
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.tooling.preview.PreviewLightDark
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import mozilla.components.browser.icons.BrowserIcons
import mozilla.components.browser.icons.IconRequest

internal val FAVICON_ROUNDED_CORNER_SHAPE = RoundedCornerShape(2.dp)
private val ICON_SIZE = 24.dp

/**
 * Load and display the favicon of a particular website using the [BrowserIcons] instance of the application's
 * [BrowserIconsProvider].
 *
 * @param url Website URL for which the favicon will be shown.
 * @param modifier [Modifier] to be applied to the layout.
 * @param size [Dp] height and width of the image to be loaded.
 * @param isPrivate Whether or not a private request (like in private browsing) should be used to download the icon (if
 *   needed).
 * @param imageUrl Optional image URL to create an [IconRequest.Resource] from.
 * @param shape The shape used to clip the favicon. Defaults to a slightly rounded rectangle. Use [CircleShape] for a
 *   round image.
 */
@Composable
fun Favicon(
    url: String,
    modifier: Modifier = Modifier,
    size: Dp = ICON_SIZE,
    isPrivate: Boolean = false,
    imageUrl: String? = null,
    shape: Shape = FAVICON_ROUNDED_CORNER_SHAPE,
) {
    Favicon(
        size = size,
        modifier = modifier,
        shape = shape,
    ) {
        val iconResource = imageUrl?.let {
            IconRequest.Resource(
                url = imageUrl,
                type = IconRequest.Resource.Type.FAVICON,
            )
        }

        getBrowserIconsProvider().provideBrowserIcons().LoadableImage(
            url = url,
            iconResource = iconResource,
            isPrivate = isPrivate,
            iconSize = size.toIconRequestSize(),
        ) {
            Placeholder {
                FaviconPlaceholder(
                    size = size,
                    modifier = modifier,
                    shape = shape,
                )
            }

            WithIcon { icon ->
                Image(
                    painter = icon.painter,
                    contentDescription = null,
                    modifier = modifier.size(size).clip(shape),
                    contentScale = ContentScale.Crop,
                )
            }
        }
    }
}

/**
 * Load and display the favicon of a particular website.
 *
 * @param imageResource ID of a drawable resource to be shown.
 * @param size [Dp] height and width of the image to be displayed.
 * @param modifier [Modifier] to be applied to the layout.
 * @param shape The shape used to clip the favicon. Defaults to a slightly rounded rectangle. Use [CircleShape] for a
 *   round image.
 */
@Composable
fun Favicon(
    @DrawableRes imageResource: Int,
    size: Dp,
    modifier: Modifier = Modifier,
    shape: Shape = RoundedCornerShape(2.dp),
) {
    Favicon(
        size = size,
        modifier = modifier,
        shape = shape,
    ) {
        Image(
            painter = painterResource(id = imageResource),
            contentDescription = null,
            modifier = modifier.size(size).clip(shape),
            contentScale = ContentScale.Crop,
        )
    }
}

/**
 * Displays a favicon given a [content] slot.
 *
 * @param size [Dp] height and width of the placeholder to display.
 * @param modifier [Modifier] to be applied to the layout.
 * @param shape The shape used to clip the favicon. Defaults to a slightly rounded rectangle. Use [CircleShape] for a
 *   round image.
 * @param content The content to be displayed in the favicon.
 */
@Composable
private fun Favicon(
    size: Dp,
    modifier: Modifier = Modifier,
    shape: Shape = RoundedCornerShape(2.dp),
    content: @Composable () -> Unit,
) {
    if (LocalInspectionMode.current) {
        FaviconPlaceholder(
            size = size,
            modifier = modifier,
            shape = shape,
        )
    } else {
        content()
    }
}

/**
 * Placeholder used while the Favicon image is loading.
 *
 * @param size [Dp] height and width of the image.
 * @param modifier [Modifier] allowing to control among others the dimensions and shape of the image.
 * @param shape The shape to clip the placeholder to.
 */
@Composable
private fun FaviconPlaceholder(
    size: Dp,
    modifier: Modifier = Modifier,
    shape: Shape,
) {
    Box(
        modifier = modifier.size(size).clip(shape).background(color = MaterialTheme.colorScheme.surfaceContainerHighest)
    )
}

@PreviewLightDark
@Composable
private fun FaviconPreview() {
    MaterialTheme {
        Surface {
            Favicon(
                url = "www.mozilla.com",
                size = 64.dp,
            )
        }
    }
}

@PreviewLightDark
@Composable
private fun FaviconImageResourcePreview() {
    MaterialTheme {
        Surface {
            Favicon(
                imageResource = android.R.drawable.ic_menu_gallery,
                size = 64.dp,
            )
        }
    }
}

@Composable
private fun Dp.toIconRequestSize() =
    when {
        value <= dimensionResource(IconRequest.Size.DEFAULT.dimen).value -> IconRequest.Size.DEFAULT
        value <= dimensionResource(IconRequest.Size.LAUNCHER.dimen).value -> IconRequest.Size.LAUNCHER
        else -> IconRequest.Size.LAUNCHER_ADAPTIVE
    }
