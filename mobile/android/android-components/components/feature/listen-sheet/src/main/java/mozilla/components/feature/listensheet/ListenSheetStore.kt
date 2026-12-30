/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

package mozilla.components.feature.listensheet

import mozilla.components.feature.listensheet.ui.ListenSheetState
import mozilla.components.lib.state.Store

/** Holds what the Listen to Page sheet shows. */
typealias ListenSheetStore = Store<ListenSheetState, ListenSheetAction>
