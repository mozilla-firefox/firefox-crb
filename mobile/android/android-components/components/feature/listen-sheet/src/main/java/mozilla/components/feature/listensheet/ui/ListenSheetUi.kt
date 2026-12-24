/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

package mozilla.components.feature.listensheet.ui

import androidx.compose.foundation.focusable
import androidx.compose.foundation.layout.Box
import androidx.compose.runtime.Composable
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.testTagsAsResourceId
import androidx.compose.ui.tooling.preview.PreviewLightDark
import androidx.compose.ui.unit.dp
import mozilla.components.compose.base.annotation.FlexibleWindowLightDarkPreview
import mozilla.components.compose.base.theme.AcornTheme

internal const val LISTEN_SHEET_PLAYER_CARD_TEST_TAG = "listenSheetPlayerCard"

/** The width the player stops growing at, so that it does not stretch across a landscape phone or tablet window. */
internal val PlayerMaxWidth = 560.dp

/**
 * Media player with controls for the Listen To Page feature.
 *
 * @param article What the player says about the article it reads.
 * @param playbackPhase The phase of playback, used to display the correct controls to the user.
 * @param onAction Invoked in response to a UI event.
 * @param modifier Optional modifier for further customisation of this player.
 */
@Composable
fun ListenSheet(
    article: ArticleDetails,
    playbackPhase: ListenSheetPlaybackState,
    onAction: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val sheetFocusRequester = remember { FocusRequester() }

    SideEffect(Unit) {
        sheetFocusRequester.requestFocus()
    }
    Box(modifier = modifier.semantics { testTagsAsResourceId = true }.focusRequester(sheetFocusRequester).focusable()) {
        ListenPlayerCard {
            PlayerExpanded2(
                article = article,
                playbackState = playbackPhase,
                onAction = onAction,
            )
        }
    }
}

@FlexibleWindowLightDarkPreview
@Composable
private fun ListenSheetExpandedPreview() {
    AcornTheme {
        ListenSheetPreview()
    }
}

@PreviewLightDark
@Composable
private fun ListenSheetExpandedUntitledPreview() {
    AcornTheme {
        ListenSheetPreview(title = null)
    }
}

@Composable
private fun ListenSheetPreview(title: String? = "Match Preview: Wrexham AFC vs Sunderland AFC") {
    ListenSheet(
        article =
            ArticleDetails(
                title = title,
                site = "bbc.co.uk",
                url = "https://www.bbc.co.uk/sport/football/articles/c0l8m2y4kxpo",
            ),
        playbackPhase = ListenSheetPlaybackState.Playing,
        onAction = {},
    )
}
