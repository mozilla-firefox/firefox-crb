/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

package org.mozilla.fenix.pictureinpicture

import androidx.navigation.fragment.findNavController
import mozilla.components.browser.state.store.BrowserStore
import mozilla.components.concept.engine.Engine
import mozilla.components.feature.pictureinpicture.AbstractPictureInPictureFragment
import mozilla.components.feature.pictureinpicture.PictureInPictureUseCases
import org.mozilla.fenix.R
import org.mozilla.fenix.ext.requireComponents

/** Shows a fullscreen video in picture-in-picture after the user leaves the browser, and returns to it on expanding. */
class PictureInPictureFragment : AbstractPictureInPictureFragment() {
    override val store: BrowserStore by lazy { requireComponents.core.store }
    override val engine: Engine by lazy { requireComponents.core.engine }
    override val pictureInPictureUseCases: PictureInPictureUseCases by lazy {
        requireComponents.useCases.pictureInPictureUseCases
    }

    override fun isAppInForeground(): Boolean = requireComponents.appStore.state.isForeground

    override fun dismiss() {
        findNavController().popBackStack(R.id.pictureInPictureFragment, true)
    }
}
