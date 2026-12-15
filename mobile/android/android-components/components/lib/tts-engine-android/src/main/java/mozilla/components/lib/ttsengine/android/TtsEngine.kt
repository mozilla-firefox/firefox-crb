/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

package mozilla.components.lib.ttsengine.android

import mozilla.components.concept.ttsvoice.Voice
import mozilla.components.concept.ttsvoice.VoiceProvider
import java.io.File

/** Turns text into speech audio. */
interface TtsEngine {
    val maxInputLength: Int
    val enginePackageName: String

    /** Synthesizes [text] and returns the audio file, or throws on failure. */
    suspend fun synthesizeToFile(text: String): File

    /**
     * Reads everything synthesized from here on in [voice], which has to be one [VoiceProvider.listVoices] returned.
     *
     * The engine keeps the voice it was last given, so audio already made stays in the voice it was made with.
     */
    suspend fun setVoice(voice: Voice)

    /** Releases the engine. Nothing may be synthesized afterwards. */
    fun close()
}
