/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

package org.mozilla.fenix.messaging

import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import mozilla.components.service.nimbus.messaging.NimbusMessagingControllerInterface
import org.mozilla.experiments.nimbus.NimbusInterface
import org.mozilla.experiments.nimbus.internal.EnrolledExperiment
import org.mozilla.fenix.components.AppStore
import org.mozilla.fenix.components.appstate.AppAction.MessagingAction

/**
 * Keeps the messaging state in [AppStore] up to date with Nimbus.
 *
 * Each time Nimbus applies experiment updates, the messages are restored, so that surfaces are evaluated against the
 * current enrollments. This deliberately leaves [MessagingState.messageToShow] alone: a message already shown stays
 * until the app next evaluates its surface.
 *
 * This does not invalidate the cached messaging feature values itself; it relies on being registered after the observer
 * that `NimbusBuilder` registers when it builds Nimbus, which invalidates the cached feature values. The observer
 * registry notifies observers in the order they were registered, so the cached values are invalidated before this
 * observer is invoked.
 *
 * N.b. This observer is invoked in the Nimbus `dbScope` (not necessarily on the main thread).
 *
 * @param controller Loads the messages; accessed only when restoring.
 * @param appStore [AppStore] to keep up to date; accessed only when restoring.
 * @param scope Scope in which restores triggered by Nimbus updates run.
 */
class MessagingNimbusObserver(
    private val controller: Lazy<NimbusMessagingControllerInterface>,
    private val appStore: Lazy<AppStore>,
    private val scope: CoroutineScope,
) : NimbusInterface.Observer {
    private val restoreMutex = Mutex()

    /**
     * Loads the messages and replaces [MessagingState.messages] with them.
     *
     * Restores are serialized, and each one loads and dispatches under the same lock, so a restore that loaded stale
     * messages can never dispatch after a restore that started later.
     *
     * @param source Where the restore comes from, to make it clear in logs and profiles.
     */
    suspend fun restore(source: String? = null) {
        restoreMutex.withLock {
            val messages = controller.value.getMessages()
            appStore.value.dispatch(MessagingAction.UpdateMessages(messages, source))
        }
    }

    override fun onUpdatesApplied(updated: List<EnrolledExperiment>) {
        scope.launch { restore(source = SOURCE_NIMBUS) }
    }

    companion object {
        /** The source of a restore when the app starts. */
        const val SOURCE_STARTUP = "startup"

        /** The source of a restore when Nimbus applies experiment updates. */
        const val SOURCE_NIMBUS = "nimbus"
    }
}
