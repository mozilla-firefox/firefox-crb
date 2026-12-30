/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

package mozilla.components.feature.listensheet.ui

import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.SizeTransform
import androidx.compose.animation.core.CubicBezierEasing
import androidx.compose.animation.core.tween
import androidx.compose.animation.core.updateTransition
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.togetherWith
import androidx.compose.foundation.focusable
import androidx.compose.foundation.layout.Box
import androidx.compose.runtime.Composable
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.testTagsAsResourceId
import androidx.compose.ui.tooling.preview.PreviewLightDark
import androidx.compose.ui.unit.dp
import mozilla.components.compose.base.annotation.FlexibleWindowLightDarkPreview
import mozilla.components.compose.base.theme.AcornTheme
import mozilla.components.feature.listensheet.ListenSheetAction

/** Opacity of a player control that is present but not interactive. */
internal const val DISABLED_ALPHA = 0.38f
internal const val LISTEN_SHEET_PLAYER_CARD_TEST_TAG = "listenSheetPlayerCard"
private const val FADE_OUT_DURATION_MS = 50
private const val RESIZE_DURATION_MS = 150
private const val FADE_IN_DURATION_MS = 50

/** The width the player stops growing at, so that it does not stretch across a landscape phone or tablet window. */
internal val PlayerMaxWidth = 560.dp
private val EasingStandard = CubicBezierEasing(0.2f, 0f, 0f, 1f)
private val EasingStandardAccelerate = CubicBezierEasing(0.3f, 0f, 1f, 1f)
private val EasingStandardDecelerate = CubicBezierEasing(0f, 0f, 0f, 1f)

private val ContentEnter =
    fadeIn(
        animationSpec =
            tween(
                durationMillis = FADE_IN_DURATION_MS,
                delayMillis = FADE_OUT_DURATION_MS + RESIZE_DURATION_MS,
                easing = EasingStandardDecelerate,
            )
    )

private val ContentExit =
    fadeOut(
        animationSpec =
            tween(
                durationMillis = FADE_OUT_DURATION_MS,
                easing = EasingStandardAccelerate,
            )
    )

/**
 * Media player with controls for the Listen To Page feature.
 *
 * @param article What the player says about the article it reads.
 * @param playbackState The phase of playback, used to display the correct controls to the user.
 * @param onAction Invoked in response to a UI event.
 * @param modifier Optional modifier for further customisation of this player.
 */
@Composable
fun ListenSheet(
    article: ArticleDetails,
    playbackState: ListenSheetPlaybackState,
    playerExpanded: Boolean,
    onAction: (ListenSheetAction) -> Unit,
    modifier: Modifier = Modifier,
) {

    val transition = updateTransition(targetState = playerExpanded, label = "ListenSheet")
    val sheetFocusRequester = remember { FocusRequester() }
    val view = LocalView.current
    val focusMover = remember(view) { AccessibilityFocusMover(view) }
    // Read before the collapse is applied, while the expanded player's controls are still in the semantics tree.
    val controlToBeFocused =
        remember(playerExpanded) {
            if (playerExpanded) null else focusMover.focusedControl()?.compactCounterpart
        }

    SideEffect(Unit) {
        sheetFocusRequester.requestFocus()
    }
    Box(modifier = modifier.semantics { testTagsAsResourceId = true }.focusRequester(sheetFocusRequester).focusable()) {
        ListenPlayerCard {
            transition.AnimatedContent(
                transitionSpec = {
                    ContentEnter togetherWith
                        ContentExit using
                        SizeTransform { _, _ ->
                            tween(
                                durationMillis = RESIZE_DURATION_MS,
                                delayMillis = FADE_OUT_DURATION_MS,
                                easing = EasingStandard,
                            )
                        }
                },
                contentAlignment = Alignment.BottomStart,
            ) { isExpanded ->
                if (isExpanded) {
                    PlayerExpanded2(
                        article = article,
                        playbackState = playbackState,
                        onAction = onAction,
                        modifier = Modifier.inertWhileTransitioning(scope = this),
                    )
                } else {
                    PlayerCompact2(
                        article = article,
                        playbackState = playbackState,
                        onAction = onAction,
                        modifier = Modifier.inertWhileTransitioning(scope = this),
                    )
                    focusMover.MoveFocusWhenSettled(isSettled, controlToBeFocused)
                }
            }
        }
    }
}

@FlexibleWindowLightDarkPreview
@Composable
private fun ListenSheetCompactPreview() {
    AcornTheme {
        ListenSheetPreview(expanded = false)
    }
}

@FlexibleWindowLightDarkPreview
@Composable
private fun ListenSheetExpandedPreview() {
    AcornTheme {
        ListenSheetPreview(expanded = true)
    }
}

@PreviewLightDark
@Composable
private fun ListenSheetCompactUntitledPreview() {
    AcornTheme {
        ListenSheetPreview(expanded = false, title = null)
    }
}

@PreviewLightDark
@Composable
private fun ListenSheetExpandedUntitledPreview() {
    AcornTheme {
        ListenSheetPreview(expanded = true, title = null)
    }
}

@Composable
private fun ListenSheetPreview(expanded: Boolean, title: String? = "Match Preview: Wrexham AFC vs Sunderland AFC") {
    ListenSheet(
        article =
            ArticleDetails(
                title = title,
                site = "bbc.co.uk",
                url = "https://www.bbc.co.uk/sport/football/articles/c0l8m2y4kxpo",
            ),
        playbackState = ListenSheetPlaybackState.Playing,
        playerExpanded = expanded,
        onAction = {},
    )
}
