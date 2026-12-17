/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

package mozilla.components.concept.tts

import java.io.File

/** Turns text into speech audio. */
interface TtsEngine {
    val maxInputLength: Int
    val engineName: String

    /**
     * Synthesizes [text], if successful returns the audio file, if failed returns Result.failure.
     *
     * @throws IllegalArgumentException if [text] is longer than [maxInputLength].
     */
    suspend fun synthesizeToFile(text: String): Result<File>

    /**
     * Reads everything synthesized from here on in [voice], which has to be one [VoiceProvider.listVoices] returned.
     *
     * The engine keeps the voice it was last given, so audio already made stays in the voice it was made with.
     *
     * @return A failure when the engine cannot read in [voice], in which case it keeps the voice it had.
     */
    suspend fun setVoice(voice: Voice): Result<Unit>

    /** Releases the engine. Nothing may be synthesized afterwards. */
    fun close()
}
