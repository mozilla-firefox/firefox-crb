/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

package mozilla.components.concept.ttsplayback

import kotlinx.coroutines.flow.StateFlow

/**
 * Turns commands from the media layer into [PlayableItem]s for it to play, and keeps them in step with what the media
 * layer reports back.
 */
interface TtsPlaybackController {
    /** How far through the article playback is. */
    val clock: PlaybackClock

    /** What the controller is doing. */
    val playbackState: StateFlow<PlaybackState>

    /** Asks the controller to do [command]. */
    fun sendPlaybackCommand(command: PlaybackCommand)

    /**
     * Tells the controller what the media layer did with an item. The controller must know when items change, so that
     * it can keep [clock] in step and move the window of chunks it keeps ready.
     */
    fun sendPlaybackReport(report: PlaybackReport)
}
