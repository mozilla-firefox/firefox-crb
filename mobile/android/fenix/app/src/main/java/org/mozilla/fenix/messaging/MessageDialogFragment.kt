/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

package org.mozilla.fenix.messaging

import android.app.Dialog
import android.content.DialogInterface
import android.os.Bundle
import android.view.LayoutInflater
import android.view.ViewGroup
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.systemBarsPadding
import androidx.compose.material3.Icon
import androidx.compose.material3.OutlinedCard
import androidx.compose.material3.Surface
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.stringResource
import androidx.fragment.app.DialogFragment
import androidx.fragment.compose.content
import mozilla.components.compose.base.button.IconButton
import mozilla.components.service.nimbus.messaging.DialogOptions
import mozilla.components.service.nimbus.messaging.HomescreenCardContent
import mozilla.components.ui.icons.R as iconsR
import org.mozilla.fenix.HomeActivity
import org.mozilla.fenix.R
import org.mozilla.fenix.ext.requireComponents
import org.mozilla.fenix.messaging.MessageFragmentFeature.Companion.findMessageToShow
import org.mozilla.fenix.messaging.MessageFragmentFeature.Companion.getMessageIdFromArgs
import org.mozilla.fenix.theme.FirefoxTheme

/**
 * Dialog displaying the message to show for a surface.
 *
 * It is shown and dismissed by a [MessageFragmentFeature], and it applies the [DialogOptions] of its message. When the
 * user closes or cancels the dialog, for example with the back button, the message is dismissed.
 */
class MessageDialogFragment : DialogFragment() {
    private val messageController by lazy {
        DefaultMessageController(
            appStore = requireComponents.appStore,
            messagingController = requireComponents.nimbus.messaging,
            processIntent = { intent -> intent?.let { (activity as? HomeActivity)?.processIntent(it) } },
        )
    }

    private val message by lazy { findMessageToShow(requireComponents.appStore, FenixMessageSurfaces.DIALOG_DECODER) }

    private val options by lazy { message?.surfaceOptions ?: DialogOptions.DEFAULT }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val style = if (options.fullScreen) R.style.MessageFullScreenDialogStyle else R.style.MessageDialogStyle
        setStyle(STYLE_NO_TITLE, style)

        val message = message
        if (message != null && savedInstanceState == null) {
            messageController.onMessageDisplayed(message.id)
        }
    }

    override fun onCreateDialog(savedInstanceState: Bundle?): Dialog =
        super.onCreateDialog(savedInstanceState).apply { setCanceledOnTouchOutside(options.dismissOnOutsideClick) }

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
            MessageDialog(
                content = message.content,
                fullScreen = options.fullScreen,
                onCloseButtonClicked = { messageController.onMessageDismissed(message.id) },
                onPrimaryButtonClicked = {
                    messageController.onMessagePressed(
                        message.id,
                        MessageController.ActionName.PRIMARY_BUTTON,
                        message.content.messageAction,
                    )
                },
            )
        }
    }
}

@Composable
private fun MessageDialog(
    content: HomescreenCardContent,
    fullScreen: Boolean,
    onCloseButtonClicked: () -> Unit,
    onPrimaryButtonClicked: () -> Unit,
) {
    @Composable
    fun Content() {
        Column {
            IconButton(
                onClick = onCloseButtonClicked,
                contentDescription = stringResource(R.string.content_description_close_button),
                modifier = Modifier.align(Alignment.End),
            ) {
                Icon(
                    painter = painterResource(iconsR.drawable.mozac_ic_cross_24),
                    contentDescription = null,
                )
            }

            MessageFragmentContent(content = content, onPrimaryButtonClicked = onPrimaryButtonClicked)
        }
    }

    if (fullScreen) {
        Surface(modifier = Modifier.fillMaxSize()) {
            Column(modifier = Modifier.systemBarsPadding()) { Content() }
        }
    } else {
        OutlinedCard(modifier = Modifier.padding(FirefoxTheme.layout.space.static200)) { Content() }
    }
}
