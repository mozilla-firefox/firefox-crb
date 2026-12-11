/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

package org.mozilla.fenix.pictureinpicture

import mozilla.components.browser.state.state.PictureInPictureSource

/** Where a picture-in-picture window request comes from. */
enum class FenixPictureInPictureSource(override val sourceName: String) : PictureInPictureSource {
    /** The address bar button, showing the window in [PictureInPictureActivity]. */
    AddressBar("address_bar"),

    /** A fullscreen video the user left the browser from, showing the window over the browser. */
    FullScreen("fullscreen"),
}
