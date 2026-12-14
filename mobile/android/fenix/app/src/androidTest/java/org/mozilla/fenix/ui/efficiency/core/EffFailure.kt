/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

package org.mozilla.fenix.ui.efficiency.core

import android.os.DeadObjectException
import java.util.concurrent.CancellationException
import org.junit.AssumptionViolatedException

internal sealed interface EffFailure {
    val reason: String
}

internal class EffAssertionFailure(override val reason: String, message: String) : AssertionError(message), EffFailure

internal class EffLocatorFailure(override val reason: String, message: String, cause: Throwable? = null) :
    RuntimeException(message, cause), EffFailure

internal class EffHarnessFailure(override val reason: String, message: String, cause: Throwable? = null) :
    RuntimeException(message, cause), EffFailure

internal class EffInfraException(override val reason: String, message: String, cause: Throwable? = null) :
    RuntimeException(message, cause), EffFailure

internal class EffInapplicable(override val reason: String, message: String) :
    AssumptionViolatedException(message), EffFailure

internal fun classifyOperationFailure(
    reason: String,
    message: String,
    cause: Throwable?,
    locator: Boolean = false,
): Throwable =
    when (cause) {
        is EffFailure,
        is AssumptionViolatedException,
        is CancellationException,
        is InterruptedException -> cause
        is DeadObjectException -> EffInfraException("device_connection_lost", message, cause)
        is AssertionError -> if (locator) EffLocatorFailure(reason, message, cause) else cause
        is Error -> cause
        else -> if (locator) EffLocatorFailure(reason, message, cause) else EffHarnessFailure(reason, message, cause)
    }
