/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

package org.mozilla.fenix.ui.efficiency.logging

import android.hardware.camera2.CameraAccessException
import android.os.DeadObjectException
import android.os.DeadSystemException
import kotlin.test.assertIs
import org.junit.Assert.assertEquals
import org.junit.Assert.assertSame
import org.junit.AssumptionViolatedException
import org.junit.Test
import org.junit.rules.TestWatcher
import org.junit.runner.Description
import org.junit.runners.model.Statement
import org.mozilla.fenix.ui.efficiency.core.EffHarnessFailure
import org.mozilla.fenix.ui.efficiency.core.EffInapplicable
import org.mozilla.fenix.ui.efficiency.core.EffInfraException
import org.mozilla.fenix.ui.efficiency.core.EffLocatorFailure
import org.mozilla.fenix.ui.efficiency.core.Failure
import org.mozilla.fenix.ui.efficiency.helpers.requireUsableCamera

class AttemptFinalizationContractTest {
    @Test
    fun aPassingBodyAndVerifiedCleanupProduceACompletePass() {
        val finalization = AttemptFinalization()
        finalization.recordBody(TestStatus.PASS)
        finalization.beginCleanup()
        finalization.finishCleanup()

        val fields = finalization.terminalFields("test", null)

        assertEquals("PASS", fields["outcome"])
        assertEquals("VERIFIED", fields["cleanupOutcome"])
        assertEquals(true, fields["complete"])
        assertEquals(emptyList<String>(), fields["failureOrigins"])
    }

    @Test
    fun bodyAndCleanupFailuresRemainIndependentlyAttributed() {
        val finalization = AttemptFinalization()
        finalization.recordBody(TestStatus.FAIL)
        finalization.beginCleanup()
        finalization.recordCleanupFailure("activityState")
        finalization.finishCleanup()

        val fields = finalization.terminalFields("test", AssertionError("body"))

        assertEquals("FAIL", fields["outcome"])
        assertEquals("FAIL", fields["bodyOutcome"])
        assertEquals("FAILED", fields["cleanupOutcome"])
        assertEquals(listOf("body", "cleanup"), fields["failureOrigins"])
        assertEquals(listOf("activityState"), fields["failedCleanupStages"])
        assertEquals(true, fields["complete"])
    }

    @Test
    fun setupFailureIsExplicitlyIncomplete() {
        val fields = AttemptFinalization().terminalFields("test", IllegalStateException("setup"))

        assertEquals("FAIL", fields["outcome"])
        assertEquals("UNKNOWN", fields["bodyOutcome"])
        assertEquals("NOT_REACHED", fields["cleanupOutcome"])
        assertEquals(false, fields["complete"])
        assertEquals(listOf("setup"), fields["failureOrigins"])
    }

    @Test
    fun failureOutsideAVerifiedPassingBodyIsNotHidden() {
        val finalization = AttemptFinalization()
        finalization.recordBody(TestStatus.PASS)
        finalization.beginCleanup()
        finalization.finishCleanup()

        val fields = finalization.terminalFields("test", IllegalStateException("legacy teardown"))

        assertEquals("FAIL", fields["outcome"])
        assertEquals(true, fields["complete"])
        assertEquals(listOf("outerRule"), fields["failureOrigins"])
    }

    @Test
    fun assumptionViolationRemainsASkipAfterVerifiedCleanup() {
        val finalization = AttemptFinalization()
        finalization.recordBody(TestStatus.SKIP)
        finalization.beginCleanup()
        finalization.finishCleanup()

        val fields = finalization.terminalFields("test", AssumptionViolatedException("not applicable"))

        assertEquals("SKIP", fields["outcome"])
        assertEquals("SKIP", fields["bodyOutcome"])
        assertEquals(true, fields["complete"])
        assertEquals(emptyList<String>(), fields["failureOrigins"])
    }

