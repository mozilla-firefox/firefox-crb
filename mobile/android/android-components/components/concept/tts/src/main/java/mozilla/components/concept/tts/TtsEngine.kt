/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

package mozilla.components.concept.tts

import java.io.File

/** Turns text into speech audio. */
interface TtsEngine {
    val maxInputLength: Int

    /** The name of the engine that synthesizes. It may connect to the engine first, so it can suspend. */
    suspend fun engineName(): String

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

    /**
     * Releases what the engine holds, such as its connection to the process that synthesizes.
     *
     * Cancel the calls still in flight, and wait for them to finish, before closing: closing does not end them, and one
     * waiting for the engine to be ready can wait for good. The engine can be used again afterwards, and acquires what
     * it needs again when it is. It does not keep the voice it was given, so set one again before synthesizing.
     */
    fun close()
}
