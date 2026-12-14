/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

package org.mozilla.fenix.ui.efficiency.logging

import android.os.DeadObjectException
import org.junit.AssumptionViolatedException
import org.mozilla.fenix.ui.efficiency.core.EffFailure
import org.mozilla.fenix.ui.efficiency.core.EffHarnessFailure
import org.mozilla.fenix.ui.efficiency.core.EffInapplicable
import org.mozilla.fenix.ui.efficiency.core.EffInfraException
import org.mozilla.fenix.ui.efficiency.core.EffLocatorFailure

class AttemptFinalization {
    private var bodyOutcome: TestStatus? = null
    private var cleanupStarted = false
    private var cleanupFinished = false
    private val cleanupFailures = linkedSetOf<String>()

    fun reset() {
        bodyOutcome = null
        cleanupStarted = false
        cleanupFinished = false
        cleanupFailures.clear()
    }

    fun recordBody(outcome: TestStatus) {
        bodyOutcome = outcome
    }

    fun beginCleanup() {
        cleanupStarted = true
    }

    fun recordCleanupFailure(stage: String) {
        cleanupStarted = true
        cleanupFailures += stage
    }

    fun finishCleanup() {
        cleanupStarted = true
        cleanupFinished = true
    }

    internal fun failureAfterCleanup(failure: Throwable?): Throwable? =
        if (failure is EffInapplicable && cleanupFailures.isNotEmpty()) {
            EffHarnessFailure("cleanup_failed", "Cleanup failed after an inapplicable test", failure)
        } else {
            failure
        }

    fun terminalFields(testId: String, finalFailure: Throwable?): Map<String, Any?> {
        val expectedSkipFailure = bodyOutcome == TestStatus.SKIP && finalFailure is AssumptionViolatedException
        val inapplicable = finalFailure is EffInapplicable
        val cleanupOutcome =
            when {
                !cleanupStarted -> "NOT_REACHED"
                !cleanupFinished -> "INCOMPLETE"
                cleanupFailures.isNotEmpty() -> "FAILED"
                else -> "VERIFIED"
            }
        val failureOrigins = mutableListOf<String>()
        if (bodyOutcome == TestStatus.FAIL) failureOrigins += "body"
        if (cleanupFailures.isNotEmpty() || cleanupOutcome == "INCOMPLETE") failureOrigins += "cleanup"
        if (finalFailure != null && !expectedSkipFailure && !inapplicable && failureOrigins.isEmpty()) {
            failureOrigins += if (bodyOutcome == null) "setup" else "outerRule"
        }
        val complete = (bodyOutcome != null || inapplicable) && cleanupFinished
        val outcome =
            when {
                (finalFailure != null && !expectedSkipFailure && !inapplicable) ||
                    bodyOutcome == TestStatus.FAIL ||
                    cleanupOutcome != "VERIFIED" -> TestStatus.FAIL
                inapplicable || bodyOutcome == TestStatus.INAPPLICABLE -> TestStatus.INAPPLICABLE
                bodyOutcome == TestStatus.SKIP -> TestStatus.SKIP
                bodyOutcome == TestStatus.PASS -> TestStatus.PASS
                else -> TestStatus.FAIL
            }
        val failureKind =
            when (finalFailure) {
                is EffInapplicable -> "inapplicable"
                is EffInfraException,
                is DeadObjectException -> "infrastructure"
                is EffLocatorFailure -> "locator"
                is EffHarnessFailure -> "harness"
                is AssertionError -> "assertion"
                else -> null
            }
        return mapOf(
            "terminalSchemaVersion" to SCHEMA_VERSION,
            "testId" to testId,
            "outcome" to outcome.name,
            "bodyOutcome" to (bodyOutcome?.name ?: "UNKNOWN"),
            "cleanupOutcome" to cleanupOutcome,
            "complete" to complete,
            "failureOrigins" to failureOrigins,
            "failedCleanupStages" to cleanupFailures.toList(),
            "terminalThrowableType" to finalFailure?.javaClass?.name,
            "terminalFailureKind" to failureKind,
            "terminalFailureReason" to
                when (finalFailure) {
                    is EffFailure -> finalFailure.reason
                    is DeadObjectException -> "device_connection_lost"
                    else -> null
                },
        )
    }

    companion object {
        const val SCHEMA_VERSION = 1
    }
}
