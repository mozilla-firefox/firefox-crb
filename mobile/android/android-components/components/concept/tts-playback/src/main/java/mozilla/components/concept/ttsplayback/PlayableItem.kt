/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

package mozilla.components.concept.ttsplayback

import java.io.File

/**
 * One piece of synthesized audio in a playlist.
 *
 * @property id Identifies the item in the player's reports and in requests to seek to it. Unique within one playlist.
 * @property file Where the audio is.
 * @property durationMs How long the audio lasts, or `null` when it was not measured and the player has to find out.
 * @property positionToPlayMs How many milliseconds into this item's own audio to start playing. Only honoured for the
 *   item a playlist starts with: an item queued behind others always plays from 0.
 */
data class PlayableItem(
    val id: String,
    val file: File,
    val durationMs: Long? = null,
    val positionToPlayMs: Long = 0,
) {
    init {
        require(durationMs == null || durationMs >= 0) { "durationMs cannot be negative, was $durationMs" }
        require(positionToPlayMs >= 0) { "positionToPlayMs cannot be negative, was $positionToPlayMs" }
        require(durationMs == null || positionToPlayMs <= durationMs) {
            "positionToPlayMs $positionToPlayMs is past the end of the item, which lasts $durationMs"
        }
    }
}
