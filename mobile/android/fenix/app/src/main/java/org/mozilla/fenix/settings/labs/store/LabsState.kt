/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

package org.mozilla.fenix.settings.labs.store

import mozilla.components.lib.state.State
import org.mozilla.fenix.settings.labs.LabsItem

/**
 * Value type that represents the state of the Labs screen.
 *
 * @property labsItems A list of [LabsItem]s to display.
 * @property dialogState The current dialog being displayed.
 * @property pendingRequest A deep link request to enable or disable a Lab that has not yet been resolved against the
 *   available Labs, or null if there is none.
 */
data class LabsState(
    val labsItems: List<LabsItem>,
    val dialogState: DialogState,
    val pendingRequest: LabsDeepLinkRequest? = null,
) : State {
    companion object {
        val INITIAL =
            LabsState(
                labsItems = emptyList(),
                dialogState = DialogState.Closed,
            )
    }
}

/**
 * A request, received through a deep link, to enable or disable a Lab. It always requires user confirmation.
 *
 * @property slug The Nimbus slug of the requested Lab.
 * @property enable Whether the request is to turn the Lab on (true) or off (false).
 */
data class LabsDeepLinkRequest(
    val slug: String,
    val enable: Boolean,
)

/** How a [LabsDeepLinkRequest] was resolved. [telemetryName] is the value recorded in telemetry. */
enum class DeepLinkOutcome {
    DIALOG_SHOWN,
    ALREADY_IN_STATE,
    UNAVAILABLE,
    FETCH_FAILED;

    val telemetryName: String
        get() = name.lowercase()
}

/** Represents the dialog state of the Firefox Labs screen. */
sealed interface DialogState {
    /**
     * The confirmation dialog for toggling a [LabsItem] on or off when it requires a restart.
     *
     * @property item The [LabsItem] being toggled.
     */
    data class ToggleLabsItem(val item: LabsItem) : DialogState

    /**
     * The confirmation dialog shown for a deep link request to turn a [LabsItem] on or off.
     *
     * @property item The [LabsItem] the request is for.
     * @property enable Whether the request is to turn the [LabsItem] on (true) or off (false).
     */
    data class ConfirmLabsItem(val item: LabsItem, val enable: Boolean) : DialogState

    /** The dialog for restoring all [LabsItem]s to their default disabled state. */
    object RestoreDefaults : DialogState

    /** No dialog is being shown. */
    object Closed : DialogState
}
