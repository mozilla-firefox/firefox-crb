/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

package org.mozilla.fenix.settings.labs.middleware

import androidx.annotation.VisibleForTesting
import mozilla.components.lib.state.Middleware
import mozilla.components.lib.state.Store
import org.mozilla.fenix.GleanMetrics.FirefoxLabs
import org.mozilla.fenix.settings.labs.FIREFOX_LABS_ACTION_DISABLE
import org.mozilla.fenix.settings.labs.FIREFOX_LABS_ACTION_ENABLE
import org.mozilla.fenix.settings.labs.store.DialogState
import org.mozilla.fenix.settings.labs.store.LabsAction
import org.mozilla.fenix.settings.labs.store.LabsState

@VisibleForTesting internal const val UNKNOWN_SLUG_ID = "unknown"

/** Middleware that records Firefox Labs telemetry for the [LabsAction]s dispatched to the Labs store. */
class LabsTelemetryMiddleware : Middleware<LabsState, LabsAction> {

    override fun invoke(
        store: Store<LabsState, LabsAction>,
        next: (LabsAction) -> Unit,
        action: LabsAction,
    ) {
        when (action) {
            is LabsAction.UpdateLabsItems -> {
                if (action.items.isEmpty()) {
                    FirefoxLabs.emptyStateShown.record()
                }
                recordInitialLabsFetch(action)
            }
            is LabsAction.FetchFailed -> FirefoxLabs.fetchFailed.record()
            is LabsAction.DeepLinkRequestResolved -> recordDeepLinkRequest(store.state, action)
            is LabsAction.ToggleCompleted ->
                FirefoxLabs.toggleButtonPressed.record(
                    FirefoxLabs.ToggleButtonPressedExtra(
                        slugId = action.slug,
                        enabled = action.enabled,
                        status = action.status,
                    )
                )
            is LabsAction.RestoreDefaultsCompleted ->
                FirefoxLabs.restoreDefaultsDialog.record(
                    FirefoxLabs.RestoreDefaultsDialogExtra(
                        slugIds = action.itemsChanged.joinToString(","),
                        count = action.itemsChanged.size,
                        didUserConfirm = true,
                        succeeded = action.succeeded,
                    )
                )
            is LabsAction.ToggleLabsItem -> {
                if (store.state.dialogState is DialogState.ToggleLabsItem) {
                    FirefoxLabs.toggledDialog.record(
                        FirefoxLabs.ToggledDialogExtra(
                            slugId = action.item.slug,
                            didUserConfirm = true,
                        )
                    )
                }
            }
            is LabsAction.SetLabsItemEnrolled -> {
                (store.state.dialogState as? DialogState.ConfirmLabsItem)?.let {
                    recordDeepLinkDialog(dialog = it, didUserConfirm = true)
                }
            }
            is LabsAction.ShowRestoreDefaultsDialog -> {
                FirefoxLabs.restoreDefaultsButtonPressed.record()
            }
            is LabsAction.CloseDialog -> {
                // Inspect dialogState before next() so we see the dialog that is being closed.
                recordDialogDismissed(store.state.dialogState)
            }
            is LabsAction.ShareFeedbackClicked -> {
                FirefoxLabs.shareFeedbackOpened.record(FirefoxLabs.ShareFeedbackOpenedExtra(slugId = action.item.slug))
            }
            else -> Unit
        }

        next(action)
    }

    private fun recordDeepLinkRequest(state: LabsState, action: LabsAction.DeepLinkRequestResolved) {
        FirefoxLabs.deeplinkRequest.record(
            FirefoxLabs.DeeplinkRequestExtra(
                slugId = action.request.slug.takeIf { slug -> state.labsItems.any { it.slug == slug } }
                    ?: UNKNOWN_SLUG_ID,
                action = action.request.enable.toLabActionName(),
                outcome = action.outcome.telemetryName,
            ),
        )
    }

    private fun recordDialogDismissed(dialog: DialogState) {
        when (dialog) {
            is DialogState.ToggleLabsItem -> {
                FirefoxLabs.toggledDialog.record(
                    FirefoxLabs.ToggledDialogExtra(
                        slugId = dialog.item.slug,
                        didUserConfirm = false,
                    ),
                )
            }
            is DialogState.ConfirmLabsItem -> recordDeepLinkDialog(dialog = dialog, didUserConfirm = false)
            // User canceled dialog
            is DialogState.RestoreDefaults -> {
                FirefoxLabs.restoreDefaultsDialog.record(
                    FirefoxLabs.RestoreDefaultsDialogExtra(
                        didUserConfirm = false,
                        slugIds = "",
                        count = 0,
                        succeeded = false,
                    ),
                )
            }
            else -> Unit
        }
    }

    private fun recordDeepLinkDialog(dialog: DialogState.ConfirmLabsItem, didUserConfirm: Boolean) {
        FirefoxLabs.deeplinkDialog.record(
            FirefoxLabs.DeeplinkDialogExtra(
                slugId = dialog.item.slug,
                action = dialog.enable.toLabActionName(),
                didUserConfirm = didUserConfirm,
            ),
        )
    }

    private fun Boolean.toLabActionName() = if (this) FIREFOX_LABS_ACTION_ENABLE else FIREFOX_LABS_ACTION_DISABLE

    private fun recordInitialLabsFetch(action: LabsAction.UpdateLabsItems) {
        FirefoxLabs.initialLabsFetch.record(
            FirefoxLabs.InitialLabsFetchExtra(
                slugIds = action.items.joinToString(",") { it.slug },
                count = action.items.size,
            )
        )
    }
}
