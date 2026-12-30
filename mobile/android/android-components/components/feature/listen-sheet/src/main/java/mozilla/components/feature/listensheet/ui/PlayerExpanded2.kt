/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

package mozilla.components.feature.listensheet.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.tooling.preview.Preview
import androidx.compose.ui.tooling.preview.PreviewLightDark
import androidx.compose.ui.tooling.preview.PreviewParameter
import mozilla.components.compose.base.button.IconButton
import mozilla.components.compose.base.theme.AcornTheme
import mozilla.components.feature.listensheet.ListenSheetAction
import mozilla.components.feature.listensheet.R
import mozilla.components.ui.icons.R as iconsR

@Composable
internal fun PlayerExpanded2(
    article: ArticleDetails,
    playbackState: ListenSheetPlaybackState,
    onAction: (ListenSheetAction) -> Unit,
    modifier: Modifier = Modifier,
) {
    Column(modifier = modifier) {
        Row(
            modifier =
                Modifier.padding(
                        top = AcornTheme.layout.space.static50,
                        start = AcornTheme.layout.space.static25,
                        end = AcornTheme.layout.space.static200,
                    )
                    .fillMaxWidth(),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            IconButton(
                onClick = { onAction(ListenSheetAction.User.CloseClicked) },
                contentDescription = stringResource(R.string.mozac_feature_listensheet_close),
                modifier = Modifier.testTag(PlayerControl.Close.testTag),
            ) {
                Icon(
                    painter = painterResource(iconsR.drawable.mozac_ic_cross_24),
                    contentDescription = null,
                )
            }
            ArticleHeading(
                article = article,
                modifier = Modifier.testTag(PlayerControl.Heading.testTag),
                playbackUiState = playbackState,
                shouldScrollTitle =
                    playbackState is ListenSheetPlaybackState.Playing ||
                        playbackState is ListenSheetPlaybackState.Buffering,
            )
        }
        PlaybackControls(
            playbackUiState = playbackState,
            onAction = onAction,
        )
    }
}

@PreviewLightDark
@Preview(name = "RTL - Arabic", locale = "ar")
@Composable
private fun PlayerExpandedPreview(
    @PreviewParameter(PlaybackUIStatePreviewProvider::class) state: ListenSheetPlaybackState
) {
    AcornTheme {
        Box(modifier = Modifier.background(color = MaterialTheme.colorScheme.surface)) {
            PlayerExpanded2(
                article = ArticleDetails(title = "Match Preview: Wrexham AFC vs Sunderland AFC", site = "source"),
                playbackState = state,
                onAction = {},
                modifier = Modifier,
            )
        }
    }
}
