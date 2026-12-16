/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

package org.mozilla.fenix.messaging

import android.app.Dialog
import android.content.DialogInterface
import android.os.Bundle
import android.view.LayoutInflater
import android.view.ViewGroup
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.ui.Modifier
import androidx.fragment.compose.content
import com.google.android.material.bottomsheet.BottomSheetDialogFragment
import mozilla.components.service.nimbus.messaging.BottomSheetOptions
import org.mozilla.fenix.HomeActivity
import org.mozilla.fenix.ext.requireComponents
import org.mozilla.fenix.messaging.MessageFragmentFeature.Companion.findMessageToShow
import org.mozilla.fenix.messaging.MessageFragmentFeature.Companion.getMessageIdFromArgs
import org.mozilla.fenix.theme.FirefoxTheme

/**
 * Bottom sheet displaying the message to show for a surface.
 *
 * It is shown and dismissed by a [MessageFragmentFeature], and it applies the [BottomSheetOptions] of its message. When
 * the user cancels the bottom sheet, for example by swiping it away, the message is dismissed.
 */
class MessageBottomSheetFragment : BottomSheetDialogFragment() {
    private val messageController by lazy {
        DefaultMessageController(
            appStore = requireComponents.appStore,
            messagingController = requireComponents.nimbus.messaging,
            processIntent = { intent -> intent?.let { (activity as? HomeActivity)?.processIntent(it) } },
        )
    }

    private val message by lazy {
        findMessageToShow(requireComponents.appStore, FenixMessageSurfaces.BOTTOM_SHEET_DECODER)
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        val message = message
        if (message != null && savedInstanceState == null) {
            messageController.onMessageDisplayed(message.id)
        }
    }

    override fun onCreateDialog(savedInstanceState: Bundle?): Dialog {
        val options = message?.surfaceOptions ?: BottomSheetOptions.DEFAULT
        return super.onCreateDialog(savedInstanceState).apply {
            setCanceledOnTouchOutside(options.dismissOnOutsideClick)
        }
    }

    override fun onCancel(dialog: DialogInterface) {
        super.onCancel(dialog)
        getMessageIdFromArgs()?.let { messageController.onMessageDismissed(it) }
    }

    override fun onCreateView(
        inflater: LayoutInflater,
        container: ViewGroup?,
        savedInstanceState: Bundle?,
    ) = content {
        val message = message ?: return@content
        FirefoxTheme {
            MessageFragmentContent(
                content = message.content,
                onPrimaryButtonClicked = {
                    messageController.onMessagePressed(
                        message.id,
                        MessageController.ActionName.PRIMARY_BUTTON,
                        message.content.messageAction,
                    )
                },
                modifier = Modifier.navigationBarsPadding(),
            )
        }
    }
}
