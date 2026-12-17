/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

package mozilla.components.lib.ttsengine.android

import android.content.Context
import android.speech.tts.TextToSpeech
import kotlinx.coroutines.CompletableDeferred
import mozilla.components.concept.audiocache.AudioCache
import mozilla.components.concept.tts.TtsEngine
import mozilla.components.concept.tts.VoiceProvider

/**
 * The platform text-to-speech engine the user chose in the system settings.
 *
 * [engine] and [voiceProvider] share one binding to the platform engine, which is what makes a voice from
 * [voiceProvider] one that [engine] can read in. Build one per player rather than one of each half, and stop using
 * [voiceProvider] once [engine] is closed.
 *
 * @param context Used to bind the engine. Only its application context is kept, by the platform engine.
 * @param audioCache Where the synthesized audio files are written.
 */
class AndroidTts(context: Context, audioCache: AudioCache) {
    private val synthesizer: AndroidTtsSpeechSynthesizer

    init {
        // Created before the engine because TextToSpeech reports a failure to bind from inside its constructor.
        val started = CompletableDeferred<Int>()
        val tts = TextToSpeech(context.applicationContext) { status -> started.complete(status) }
        synthesizer = AndroidTtsSpeechSynthesizer(tts, started, audioCache)
    }

    val engine: TtsEngine = synthesizer

    val voiceProvider: VoiceProvider = AndroidVoiceProvider(synthesizer)
}
