/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

package mozilla.components.lib.ttsplayback.chunked

import java.io.File
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import mozilla.components.concept.audiocache.AudioCache
import mozilla.components.concept.tts.TtsEngine
import mozilla.components.concept.ttsplayback.PlayableItem
import mozilla.components.concept.ttsplayback.PlayableItemId

/** Thrown when the article holds nothing that can be read out loud. */
class NothingToReadException : Exception("The article has no words to read out")

/**
 * Decides which piece of the article the engine works on next, and keeps the audio of the pieces on disk.
 *
 * For now it only makes the opening of the article.
 *
 * @param synthesizer The engine. Its input limit caps every request.
 * @param audio Where the audio of each chunk is kept and thrown away.
 * @param chunker Splits the article.
 * @param workDispatcher The dispatcher for the work that must not run on the thread a caller dispatched on.
 */
class TtsChunkedPlaybackController
internal constructor(
    private val synthesizer: TtsEngine,
    private val audio: ChunkAudio,
    private val chunker: Chunker,
    private val workDispatcher: CoroutineDispatcher = Dispatchers.IO,
) {

    /**
     * @param synthesizer The engine. Its input limit caps every request.
     * @param audioCache Where the audio of each chunk is kept and thrown away.
     */
    constructor(
        synthesizer: TtsEngine,
        audioCache: AudioCache,
    ) : this(synthesizer, ChunkAudio(audioCache), AndroidChunker())

    /**
     * Synthesizes the opening of [text] and returns it as the first chunk.
     *
     * The first request is one sentence, because how fast this voice reads is not known until its audio exists.
     *
     * @throws NothingToReadException if [text] holds no words, in which case there is nothing to play and the session
     *   has no article rather than a failed one.
     * @throws Exception whatever the engine failed with if it cannot make the opening, in which case there is nothing
     *   to play and the session has failed.
     */
    suspend fun startReading(text: String, languageTag: String): PlayableItem {
        val split =
            withContext(workDispatcher) { chunker.splitFirstSentence(text, languageTag, synthesizer.maxInputLength) }
        val opening = split.firstChunks.firstOrNull() ?: throw NothingToReadException()

        val file = synthesizer.synthesizeToFile(opening).getOrThrow()
        audio.add(0, file)

        return PlayableItem(id = PlayableItemId("0"), file = file)
    }

    /**
     * The audio of chunk [index], or `null` when it has not been made, has been thrown away, or has been reclaimed by
     * the system.
     */
    suspend fun fileFor(index: Int): File? = audio.fileFor(index)

    /** Throws away every chunk's audio. */
    suspend fun clear() {
        audio.clear()
    }
}
