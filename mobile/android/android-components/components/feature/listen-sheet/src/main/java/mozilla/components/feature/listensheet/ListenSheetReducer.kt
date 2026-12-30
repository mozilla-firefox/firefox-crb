/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

package mozilla.components.feature.listensheet

import mozilla.components.feature.listensheet.ui.ListenSheetState

/**
 * Reduces the given [action] and current [state] into a new [ListenSheetState].
 *
 * @param state The current [ListenSheetState].
 * @param action The [ListenSheetAction] to process.
 * @return The resulting [ListenSheetState] after applying the action.
 */
fun listenSheetReducer(state: ListenSheetState, action: ListenSheetAction): ListenSheetState =
    when (action) {
        is ListenSheetAction.User.ModeChanged -> state.copy(playerExpanded = action.expanded)
        else -> state
    }
