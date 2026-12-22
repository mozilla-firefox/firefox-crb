/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

package mozilla.components.compose.browser.toolbar.utils

import androidx.annotation.VisibleForTesting
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.tween
import androidx.compose.runtime.Composable
import androidx.compose.runtime.State

@VisibleForTesting internal const val SEARCH_TRANSITION_DURATION_MILLIS = 250

/**
 * Returns the progress of the transition into search, from 0 (not searching) to 1 (searching).
 *
 * @param isSearching Whether search is active, which is what the progress transitions towards.
 */
@Composable
fun rememberSearchTransitionProgress(isSearching: Boolean): State<Float> =
    animateFloatAsState(
        targetValue = if (isSearching) 1f else 0f,
        animationSpec = tween(durationMillis = SEARCH_TRANSITION_DURATION_MILLIS),
        label = "searchTransition",
    )
