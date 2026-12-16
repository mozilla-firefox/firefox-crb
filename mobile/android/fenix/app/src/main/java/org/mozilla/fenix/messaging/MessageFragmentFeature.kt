/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

package org.mozilla.fenix.messaging

import androidx.core.os.bundleOf
import androidx.fragment.app.DialogFragment
import androidx.fragment.app.Fragment
import androidx.fragment.app.FragmentManager
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.cancel
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.distinctUntilChangedBy
import kotlinx.coroutines.flow.map
import mozilla.components.lib.state.ext.flowScoped
import mozilla.components.service.nimbus.messaging.MessageContent
import mozilla.components.service.nimbus.messaging.MessageDecoder
import mozilla.components.service.nimbus.messaging.MessageSurfaceKey
import mozilla.components.service.nimbus.messaging.MessageSurfaceOptions
import mozilla.components.service.nimbus.messaging.TypedMessage
import mozilla.components.support.base.feature.LifecycleAwareFeature
import org.mozilla.fenix.components.AppStore

/**
 * Keeps the fragments shown in [fragmentManager] in agreement with [MessagingState.messageToShow] for each surface of
 * [createFragments].
 *
 * When the message to show for a surface changes, the fragment for the old message is dismissed and a fragment for the
 * new message is shown. When there is no message to show, or the surface cannot show the message, no fragment is shown.
 * A fragment does not dismiss itself: it reports its interactions to a [MessageController], and this feature dismisses
 * it when the message is consumed.
 *
 * On [start], a fragment that the [fragmentManager] restored, for example after a configuration change or process
 * death, is compared with the current state like any other fragment.
 *
 * @param appStore [AppStore] to observe.
 * @param fragmentManager [FragmentManager] in which to show the fragments. Its owner determines the scope of the
 *   fragments.
 * @param createFragments For each surface, returns a new fragment for the messages of that surface. The fragment finds
 *   its message with [findMessageToShow].
 * @param mainDispatcher [CoroutineDispatcher] on which to observe the [appStore].
 */
class MessageFragmentFeature(
    private val appStore: AppStore,
    private val fragmentManager: FragmentManager,
    private val createFragments: Map<MessageSurfaceKey<*, *>, () -> DialogFragment>,
    private val mainDispatcher: CoroutineDispatcher = Dispatchers.Main,
) : LifecycleAwareFeature {
    private var scope: CoroutineScope? = null

    override fun start() {
        scope =
            appStore.flowScoped(dispatcher = mainDispatcher) { flow ->
                flow
                    .map { state -> createFragments.keys.associateWith { state.messaging.messageToShow[it.id] } }
                    .distinctUntilChangedBy { messages -> messages.mapValues { it.value?.id to it.value?.data } }
                    .map { messages -> messages.mapValues { (key, message) -> message?.let(key.decoder::decode)?.id } }
                    .distinctUntilChanged()
                    .collect { messageIds -> messageIds.forEach { (key, messageId) -> reconcile(key, messageId) } }
            }
    }

    override fun stop() {
        scope?.cancel()
        scope = null
    }

    private fun reconcile(key: MessageSurfaceKey<*, *>, messageId: String?) {
        val tag = "MESSAGE_FRAGMENT_FEATURE_${key.id}"
        val shown = fragmentManager.findFragmentByTag(tag) as? DialogFragment
        if (shown?.getMessageIdFromArgs() == messageId) {
            return
        }
        shown?.dismissNow()
        if (messageId != null) {
            createFragments
                .getValue(key)
                .invoke()
                .apply {
                    arguments =
                        (arguments ?: bundleOf()).apply {
                            putString(ARG_SURFACE, key.id)
                            putString(ARG_MESSAGE_ID, messageId)
                        }
                }
                .showNow(fragmentManager, tag)
        }
    }

    companion object {
        private const val ARG_SURFACE = "MESSAGE_FRAGMENT_FEATURE_SURFACE"
        private const val ARG_MESSAGE_ID = "MESSAGE_FRAGMENT_FEATURE_MESSAGE_ID"

        /** Returns the ID of the message that a fragment shown by a [MessageFragmentFeature] displays. */
        fun Fragment.getMessageIdFromArgs(): String? = arguments?.getString(ARG_MESSAGE_ID)

        /**
         * Returns the message that a fragment shown by a [MessageFragmentFeature] displays, decoded by [decoder].
         * Returns null if that message is no longer the message to show for its surface, or if [decoder] cannot decode
         * it.
         *
         * @param appStore [AppStore] that holds the message to show.
         * @param decoder The [MessageDecoder] of the fragment.
         */
        fun <O : MessageSurfaceOptions, C : MessageContent> Fragment.findMessageToShow(
            appStore: AppStore,
            decoder: MessageDecoder<O, C>,
        ): TypedMessage<O, C>? {
            val surface = arguments?.getString(ARG_SURFACE) ?: return null
            return appStore.state.messaging.messageToShow(MessageSurfaceKey(surface, decoder))?.takeIf {
                it.id == getMessageIdFromArgs()
            }
        }
    }
}
