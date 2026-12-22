/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

package org.mozilla.fenix.components.toolbar

import java.util.concurrent.TimeUnit
import mozilla.components.support.utils.FakeDateTimeProvider
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Test
import org.mozilla.fenix.nimbus.TrackersBlockedAnimationMode

private const val NOW = 1_800_000_000_000L

class TrackersBlockedAnimationPolicyTest {

    @Test
    fun `GIVEN the control branch WHEN resolving THEN no animation is shown and the install time is not read`() {
        val installTime = lazy<Long?> { NOW }
        val policy =
            TrackersBlockedAnimationPolicy(
                mode = { TrackersBlockedAnimationMode.CONTROL },
                installTimeMillis = installTime,
                dateTimeProvider = FakeDateTimeProvider(currentTime = NOW),
            )

        assertNull(policy.resolve())
        assertFalse(installTime.isInitialized())
    }

    @Test
    fun `GIVEN an install one hour old WHEN resolving THEN both animation branches show the pill`() {
        assertPill(installedAt = NOW - TimeUnit.HOURS.toMillis(1))
    }

    @Test
    fun `GIVEN an install almost 48 hours old WHEN resolving THEN both animation branches show the pill`() {
        assertPill(installedAt = NOW - TimeUnit.HOURS.toMillis(47) - TimeUnit.MINUTES.toMillis(59))
    }

    @Test
    fun `GIVEN an install exactly 48 hours old WHEN resolving THEN both animation branches show the pill`() {
        assertPill(installedAt = NOW - TimeUnit.HOURS.toMillis(48))
    }

    @Test
    fun `GIVEN an install 49 hours old WHEN resolving THEN only the subtle branch shows the check`() {
        assertPastWindow(installedAt = NOW - TimeUnit.HOURS.toMillis(49))
    }

    @Test
    fun `GIVEN an unknown install time WHEN resolving THEN only the subtle branch shows the check`() {
        assertPastWindow(installedAt = null)
    }

    @Test
    fun `GIVEN an install time in the future WHEN resolving THEN only the subtle branch shows the check`() {
        assertPastWindow(installedAt = NOW + TimeUnit.HOURS.toMillis(1))
    }

    private fun assertPill(installedAt: Long?) {
        assertEquals(
            TrackersBlockedAnimationType.PILL,
            resolve(TrackersBlockedAnimationMode.FULL_THEN_NONE, installedAt),
        )
        assertEquals(
            TrackersBlockedAnimationType.PILL,
            resolve(TrackersBlockedAnimationMode.FULL_THEN_SUBTLE, installedAt),
        )
    }

    private fun assertPastWindow(installedAt: Long?) {
        assertNull(resolve(TrackersBlockedAnimationMode.FULL_THEN_NONE, installedAt))
        assertEquals(
            TrackersBlockedAnimationType.CHECK,
            resolve(TrackersBlockedAnimationMode.FULL_THEN_SUBTLE, installedAt),
        )
    }

    private fun resolve(
        mode: TrackersBlockedAnimationMode,
        installedAt: Long?,
    ) =
        TrackersBlockedAnimationPolicy(
                mode = { mode },
                installTimeMillis = lazyOf(installedAt),
                dateTimeProvider = FakeDateTimeProvider(currentTime = NOW),
            )
            .resolve()
}
