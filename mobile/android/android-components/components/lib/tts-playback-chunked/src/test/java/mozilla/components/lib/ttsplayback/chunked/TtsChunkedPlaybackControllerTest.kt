/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

package mozilla.components.lib.ttsplayback.chunked

import androidx.test.ext.junit.runners.AndroidJUnit4
import java.io.IOException
import kotlin.test.assertFailsWith
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.test.runTest
import mozilla.components.concept.audiocache.fake.FakeAudioCache
import mozilla.components.concept.tts.fake.FakeTtsEngine
import mozilla.components.concept.ttsplayback.PlayableItem
import mozilla.components.concept.ttsplayback.PlayableItemId
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test
import org.junit.runner.RunWith

// The opening of every article below.
private const val OPENING = "Sentence 1 is right here."

@RunWith(AndroidJUnit4::class)
class TtsChunkedPlaybackControllerTest {

    private val cache = FakeAudioCache()

    @Test
    fun `test that the opening is one sentence and its audio is the first chunk's`() = runTest {
        val engine = FakeTtsEngine()
        val controller = controllerWith(engine)

        val opening = controller.startReading(article(sentences = 40), "en-US")

        assertEquals(listOf(OPENING), engine.requests)
        assertEquals(opening.file, controller.fileFor(0))
    }

    @Test
    fun `test that the opening is handed over as the first chunk`() = runTest {
        val engine = FakeTtsEngine()
        val controller = controllerWith(engine)

        val opening = controller.startReading(article(sentences = 40), "en-US")

        assertEquals(PlayableItem(id = PlayableItemId("0"), file = engine.files.single()), opening)
    }

    @Test
    fun `test that an article with nothing to read out is rejected rather than played`() = runTest {
        val controller = controllerWith(FakeTtsEngine())

        assertFailsWith<NothingToReadException> { controller.startReading("\n\n\n", "en-US") }
    }

    @Test
    fun `test that an opening the engine cannot make fails with what the engine failed with`() = runTest {
        val engine = FakeTtsEngine(failAtRequest = 1, failWith = IOException("No space left on device"))
        val controller = controllerWith(engine)

        assertFailsWith<IOException> { controller.startReading(article(sentences = 40), "en-US") }
        assertNull(controller.fileFor(0))
    }

    @Test
    fun `test that clearing throws away every chunk's audio and forgets the article`() = runTest {
        val controller = controllerWith(FakeTtsEngine())
        val opening = controller.startReading(article(sentences = 200), "en-US")

        controller.clear()

        assertEquals(listOf(opening.file), cache.deleted)
        assertNull(controller.fileFor(0))
    }

    private fun controllerWith(engine: FakeTtsEngine) =
        TtsChunkedPlaybackController(
            synthesizer = engine,
            audio = ChunkAudio(cache),
            chunker = AndroidChunker(),
            workDispatcher = Dispatchers.Unconfined,
        )

    private fun article(sentences: Int) = (1..sentences).joinToString(" ") { "Sentence $it is right here." }
}
