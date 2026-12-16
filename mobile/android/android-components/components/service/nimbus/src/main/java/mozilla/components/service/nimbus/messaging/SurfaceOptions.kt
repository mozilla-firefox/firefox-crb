/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

package mozilla.components.service.nimbus.messaging

/**
 * The options of a message surface that shows messages in bottom sheets.
 *
 * @property dismissOnOutsideClick If true, a click outside of the bottom sheet dismisses the message.
 */
data class BottomSheetOptions(val dismissOnOutsideClick: Boolean) : MessageSurfaceOptions {
    companion object {
        /** The options of a message that has no `surface-bottom-sheet-options`. */
        val DEFAULT = from(SurfaceBottomSheetOptions())

        /** Returns the [BottomSheetOptions] of [data]. */
        fun from(data: MessageData) = from(data.surfaceBottomSheetOptions ?: SurfaceBottomSheetOptions())

        private fun from(options: SurfaceBottomSheetOptions) =
            BottomSheetOptions(dismissOnOutsideClick = options.dismissOnOutsideClick)
    }
}

/**
 * The options of a message surface that shows messages in dialogs.
 *
 * @property fullScreen If true, the dialog fills the screen. If false, the dialog is a card with a border, over a
 *   scrim.
 * @property dismissOnOutsideClick If true, a click outside of the dialog dismisses the message.
 */
data class DialogOptions(val fullScreen: Boolean, val dismissOnOutsideClick: Boolean) : MessageSurfaceOptions {
    companion object {
        /** The options of a message that has no `surface-dialog-options`. */
        val DEFAULT = from(SurfaceDialogOptions())

        /** Returns the [DialogOptions] of [data]. */
        fun from(data: MessageData) = from(data.surfaceDialogOptions ?: SurfaceDialogOptions())

        private fun from(options: SurfaceDialogOptions) =
            DialogOptions(fullScreen = options.fullScreen, dismissOnOutsideClick = options.dismissOnOutsideClick)
    }
}
