/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

package mozilla.components.lib.ttsengine.android

import android.speech.tts.TextToSpeech
import android.speech.tts.Voice as TtsVoice
import androidx.test.ext.junit.runners.AndroidJUnit4
import java.util.Locale
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.async
import kotlinx.coroutines.test.runTest
import mozilla.components.concept.audiocache.fake.FakeAudioCache
import mozilla.components.concept.tts.Voice
import mozilla.components.support.test.robolectric.testContext
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Shadows.shadowOf
import org.robolectric.shadows.ShadowTextToSpeech

private const val NOT_INSTALLED = TextToSpeech.Engine.KEY_FEATURE_NOT_INSTALLED

@RunWith(AndroidJUnit4::class)
class AndroidTtsSpeechSynthesizerTest {

    @After
    fun tearDown() {
        ShadowTextToSpeech.reset()
    }

    // The engine reports no voices at all until it has finished binding, and reports them as an empty list rather
    // than as a failure. Without the wait the lookup returns nothing for a language the engine does have voices for,
    // which reaches the user as a language it has no voice for.
    @Test
    fun `test that the lookup waits for the engine to finish binding`() = runTest {
        installVoice("en-us-gonzo", Locale.US)
        val started = CompletableDeferred<Int>()
        val synthesizer = synthesizer(started)

        val voices = async(start = CoroutineStart.UNDISPATCHED) { synthesizer.getAvailableOfflineVoices() }

        assertTrue(voices.isActive)

        started.complete(TextToSpeech.SUCCESS)

        assertEquals(listOf("en-us-gonzo"), voices.await().map { it.name })
    }

    @Test
    fun `test that an engine that fails to start offers no voices`() = runTest {
        installVoice("en-us-gonzo", Locale.US)

        assertEquals(emptyList<TtsVoice>(), synthesizerWith(TextToSpeech.ERROR).getAvailableOfflineVoices())
    }

    @Test
    fun `test that only the installed voices that need no network connection are offline`() = runTest {
        installVoice("en-us-offline", Locale.US)
        installVoice("en-us-network", Locale.US, requiresNetwork = true)
        installVoice("en-us-absent", Locale.US, features = setOf(NOT_INSTALLED))

        assertEquals(
            listOf("en-us-offline"),
            synthesizerWith(TextToSpeech.SUCCESS).getAvailableOfflineVoices().map { it.name },
        )
    }

    // Every language is returned: narrowing to the language of the article is the voice provider's job.
    @Test
    fun `test that the offline voices of every language are returned`() = runTest {
        installVoice("en-us-gonzo", Locale.US)
        installVoice("de-de-gonzo", Locale.GERMANY)

        assertEquals(
            setOf("en-us-gonzo", "de-de-gonzo"),
            synthesizerWith(TextToSpeech.SUCCESS).getAvailableOfflineVoices().map { it.name }.toSet(),
        )
    }

    @Test
    fun `test that a voice the engine has is the one it reads with`() = runTest {
        installVoice("en-us-gonzo", Locale.US)
        val synthesizer = synthesizerWith(TextToSpeech.SUCCESS)

        val result = synthesizer.setVoice(Voice("en-us-gonzo", Locale.US))

        assertTrue(result.isSuccess)
        assertEquals("en-us-gonzo", engineShadow().currentVoice.name)
    }

    // The platform lookup finds nothing rather than failing, so without the explicit failure the engine would go on
    // reading in the voice it already had and the caller would never learn that the one it asked for was gone.
    @Test
    fun `test that a voice the engine does not have fails and leaves the one it is reading with alone`() = runTest {
        installVoice("en-us-gonzo", Locale.US)
        val synthesizer = synthesizerWith(TextToSpeech.SUCCESS)
        synthesizer.setVoice(Voice("en-us-gonzo", Locale.US))

        val result = synthesizer.setVoice(Voice("en-us-uninstalled", Locale.US))

        assertEquals("en-us-uninstalled", (result.exceptionOrNull() as VoiceNotAvailableException).voiceId)
        assertEquals("en-us-gonzo", engineShadow().currentVoice.name)
    }

    @Test
    fun `test that setting a voice on an engine that fails to start fails with its status`() = runTest {
        installVoice("en-us-gonzo", Locale.US)

        val result = synthesizerWith(TextToSpeech.ERROR).setVoice(Voice("en-us-gonzo", Locale.US))

        assertEquals(TextToSpeech.ERROR, (result.exceptionOrNull() as SpeechSynthesisException).errorCode)
    }

    private fun synthesizerWith(engineStatus: Int) = synthesizer(CompletableDeferred(engineStatus))

    private fun synthesizer(started: CompletableDeferred<Int>) =
        AndroidTtsSpeechSynthesizer(
            tts = TextToSpeech(testContext) {},
            started = started,
            audioCache = FakeAudioCache(),
            ioDispatcher = Dispatchers.Unconfined,
        )

    private fun engineShadow(): ShadowTextToSpeech = shadowOf(ShadowTextToSpeech.getLastTextToSpeechInstance())

    private fun installVoice(
        name: String,
        locale: Locale,
        requiresNetwork: Boolean = false,
        features: Set<String> = emptySet(),
    ) =
        ShadowTextToSpeech.addVoice(
            TtsVoice(name, locale, TtsVoice.QUALITY_NORMAL, TtsVoice.LATENCY_NORMAL, requiresNetwork, features)
        )
}
