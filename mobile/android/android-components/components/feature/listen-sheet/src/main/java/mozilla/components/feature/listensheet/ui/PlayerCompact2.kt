/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

package mozilla.components.feature.listensheet.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButtonDefaults
import androidx.compose.material3.MaterialTheme
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.tooling.preview.PreviewLightDark
import androidx.compose.ui.tooling.preview.PreviewParameter
import androidx.compose.ui.unit.dp
import mozilla.components.compose.base.button.IconButton
import mozilla.components.compose.base.theme.AcornTheme
import mozilla.components.feature.listensheet.ListenSheetAction
import mozilla.components.feature.listensheet.R
import mozilla.components.ui.icons.R as iconsR

/** Height of an AudioProgressBarType.Mini bar, exposed so callers can reserve room for it. */
internal val MiniAudioProgressBarHeight = 2.dp

@Composable
internal fun PlayerCompact2(
    article: ArticleDetails,
    playbackState: ListenSheetPlaybackState,
    onAction: (ListenSheetAction) -> Unit,
    modifier: Modifier = Modifier,
) {
    Column(modifier = modifier.fillMaxWidth()) {
        Row(
            modifier =
                Modifier.padding(
                        top = AcornTheme.layout.space.static100,
                        end = AcornTheme.layout.space.static100,
                    )
                    .fillMaxWidth(),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            IconButton(
                onClick = { onAction(ListenSheetAction.User.CloseClicked) },
                colors = IconButtonDefaults.iconButtonColors(containerColor = MaterialTheme.colorScheme.surface),
                contentDescription = stringResource(R.string.mozac_feature_listensheet_close),
                modifier = Modifier.testTag(PlayerControl.Close.testTag),
            ) {
                Icon(
                    painter = painterResource(iconsR.drawable.mozac_ic_cross_24),
                    tint = MaterialTheme.colorScheme.onSurface,
                    contentDescription = null,
                )
            }
            ArticleHeading(
                article = article,
                modifier =
                    Modifier.weight(1f)
                        .testTag(PlayerControl.Heading.testTag)
                        .heightIn(min = AcornTheme.layout.size.static600)
                        .clickable(
                            onClickLabel = stringResource(R.string.mozac_feature_listentopage_expand_player),
                            role = Role.Button,
                            onClick = { onAction(ListenSheetAction.User.ModeChanged(true)) },
                        ),
                shouldScrollTitle =
                    playbackState is ListenSheetPlaybackState.Playing ||
                        playbackState is ListenSheetPlaybackState.Buffering,
                playbackUiState = playbackState,
            )
            RewindButton(
                enabled = playbackState !is ListenSheetPlaybackState.Error,
                onAction = onAction,
            )
            PlayPauseButton(
                playbackUiState = playbackState,
                onButtonClicked = onAction,
            )
        }

        Spacer(modifier = Modifier.height(AcornTheme.layout.space.static50 + MiniAudioProgressBarHeight))
    }
}

@PreviewLightDark
@Composable
private fun PlayerCompactPreview(
    @PreviewParameter(PlaybackUIStatePreviewProvider::class) state: ListenSheetPlaybackState
) {
    AcornTheme {
        Box(modifier = Modifier.background(color = MaterialTheme.colorScheme.surface)) {
            PlayerCompact2(
                article = ArticleDetails(title = "Match Preview: Wrexham AFC vs Sunderland AFC", site = "source"),
                playbackState = state,
                onAction = {},
            )
        }
    }
}