    @Test
    fun explicitCapabilityFailureIsInapplicableAndJUnitTreatsItAsAnAssumption() {
        val finalization = AttemptFinalization()
        var skipped: AssumptionViolatedException? = null
        val watcher =
            object : TestWatcher() {
                override fun skipped(e: AssumptionViolatedException, description: Description) {
                    skipped = e
                    finalization.recordBody(TestStatus.INAPPLICABLE)
                }
            }
        val statement =
            watcher.apply(
                object : Statement() {
                    override fun evaluate() {
                        requireUsableCamera(hasCameraFeature = false) {
                            throw AssertionError("A device without the camera feature should not be probed")
                        }
                    }
                },
                Description.EMPTY,
            )
        val failure = runCatching { statement.evaluate() }.exceptionOrNull()
        finalization.finishCleanup()

        val fields = finalization.terminalFields("test", finalization.failureAfterCleanup(failure))

        assertIs<EffInapplicable>(failure)
        assertSame(failure, skipped)
        assertEquals("INAPPLICABLE", fields["outcome"])
        assertEquals("INAPPLICABLE", fields["bodyOutcome"])
        assertEquals("inapplicable", fields["terminalFailureKind"])
        assertEquals("camera_unavailable", fields["terminalFailureReason"])
        assertEquals(true, fields["complete"])
        assertEquals(emptyList<String>(), fields["failureOrigins"])
    }

    @Test
    fun advertisedCameraWithNoServiceOrIdsFailsAsInfrastructure() {
        listOf(null, emptyArray<String>()).forEach { ids ->
            val failure = runCatching { requireUsableCamera(hasCameraFeature = true) { ids } }.exceptionOrNull()
            assertIs<EffInfraException>(failure)
            val finalization = AttemptFinalization()
            finalization.recordBody(TestStatus.FAIL)
            finalization.finishCleanup()

            val fields = finalization.terminalFields("test", failure)

            assertEquals("FAIL", fields["outcome"])
            assertEquals("infrastructure", fields["terminalFailureKind"])
            assertEquals("camera_service_unavailable", fields["terminalFailureReason"])
        }
    }

    @Test
    fun disconnectedCameraServicePreservesItsCause() {
        val disconnected = CameraAccessException(CameraAccessException.CAMERA_DISCONNECTED)
        val failure = runCatching {
            requireUsableCamera(hasCameraFeature = true) { throw disconnected }
        }
            .exceptionOrNull()

        assertIs<EffInfraException>(failure)
        assertSame(disconnected, failure.cause)
    }

    @Test
    fun advertisedUsableCameraMeetsTheRequirement() {
        requireUsableCamera(hasCameraFeature = true) { arrayOf("0") }
    }

    @Test
    fun aCleanupFailureTurnsAnInapplicableAttemptIntoAFailure() {
        val finalization = AttemptFinalization()
        val inapplicable = EffInapplicable("camera_unavailable", "This test requires a camera")
        finalization.recordBody(TestStatus.INAPPLICABLE)
        finalization.recordCleanupFailure("appData")
        finalization.finishCleanup()
        val failure = finalization.failureAfterCleanup(inapplicable)

        val fields = finalization.terminalFields("test", failure)

        assertIs<EffHarnessFailure>(failure)
        assertSame(inapplicable, failure.cause)
        assertEquals("FAIL", fields["outcome"])
        assertEquals("INAPPLICABLE", fields["bodyOutcome"])
        assertEquals("harness", fields["terminalFailureKind"])
        assertEquals(listOf("cleanup"), fields["failureOrigins"])
    }

    @Test
    fun resolutionFailuresCarryTheTypedReasonInTheTerminalRecord() {
        val finalization = AttemptFinalization()
        finalization.recordBody(TestStatus.FAIL)
        finalization.finishCleanup()

        val fields =
            finalization.terminalFields(
                "test",
                EffLocatorFailure(Failure.RESOLUTION_ERROR, "Selector lookup raised an error"),
            )

        assertEquals("FAIL", fields["outcome"])
        assertEquals("locator", fields["terminalFailureKind"])
        assertEquals(Failure.RESOLUTION_ERROR, fields["terminalFailureReason"])
    }

    @Test
    fun deviceDisconnectsCarryTheInfrastructureReasonInTheTerminalRecord() {
        val finalization = AttemptFinalization()
        finalization.recordBody(TestStatus.FAIL)
        finalization.finishCleanup()

        listOf(DeadObjectException(), RuntimeException(DeadSystemException())).forEach { failure ->
            val fields = finalization.terminalFields("test", failure)
            assertEquals("FAIL", fields["outcome"])
            assertEquals("infrastructure", fields["terminalFailureKind"])
            assertEquals("device_connection_lost", fields["terminalFailureReason"])
        }
    }
}
