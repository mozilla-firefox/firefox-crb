/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

package mozilla.components.lib.ttsplayback.chunked

import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import mozilla.components.concept.audiocache.AudioCache
import mozilla.components.concept.tts.TtsEngine
import mozilla.components.concept.ttsplayback.PlayableItem
import mozilla.components.concept.ttsplayback.PlayableItemId
import mozilla.components.concept.ttsplayback.PlaybackClock
import mozilla.components.concept.ttsplayback.PlaybackCommand
import mozilla.components.concept.ttsplayback.PlaybackReport
import mozilla.components.concept.ttsplayback.PlaybackState
import mozilla.components.concept.ttsplayback.TtsPlaybackController

/** Thrown when the article holds nothing that can be read out loud. */
class NothingToReadException : Exception("The article has no words to read out")

/**
 * A [TtsPlaybackController] that splits the article into chunks and synthesizes them one at a time.
 *
 * @param text The article to read.
 * @param languageTag The BCP 47 language of [text]. The chunker uses it to find the sentences.
 * @param engine Synthesizes each chunk.
 * @param audioCache Keeps the audio of each chunk.
 * @param scope Runs the synthesis work.
 * @param chunker Splits [text] into chunks.
 * @param workDispatcher Runs the chunking, which is too slow for the thread [scope] runs on.
 */
class TtsChunkedPlaybackController
internal constructor(
    private val text: String,
    private val languageTag: String,
    private val engine: TtsEngine,
    private val audioCache: AudioCache,
    private val scope: CoroutineScope,
    private val chunker: Chunker,
    private val workDispatcher: CoroutineDispatcher,
) : TtsPlaybackController {

    /**
     * @param text The article to read.
     * @param languageTag The BCP 47 language of [text]. The chunker uses it to find the sentences.
     * @param engine Synthesizes each chunk.
     * @param audioCache Keeps the audio of each chunk.
     * @param scope Runs the synthesis work.
     */
    constructor(
        text: String,
        languageTag: String,
        engine: TtsEngine,
        audioCache: AudioCache,
        scope: CoroutineScope,
    ) : this(
        text = text,
        languageTag = languageTag,
        engine = engine,
        audioCache = audioCache,
        scope = scope,
        chunker = AndroidChunker(),
        workDispatcher = Dispatchers.Default,
    )

    private val _playbackState = MutableStateFlow<PlaybackState>(PlaybackState.Idle)
    override val playbackState: StateFlow<PlaybackState> = _playbackState.asStateFlow()

    override val clock: PlaybackClock =
        object : PlaybackClock {
            override val fractionOfTimePassed: StateFlow<Float> = MutableStateFlow(0f).asStateFlow()
        }

    // The item the media layer last reported as started.
    private var currentItemId: PlayableItemId? = null

    override fun sendPlaybackCommand(command: PlaybackCommand) {
        when (command) {
            PlaybackCommand.Play -> onPlay()
            // I'm guessing this bug covers only Play and Pause. The rest come in later bugs?
            is PlaybackCommand.Seek,
            is PlaybackCommand.Scrub,
            is PlaybackCommand.VoiceChanged -> TODO("Not in slice 0")
        }
    }

    override fun sendPlaybackReport(report: PlaybackReport) {
        when (report) {
            is PlaybackReport.ItemStarted -> currentItemId = report.id
            is PlaybackReport.ItemPositionUpdated,
            is PlaybackReport.ItemEnded,
            is PlaybackReport.ItemFailed -> Unit
        }
    }

    /**
     * The first `Play` splits the article, synthesizes the first chunk and gives it to the media layer. A `Play` after
     * a `Pause` continues.
     */
    private fun onPlay() {
        if (currentItemId == null) {
            val itemId = PlayableItemId.new()
            currentItemId = itemId
            synthesizeOpening(itemId)
        }
    }

    /** Synthesizes the opening of the article, which is one short sentence so that the audio starts soon. */
    private fun synthesizeOpening(itemId: PlayableItemId) {

        scope.launch {
            val split =
                withContext(workDispatcher) {
                    chunker.splitFirstSentence(text, languageTag, engine.maxInputLength)
                }
            // A first sentence that is too long for the engine comes in more than one part. Only the first part is
            // synthesized here. The others come with the work for the next chunks.
            val opening = split.firstChunks.firstOrNull() ?: return@launch fail(NothingToReadException())
            trySynthesizeToFile(opening, itemId)
        }
    }

    private suspend fun trySynthesizeToFile(opening: String, itemId: PlayableItemId) {
        _playbackState.value = PlaybackState.Working

        val file = audioCache.create(itemId.value)
        engine
            .synthesizeToFile(opening, file)
            .onFailure {
                audioCache.delete(file)
                fail(it)
            }
            .onSuccess {
                _playbackState.value = PlaybackState.ItemReady(PlayableItem(id = itemId, file = file))
            }
    }

    private fun fail(error: Throwable) {
        currentItemId = null
        _playbackState.value = PlaybackState.Failed(error)
    }
}
