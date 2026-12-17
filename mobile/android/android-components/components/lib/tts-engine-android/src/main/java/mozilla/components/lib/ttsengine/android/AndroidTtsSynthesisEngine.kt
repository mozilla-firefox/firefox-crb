/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

package mozilla.components.lib.ttsengine.android

import android.os.Bundle
import android.speech.tts.TextToSpeech
import android.speech.tts.TextToSpeech.ERROR_NETWORK
import android.speech.tts.TextToSpeech.ERROR_NETWORK_TIMEOUT
import android.speech.tts.UtteranceProgressListener
import android.speech.tts.Voice as TtsVoice
import java.io.File
import java.util.UUID
import java.util.concurrent.ConcurrentHashMap
import kotlin.coroutines.resume
import kotlin.coroutines.resumeWithException
import kotlin.time.Duration.Companion.seconds
import kotlinx.coroutines.CancellableContinuation
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.Deferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull
import mozilla.components.concept.audiocache.AudioCache
import mozilla.components.concept.tts.TtsEngine
import mozilla.components.concept.tts.Voice

internal val SYNTHESIS_TIMEOUT = 60.seconds

/**
 * Thrown when the speech engine fails.
 *
 * @param errorCode One of the `TextToSpeech.ERROR_*` constants, or the status from a failed engine start.
 */
class SpeechSynthesisException(val errorCode: Int) : Exception("Speech synthesis failed with error code $errorCode")

/** Thrown when the speech engine fails synthesis specifically because an offline voice could not be found. */
class NoOfflineVoiceAvailableException : Exception("Could not find offline voice while attempting speech synthesis")

/**
 * Returned when the engine has no voice named [voiceId], for example because it was uninstalled after it was listed.
 */
class VoiceNotAvailableException(val voiceId: String) : Exception("The speech engine has no voice named $voiceId")

/**
 * [TtsEngine] backed by the platform [TextToSpeech] engine, which is the one the user chose in the system settings.
 *
 * @param tts The platform engine.
 * @param started Completed with the status [tts] reports to its `OnInitListener`. The engine binds asynchronously and
 *   fails every request made before it has, so each request waits for this rather than relying on a prepare() a caller
 *   could forget.
 * @param audioCache Where the audio files are written.
 * @param ioDispatcher The dispatcher the request runs on. `TextToSpeech.synthesizeToFile` reads and writes the disk
 *   before it hands the work to the engine, so it cannot run on the caller's thread: callers dispatch on
 *   `Dispatchers.Main`, where that trips StrictMode.
 */
