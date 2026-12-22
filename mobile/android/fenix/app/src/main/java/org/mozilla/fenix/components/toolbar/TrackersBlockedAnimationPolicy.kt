/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

package org.mozilla.fenix.components.toolbar

import kotlin.time.Duration.Companion.hours
import mozilla.components.support.utils.DateTimeProvider
import mozilla.components.support.utils.DefaultDateTimeProvider
import org.mozilla.fenix.nimbus.TrackersBlockedAnimationMode

private val FULL_ANIMATION_WINDOW_TIME = 48.hours

/** The animations that can be shown in the toolbar for the trackers blocked on a page. */
enum class TrackersBlockedAnimationType {
    PILL,
    CHECK,
}

/**
 * Decides which trackers blocked animation should be shown.
 *
 * @param mode Returns the experiment branch of the current user.
 * @param installTimeMillis When the application was installed, in milliseconds since epoch, or `null` if unknown.
 * @param dateTimeProvider The [DateTimeProvider] used to get the current time.
 */
class TrackersBlockedAnimationPolicy(
    private val mode: () -> TrackersBlockedAnimationMode,
    private val installTimeMillis: Lazy<Long?>,
    private val dateTimeProvider: DateTimeProvider = DefaultDateTimeProvider(),
) {
    /**
     * Returns the animation to show now, or `null` if none should be shown.
     *
     * This may read the install time of the application, so it should not be called on the main thread.
     */
    fun resolve(): TrackersBlockedAnimationType? =
        when (mode()) {
            TrackersBlockedAnimationMode.CONTROL -> null
            TrackersBlockedAnimationMode.FULL_THEN_NONE ->
                TrackersBlockedAnimationType.PILL.takeIf { isRecentInstall() }
            TrackersBlockedAnimationMode.FULL_THEN_SUBTLE ->
                if (isRecentInstall()) TrackersBlockedAnimationType.PILL else TrackersBlockedAnimationType.CHECK
        }

    private fun isRecentInstall(): Boolean {
        val installTime = installTimeMillis.value ?: return false
        return dateTimeProvider.currentTimeMillis() - installTime in 0..FULL_ANIMATION_WINDOW_TIME.inWholeMilliseconds
    }
}
