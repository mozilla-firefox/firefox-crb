/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

package mozilla.components.concept.ttsplayback

// QUESTION: A StateFlow keeps only its latest value. If two items are ready before the media layer collects, the media
//  layer does not see the first `ItemReady`. Is that acceptable, or do items need a separate flow?
// ANS: * sharedFlow

/** What the [TtsPlaybackController] is doing. */
sealed class PlaybackState {
    /** Nothing was asked for yet. */
    data object Idle : PlaybackState()

    /** The controller is making the next item. */
    data object Working : PlaybackState()

    /** [item] can be played. */
    data class ItemReady(val item: PlayableItem) : PlaybackState()

    // QUESTION: The diagram gives no type for the error. we want`PlaybackReport.PlaybackError`?
    /** The cannot make items, because of [error]. */
    data class Failed(val error: Throwable) : PlaybackState()
}
