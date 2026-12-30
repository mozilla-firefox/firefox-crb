/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

package mozilla.components.feature.listensheet.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.tooling.preview.PreviewLightDark
import androidx.compose.ui.tooling.preview.PreviewParameter
import androidx.compose.ui.unit.LayoutDirection
import mozilla.components.compose.base.button.IconButton
import mozilla.components.compose.base.theme.AcornTheme
import mozilla.components.feature.listensheet.ListenSheetAction
import mozilla.components.feature.listensheet.R
import mozilla.components.ui.icons.R as iconsR

/** Listen to page audio player controls */
@Composable
internal fun PlaybackControls(
    playbackUiState: ListenSheetPlaybackState,
    onAction: (ListenSheetAction) -> Unit,
    modifier: Modifier = Modifier,
) {

    val buttonsEnabled = playbackUiState !is ListenSheetPlaybackState.Error
    Row(
        modifier =
            modifier
                .padding(
                    start = AcornTheme.layout.space.static100,
                    end = AcornTheme.layout.space.static100,
                    bottom = AcornTheme.layout.space.static150,
                )
                .fillMaxWidth(),
        horizontalArrangement = Arrangement.SpaceBetween,
        verticalAlignment = Alignment.CenterVertically,
    ) {

        // Media player controls are always LTR:
        // https://m3.material.io/foundations/layout/bidirectionality-rtl
        CompositionLocalProvider(LocalLayoutDirection provides LayoutDirection.Ltr) {
            CenterControls(
                playbackUiState = playbackUiState,
                buttonsEnabled = buttonsEnabled,
                onAction = onAction,
            )
        }
    }
}

@Composable
private fun CenterControls(
    playbackUiState: ListenSheetPlaybackState,
    buttonsEnabled: Boolean,
    onAction: (ListenSheetAction) -> Unit,
    modifier: Modifier = Modifier,
) {
    Row(
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(AcornTheme.layout.space.static150),
        modifier = modifier,
    ) {
        RewindButton(
            enabled = buttonsEnabled,
            onAction = onAction,
        )
        // Play/Pause
        PlayPauseButton(
            playbackUiState = playbackUiState,
            onButtonClicked = onAction,
            modifier = Modifier.size(AcornTheme.layout.size.static800),
        )
        // Forward
        IconButton(
            enabled = buttonsEnabled,
            onClick = { onAction(ListenSheetAction.User.ForwardClicked) },
            contentDescription = stringResource(R.string.mozac_feature_listensheet_forward_30_sec),
            modifier = Modifier.testTag(PlayerControl.Forward.testTag),
        ) {
            // Speed icon hardcoded as of now
            Icon(
                painter = painterResource(iconsR.drawable.mozac_ic_playback_forward_24),
                contentDescription = null,
            )
        }
    }
}

@Composable
internal fun RewindButton(
    // TODO hardcoded, change to article progress
    hasPlayedMoreThanOneSec: Boolean = true,
    onAction: (ListenSheetAction) -> Unit,
    enabled: Boolean,
) {
    val hasPlayed by remember {
        // at least one second has played
        derivedStateOf { hasPlayedMoreThanOneSec }
    }
    // button is enabled only in non-error state and when audio has played for at least 1 sec
    val displayAsEnabled = enabled && hasPlayed
    IconButton(
        enabled = displayAsEnabled,
        onClick = { onAction(ListenSheetAction.User.RewindClicked) },
        contentDescription = stringResource(R.string.mozac_feature_listensheet_back_10_sec),
        modifier = Modifier.testTag(PlayerControl.Rewind.testTag),
    ) {
        Icon(
            painter = painterResource(iconsR.drawable.mozac_ic_playback_rewind_24),
            contentDescription = null,
        )
    }
}

@PreviewLightDark
@Composable
private fun PlaybackControlsPreview(
    @PreviewParameter(PlaybackUIStatePreviewProvider::class) state: ListenSheetPlaybackState
) {
    AcornTheme {
        Box(modifier = Modifier.background(color = MaterialTheme.colorScheme.surface)) {
            PlaybackControls(
                playbackUiState = state,
                onAction = {},
                modifier = Modifier,
            )
        }
    }
}
