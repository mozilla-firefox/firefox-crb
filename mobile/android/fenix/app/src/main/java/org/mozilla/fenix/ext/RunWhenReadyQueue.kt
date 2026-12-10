/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

package org.mozilla.fenix.ext

import kotlin.coroutines.resume
import kotlinx.coroutines.suspendCancellableCoroutine
import mozilla.components.support.utils.RunWhenReadyQueue

/** Suspends until this queue has been marked as ready. Returns immediately if it already is. */
suspend fun RunWhenReadyQueue.awaitReady() {
    if (isReady()) return
    suspendCancellableCoroutine { continuation -> runIfReadyOrQueue { continuation.resume(Unit) } }
}
