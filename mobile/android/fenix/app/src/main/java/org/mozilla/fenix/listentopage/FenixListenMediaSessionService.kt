/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

package org.mozilla.fenix.listentopage

import mozilla.components.feature.listentopage.ListenStore
import mozilla.components.feature.listentopage.playback.ListenMediaSessionService
import org.mozilla.fenix.ext.components

/** The [ListenMediaSessionService] of Fenix, which reads the app's [ListenStore]. */
class FenixListenMediaSessionService : ListenMediaSessionService() {
    override val store: ListenStore by lazy { components.listenToPage.store }
}
