/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

package mozilla.components.concept.ttsplayback

import kotlinx.coroutines.flow.StateFlow

/** How far through the article playback is. */
interface PlaybackClock {
    /** The part of the article that was played, from 0 to 1. */
    val fractionOfTimePassed: StateFlow<Float>
}