internal class AndroidTtsSpeechSynthesizer(
    private val tts: TextToSpeech,
    private val started: Deferred<Int>,
    private val audioCache: AudioCache,
    private val ioDispatcher: CoroutineDispatcher = Dispatchers.IO,
) : TtsEngine, OfflineVoiceSource {

    // The requests the engine is working on, by utterance id. The engine keeps one listener for all of them, so the
    // listener cannot belong to a request: setting it per request drops the callbacks of the request before it and
    // leaves that coroutine suspended for good.
    private val requests = ConcurrentHashMap<String, Request>()

    init {
        tts.setOnUtteranceProgressListener(
            object : UtteranceProgressListener() {
                override fun onStart(startedId: String?) = Unit

                override fun onDone(doneId: String?) = finish(doneId) { it.continuation.resume(it.file) }

                @Deprecated("Kept because some engines only call the one-argument overload.")
                override fun onError(errorId: String?) = onError(errorId, TextToSpeech.ERROR)

                override fun onError(errorId: String?, errorCode: Int) =
                    finish(errorId) { it.continuation.resumeWithException(SpeechSynthesisException(errorCode)) }
            }
        )
    }

    override val maxInputLength: Int
        get() = TextToSpeech.getMaxSpeechInputLength()

    override val engineName: String
        get() = tts.defaultEngine

    override suspend fun synthesizeToFile(text: String): Result<File> {
        val status = started.await()
        if (status != TextToSpeech.SUCCESS) {
            return Result.failure(SpeechSynthesisException(status))
        }
        require(text.length <= maxInputLength) {
            "Text of ${text.length} characters exceeds the engine limit of $maxInputLength"
        }

        val utteranceId = UUID.randomUUID().toString()
        val file = audioCache.create(utteranceId)
        return try {
            val synthesized =
                withContext(ioDispatcher) {
                    val synthesized =
                        withTimeoutOrNull(SYNTHESIS_TIMEOUT) {
                            awaitSynthesis(text, file, utteranceId)
                        }
                    if (synthesized == null) {
                        throw SpeechSynthesisException(TextToSpeech.ERROR_SERVICE)
                    }
                    synthesized
                }
            Result.success(synthesized)
        } catch (e: SpeechSynthesisException) {
            audioCache.delete(file)
            when (e.errorCode) {
                ERROR_NETWORK_TIMEOUT,
                ERROR_NETWORK -> Result.failure(NoOfflineVoiceAvailableException())

                else -> Result.failure(e)
            }
        }
    }

    override fun close() {
        tts.stop()
        tts.shutdown()
    }

    // Looking the voice up is a call into another process, so it runs off the caller's thread.
    override suspend fun setVoice(voice: Voice): Result<Unit> {
        val status = started.await()
        if (status != TextToSpeech.SUCCESS) {
            return Result.failure(SpeechSynthesisException(status))
        }

        return withContext(ioDispatcher) {
            val match =
                runCatching { tts.voices }.getOrNull().orEmpty().firstOrNull { it.name == voice.id }
                    ?: return@withContext Result.failure(VoiceNotAvailableException(voice.id))

            when (val result = tts.setVoice(match)) {
                TextToSpeech.SUCCESS -> Result.success(Unit)
                else -> Result.failure(SpeechSynthesisException(result))
            }
        }
    }

    // A voice is offline when it both does not require a network connection and is already installed. Asking the
    // engine for its voices is a call into another process, so it runs off the caller's thread.
    override suspend fun getAvailableOfflineVoices(): List<TtsVoice> {
        if (started.await() != TextToSpeech.SUCCESS) {
            return emptyList()
        }

        return withContext(ioDispatcher) {
            runCatching { tts.voices.orEmpty().filter { it.isAvailableOffline() } }.getOrDefault(emptyList())
        }
    }

    /**
     * Runs one request and suspends until the engine reports the result.
     *
     * Failure is reported back to [synthesizeToFile] rather than handled here: the listener runs on an engine thread
     * and cleaning up the file has to happen in a coroutine.
     */
    private suspend fun awaitSynthesis(
        text: String,
        file: File,
        utteranceId: String,
    ): File = suspendCancellableCoroutine { continuation ->
        requests[utteranceId] = Request(file, continuation)

        val result = tts.synthesizeToFile(text, Bundle(), file, utteranceId)
        if (result != TextToSpeech.SUCCESS) {
            finish(utteranceId) { it.continuation.resumeWithException(SpeechSynthesisException(result)) }
            return@suspendCancellableCoroutine
        }

        continuation.invokeOnCancellation {
            requests.remove(utteranceId)

            // The engine has no way to cancel one utterance: stop() drops everything it holds. So a caller must not
            // run two requests at once and then cancel one of them.
            //
            // Deliberately leaves the file behind: cancellation can arrive on the main thread and deleting reads the
            // disk. The abandoned file is in the cache directory and goes with the next clear().
            tts.stop()
        }
    }

    /**
     * Hands the request for [utteranceId] its [result], if it has not been given one already.
     *
     * The engine can report one failure twice, by returning an error and by calling the listener. Taking the request
     * out of [requests] is what makes the first report the only one: resuming a continuation twice throws
     * IllegalStateException, which then masks the real error.
     */
    private fun finish(utteranceId: String?, result: (Request) -> Unit) {
        requests.remove(utteranceId ?: return)?.let(result)
    }

    /** One request the engine has been given, waiting for the engine to report on it. */
    private class Request(val file: File, val continuation: CancellableContinuation<File>)

    private fun TtsVoice.isAvailableOffline() =
        !isNetworkConnectionRequired && features.orEmpty().none { it == TextToSpeech.Engine.KEY_FEATURE_NOT_INSTALLED }
}
