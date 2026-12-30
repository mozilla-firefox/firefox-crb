/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

package mozilla.components.feature.listensheet

import mozilla.components.lib.state.Action

/** Actions for the [ListenSheetStore]. */
sealed interface ListenSheetAction : Action {
    /** Something the user did on the sheet. */
    sealed interface User : ListenSheetAction {
        /** The user pressed the play/pause button. */
        data object PlayPauseClicked : User

        /** The user pressed rewind button. */
        data object RewindClicked : User

        /** The user pressed forward button. */
        data object ForwardClicked : User

        /** The user pressed the close button. */
        data object CloseClicked : User

        /** The user pressed open listening button */
        data class ListenRequested(val tabId: String, val url: String) : User

        /**
         * An event such as scrolling changed the player mode, to expanded when [expanded] is true or to compact when
         * [expanded] is false.
         */
        data class ModeChanged(val expanded: Boolean) : User
    }
}
