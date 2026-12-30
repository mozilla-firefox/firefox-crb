/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

package mozilla.components.feature.listensheet.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.tooling.preview.PreviewLightDark
import androidx.compose.ui.tooling.preview.PreviewParameter
import kotlinx.coroutines.delay
import mozilla.components.compose.base.button.IconButton
import mozilla.components.compose.base.theme.AcornTheme
import mozilla.components.compose.base.theme.surfaceContainerSelected
import mozilla.components.feature.listensheet.ListenSheetAction
import mozilla.components.feature.listensheet.R
import mozilla.components.ui.icons.R as iconsR

/** How long buffering lasts before the button shows it, so that the short buffering after most seeks does not flash. */
internal const val LOADING_INDICATOR_DELAY_MS = 300L

@Composable
internal fun PlayPauseButton(
    playbackUiState: ListenSheetPlaybackState,
    onButtonClicked: (ListenSheetAction) -> Unit,
    modifier: Modifier = Modifier,
) {
    val playButtonContentDescription =
        when (playbackUiState) {
            ListenSheetPlaybackState.Playing,
            ListenSheetPlaybackState.Buffering -> stringResource(R.string.mozac_feature_listensheet_pause)

            ListenSheetPlaybackState.Paused -> stringResource(R.string.mozac_feature_listensheet_play)
            is ListenSheetPlaybackState.Error -> playbackUiState.errorMessage
        }
    val buttonBackgroundColor =
        when (playbackUiState) {
            ListenSheetPlaybackState.Playing,
            ListenSheetPlaybackState.Buffering -> MaterialTheme.colorScheme.surfaceContainerSelected

            ListenSheetPlaybackState.Paused -> MaterialTheme.colorScheme.primary
            is ListenSheetPlaybackState.Error -> MaterialTheme.colorScheme.errorContainer
        }
    val icon =
        when (playbackUiState) {
            ListenSheetPlaybackState.Playing,
            ListenSheetPlaybackState.Buffering -> painterResource(iconsR.drawable.mozac_ic_pause_fill_24)

            ListenSheetPlaybackState.Paused -> painterResource(iconsR.drawable.mozac_ic_play_fill_24)
            is ListenSheetPlaybackState.Error -> painterResource(playbackUiState.displayIcon)
        }
    val iconTint =
        when (playbackUiState) {
            ListenSheetPlaybackState.Playing,
            ListenSheetPlaybackState.Buffering -> MaterialTheme.colorScheme.onSurface

            ListenSheetPlaybackState.Paused -> MaterialTheme.colorScheme.onPrimary
            is ListenSheetPlaybackState.Error -> MaterialTheme.colorScheme.onSurfaceVariant
        }

    var shouldShowLoading by remember { mutableStateOf(false) }
    LaunchedEffect(playbackUiState) {
        shouldShowLoading = false
        if (playbackUiState == ListenSheetPlaybackState.Buffering) {
            delay(LOADING_INDICATOR_DELAY_MS)
            shouldShowLoading = true
        }
    }

    IconButton(
        onClick = { onButtonClicked(ListenSheetAction.User.PlayPauseClicked) },
        // todo-bug-2079989: Support retries for certain errors
        enabled = playbackUiState !is ListenSheetPlaybackState.Error,
        contentDescription = playButtonContentDescription,
        modifier =
            modifier
                .background(
                    color = buttonBackgroundColor,
                    shape = CircleShape,
                )
                .testTag(PLAY_PAUSE_BUTTON_TEST_TAG),
    ) {
        if (shouldShowLoading) {
            CircularProgressIndicator(
                modifier = Modifier.size(AcornTheme.layout.size.static300).testTag(PLAY_PAUSE_BUTTON_LOADING_TEST_TAG),
                color = iconTint,
                strokeWidth = AcornTheme.layout.border.heavy,
            )
        } else {
            Icon(
                painter = icon,
                contentDescription = null,
                tint = iconTint,
            )
        }
    }
}

@PreviewLightDark
@Composable
private fun PlayPauseButtonPreview(
    @PreviewParameter(PlaybackUIStatePreviewProvider::class) state: ListenSheetPlaybackState
) {
    Box {
        PlayPauseButton(state, {})
    }
}
