/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

package mozilla.components.compose.browser.toolbar.utils

import androidx.annotation.VisibleForTesting
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.tween
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.ime
import androidx.compose.foundation.layout.imeAnimationSource
import androidx.compose.foundation.layout.imeAnimationTarget
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.State
import androidx.compose.runtime.remember
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.platform.LocalDensity
import kotlin.math.abs
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.takeWhile
import kotlinx.coroutines.launch

@VisibleForTesting internal const val SEARCH_TRANSITION_FALLBACK_DURATION_MILLIS = 250

/**
 * Returns the progress of the transition into search, from 0 (not searching) to 1 (searching).
 *
 * The progress follows the keyboard while it animates towards the matching state (opening when entering search, closing
 * when leaving it). Otherwise, like with a hardware keyboard, it animates over a fixed duration.
 *
 * @param isSearching Whether search is active, which is what the progress transitions towards.
 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
fun rememberSearchTransitionProgress(isSearching: Boolean): State<Float> {
    val density = LocalDensity.current
    val imeCurrent = WindowInsets.ime
    val imeSource = WindowInsets.imeAnimationSource
    val imeTarget = WindowInsets.imeAnimationTarget
    val progress = remember { Animatable(if (isSearching) 1f else 0f) }

    LaunchedEffect(isSearching) {
        val end = if (isSearching) 1f else 0f
        val keyboardProgress = snapshotFlow {
            keyboardProgressTowards(
                isOpening = isSearching,
                source = imeSource.getBottom(density),
                target = imeTarget.getBottom(density),
                current = imeCurrent.getBottom(density),
            )
        }

        coroutineScope {
            val fallback = launch { progress.animateTo(end, tween(SEARCH_TRANSITION_FALLBACK_DURATION_MILLIS)) }
            val keyboardSync = launch {
                keyboardProgress.first { it != null }
                fallback.cancel()
                val start = progress.value
                keyboardProgress
                    .takeWhile { it != null }
                    .collect { fraction ->
                        progress.snapTo(start + (end - start) * (fraction ?: 1f))
                    }
                // The keyboard stopped or reversed before the end of its animation.
                val remainingMillis = (abs(end - progress.value) * SEARCH_TRANSITION_FALLBACK_DURATION_MILLIS).toInt()
                progress.animateTo(end, tween(remainingMillis))
            }
            fallback.join()
            if (!fallback.isCancelled) keyboardSync.cancel()
        }
    }

    return progress.asState()
}

/**
 * Returns how far the keyboard is in its animation, from 0 to 1, or `null` if it is not animating in the expected
 * direction.
 *
 * @param isOpening Whether the keyboard is expected to be opening rather than closing.
 * @param source Keyboard height at the start of its animation.
 * @param target Keyboard height at the end of its animation.
 * @param current Current keyboard height.
 */
@VisibleForTesting
internal fun keyboardProgressTowards(isOpening: Boolean, source: Int, target: Int, current: Int): Float? {
    val isAnimatingTowards = if (isOpening) target > source else target < source
    if (!isAnimatingTowards) return null
    val travelled = if (isOpening) current - source else source - current
    return (travelled.toFloat() / abs(target - source)).coerceIn(0f, 1f)
}
