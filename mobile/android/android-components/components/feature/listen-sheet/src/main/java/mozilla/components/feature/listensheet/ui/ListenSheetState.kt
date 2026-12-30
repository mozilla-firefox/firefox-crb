/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

package mozilla.components.feature.listensheet.ui

import androidx.compose.ui.tooling.preview.PreviewParameterProvider
import mozilla.components.lib.state.State
import mozilla.components.ui.icons.R as iconsR

// here
/**
 * The parts of [ListenState] that the player shows and that change only on user actions or playback phase changes. K
 *
 * @property article The article being read.
 * @property playerExpanded Whether the player is shown expanded or compact.
 * @property playbackState What the player is currently doing.
 * @property selectedPlaybackSpeed How fast the article is read.
 */
data class ListenSheetState(
    val article: ArticleDetails = ArticleDetails(),
    val playerExpanded: Boolean = true,
    val playbackState: ListenSheetPlaybackState = ListenSheetPlaybackState.Paused,
    val selectedPlaybackSpeed: PlaybackSpeed = PlaybackSpeed.X1,
    val voiceList: List<String> = emptyList(),
    val selectedVoice: String = "",
) : State

/**
 * What the player says about the article it reads.
 *
 * @property title The article title, or `null` when the page has none.
 * @property site The site the article is from, shown under the title.
 * @property url The article's url, shown in full in place of the title when there is no title.
 */
data class ArticleDetails(val title: String? = null, val site: String? = null, val url: String? = null) {
    internal val hasTitle: Boolean
        get() = !title.isNullOrBlank()

    internal val heading: String?
        get() = if (hasTitle) title else url
}

/** What the player is currently doing, which decides the controls it shows. */
sealed class ListenSheetPlaybackState {
    /** Waiting for audio of the article to be ready before it can be read out. */
    data object Buffering : ListenSheetPlaybackState()

    /** The article is being read out. */
    data object Playing : ListenSheetPlaybackState()

    /** Reading is paused and can be resumed. */
    data object Paused : ListenSheetPlaybackState()

    /**
     * The article cannot be read out because something went wrong.
     *
     * @property errorMessage The message that tells the user what went wrong.
     * @property displayIcon The drawable resource shown on the play/pause button in place of the play or pause icon.
     */
    data class Error(val errorMessage: String, val displayIcon: Int) : ListenSheetPlaybackState()
}

/**
 * How fast an article is read out, as a multiple of the speed the voice reads at.
 *
 * @property multiplier What the player is set to.
 */
enum class PlaybackSpeed(val multiplier: Float) {
    X0_25(0.25f),
    X0_5(0.5f),
    X0_75(0.75f),
    X1(1f),
    X1_25(1.25f),
    X1_5(1.5f),
    X1_75(1.75f),
    X2(2f),
}

internal class PlaybackUIStatePreviewProvider : PreviewParameterProvider<ListenSheetPlaybackState> {
    val data =
        listOf(
            "Playing" to ListenSheetPlaybackState.Playing,
            "Buffering" to ListenSheetPlaybackState.Buffering,
            "Paused" to ListenSheetPlaybackState.Paused,
            "Error:PlaybackFailed" to
                ListenSheetPlaybackState.Error(
                    "Error:PlaybackFailed",
                    iconsR.drawable.mozac_ic_warning_fill_24,
                ),
            "Error:SynthesisFailed" to
                ListenSheetPlaybackState.Error(
                    "Error:SynthesisFailed",
                    iconsR.drawable.mozac_ic_warning_fill_24,
                ),
            "Error:NoOfflineVoice" to
                ListenSheetPlaybackState.Error(
                    "Error:NoOfflineVoice",
                    iconsR.drawable.mozac_ic_warning_fill_24,
                ),
            "Error:ContentUnavailable" to
                ListenSheetPlaybackState.Error(
                    "Error:ContentUnavailable",
                    iconsR.drawable.mozac_ic_warning_fill_24,
                ),
        )

    override val values: Sequence<ListenSheetPlaybackState>
        get() = data.map { it.second }.asSequence()

    override fun getDisplayName(index: Int): String? {
        return data[index].first
    }
}
