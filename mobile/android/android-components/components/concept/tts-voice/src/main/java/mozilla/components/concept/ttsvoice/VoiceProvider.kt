/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

package mozilla.components.concept.ttsvoice

/**
 * A source of the narrator voices a text-to-speech engine can read in.
 */
interface VoiceProvider {
    /**
     * Lists the voices usable without a network connection for the language of [languageTag], one per region and
     * best first.
     *
     * The region of [languageTag] is ignored, so an article in "en-US" is offered British, Australian and Indian
     * English alongside American English. Suspends until the engine is ready.
     *
     * @param languageTag The BCP 47 language tag of the text to be read.
     * @return The voices, or an empty list when the engine has none for the language or failed to start.
     */
    suspend fun listVoices(languageTag: String): List<Voice>
}
