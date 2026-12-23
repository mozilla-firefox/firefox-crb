/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

package mozilla.components.concept.ttsplayback

import kotlin.time.Duration
import mozilla.components.concept.tts.Voice

/** A command for a [TtsPlaybackController]. */
sealed interface PlaybackCommand {
    /** Starts playback. The first one starts reading the article. */
    data object Play : PlaybackCommand

    /** Moves playback by [duration] in [direction], such as the rewind and forward buttons do. */
    data class Seek(val duration: Duration, val direction: SeekDirection) : PlaybackCommand

    /** Moves playback to [target], such as dragging the progress bar does. */
    data class Scrub(val target: ScrubTarget) : PlaybackCommand

    // QUESTION: Does a voice change keep the position in the article, as the current implementation does? Yes
    /** Reads the rest of the article in [newVoice]. */
    data class VoiceChanged(val newVoice: Voice) : PlaybackCommand
}

/** Which way a [PlaybackCommand.Seek] moves. */
enum class SeekDirection {
    Forward,
    Backward,
}

/** Where a [PlaybackCommand.Scrub] moves to. */
sealed interface ScrubTarget {
    /** [fraction] of the way through the article, from 0 to 1. */
    data class Fraction(val fraction: Float) : ScrubTarget

    /** [position] from the start of the article. */
    data class Position(val position: Duration) : ScrubTarget
}
