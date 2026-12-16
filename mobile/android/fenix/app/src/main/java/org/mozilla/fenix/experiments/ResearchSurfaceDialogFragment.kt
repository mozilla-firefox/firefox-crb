/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

package org.mozilla.fenix.experiments

import android.content.pm.ActivityInfo
import android.os.Bundle
import android.view.LayoutInflater
import android.view.ViewGroup
import androidx.fragment.app.DialogFragment
import androidx.fragment.compose.content
import org.mozilla.fenix.HomeActivity
import org.mozilla.fenix.R
import org.mozilla.fenix.experiments.view.ResearchSurfaceSurvey
import org.mozilla.fenix.ext.requireComponents
import org.mozilla.fenix.messaging.DefaultMessageController
import org.mozilla.fenix.messaging.FenixMessageSurfaces
import org.mozilla.fenix.messaging.MessageController
import org.mozilla.fenix.messaging.MessageFragmentFeature
import org.mozilla.fenix.messaging.MessageFragmentFeature.Companion.findMessageToShow
import org.mozilla.fenix.theme.FirefoxTheme

/**
 * Dialog displaying the fullscreen research surface message.
 *
 * The dialog displays the message to show for the [FenixMessageSurfaces.SURVEY] surface. It is shown and dismissed by a
 * [MessageFragmentFeature] and it does not dismiss itself.
 */
class ResearchSurfaceDialogFragment : DialogFragment() {
    private val messageController by lazy {
        DefaultMessageController(
            appStore = requireComponents.appStore,
            messagingController = requireComponents.nimbus.messaging,
            processIntent = { intent -> intent?.let { (activity as? HomeActivity)?.processIntent(it) } },
        )
    }

    private val message by lazy {
        findMessageToShow(requireComponents.appStore, FenixMessageSurfaces.SURVEY.decoder)
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setStyle(STYLE_NO_TITLE, R.style.ResearchSurfaceDialogStyle)
        isCancelable = false

        val message = message
        if (message != null && savedInstanceState == null) {
            messageController.onMessageDisplayed(message.id)
        }
    }

    override fun onDestroy() {
        super.onDestroy()
        activity?.requestedOrientation = ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED
    }

    override fun onCreateView(
        inflater: LayoutInflater,
        container: ViewGroup?,
        savedInstanceState: Bundle?,
    ) = content {
        val message = message ?: return@content
        FirefoxTheme {
            ResearchSurfaceSurvey(
                messageText = message.content.text,
                onAcceptButtonText = message.content.buttonLabel ?: getString(R.string.preferences_take_survey),
                onDismissButtonText = getString(R.string.preferences_not_take_survey),
                onDismiss = { messageController.onMessageDismissed(message.id) },
                onAccept = {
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
