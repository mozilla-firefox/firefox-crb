/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

package mozilla.components.concept.ttsplayback

/**
 * Something the player did with one [PlayableItem].
 *
 * The player knows nothing beyond its playlist, so it reports when items change for whoever owns the content to keep
 * its own position in sync and decide what to synthesize next.
 *
 * For each item, [ItemStarted] comes first and [ItemEnded] or [ItemFailed] comes last, with any number of
 * [ItemPositionUpdated] in between.
 *
 * @property id The [PlayableItem.id] of the item the report is about.
 */
sealed interface PlaybackReport {
    val id: String

    /** The item began playing, either because its playlist started with it or because the item before it ended. */
    data class ItemStarted(override val id: String) : PlaybackReport

    /**
     * The item played on to [positionMs]. Sent periodically while the audio plays, not on every change.
     *
     * @property positionMs How far into the item's audio playback is, measured from the start of the item.
     */
    data class ItemPositionUpdated(override val id: String, val positionMs: Long) : PlaybackReport

    /**
     * The item played to its end. When no [ItemStarted] follows, it was the last item queued and the player is waiting
     * for more.
     */
    data class ItemEnded(override val id: String) : PlaybackReport

    /** The item could not be played, for example because its file was reclaimed or could not be decoded. */
    data class ItemFailed(override val id: String) : PlaybackReport
}
