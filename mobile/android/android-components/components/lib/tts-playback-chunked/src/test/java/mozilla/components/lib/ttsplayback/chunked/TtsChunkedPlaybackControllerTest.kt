/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

package mozilla.components.lib.ttsplayback.chunked

import androidx.test.ext.junit.runners.AndroidJUnit4
import java.io.IOException
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.test.StandardTestDispatcher
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.advanceUntilIdle
import kotlinx.coroutines.test.runTest
import mozilla.components.concept.audiocache.fake.FakeAudioCache
import mozilla.components.concept.tts.fake.FakeTtsEngine
import mozilla.components.concept.ttsplayback.PlaybackCommand
import mozilla.components.concept.ttsplayback.PlaybackState
import org.junit.Assert.assertEquals
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith

private const val ARTICLE = "Sentence 1 is right here. Sentence 2 is too. Sentence 3 ends it."

@OptIn(ExperimentalCoroutinesApi::class)
@RunWith(AndroidJUnit4::class)
class TtsChunkedPlaybackControllerTest {

    private val engine = FakeTtsEngine()
    private val cache = FakeAudioCache()

    private fun TestScope.controller(
        text: String = ARTICLE,
        engine: FakeTtsEngine = this@TtsChunkedPlaybackControllerTest.engine,
    ) =
        TtsChunkedPlaybackController(
            text = text,
            languageTag = "en-US",
            engine = engine,
            audioCache = cache,
            scope = this,
            chunker = AndroidChunker(),
            workDispatcher = StandardTestDispatcher(testScheduler),
        )

    private val TtsChunkedPlaybackController.readyItem
        get() = (playbackState.value as PlaybackState.ItemReady).item

    @Test
    fun `test that the controller is idle before the first play`() = runTest {
        val controller = controller()

        advanceUntilIdle()

        assertEquals(PlaybackState.Idle, controller.playbackState.value)
        assertTrue(engine.requests.isEmpty())
    }

    @Test
    fun `test that the first play synthesizes only the first sentence and gives it to the media layer`() = runTest {
        val controller = controller()

        controller.sendPlaybackCommand(PlaybackCommand.Play)
        advanceUntilIdle()

        assertEquals(listOf("Sentence 1 is right here."), engine.requests)
        assertEquals(engine.files.single(), controller.readyItem.file)
    }

    @Test
    fun `test that the item id is the key of its file in the cache`() = runTest {
        val controller = controller()

        controller.sendPlaybackCommand(PlaybackCommand.Play)
        advanceUntilIdle()

        assertEquals(listOf(controller.readyItem.id.value), cache.created)
    }

    @Test
    fun `test that a play while the opening is synthesized does not synthesize it again`() = runTest {
        val controller = controller()

        controller.sendPlaybackCommand(PlaybackCommand.Play)
        controller.sendPlaybackCommand(PlaybackCommand.Play)
        advanceUntilIdle()

        assertEquals(1, engine.requests.size)
        assertEquals(1, cache.created.size)
    }

    @Test
    fun `test that a play after the opening is ready does not synthesize it again`() = runTest {
        val controller = controller()
        controller.sendPlaybackCommand(PlaybackCommand.Play)
        advanceUntilIdle()
        val item = controller.readyItem

        controller.sendPlaybackCommand(PlaybackCommand.Play)
        advanceUntilIdle()

        assertEquals(1, engine.requests.size)
        assertEquals(item, controller.readyItem)
    }

    @Test
    fun `test that an engine failure is given to the media layer and its file is deleted`() = runTest {
        val error = IOException("The engine failed")
        val controller = controller(engine = FakeTtsEngine(failAtRequest = 1, failWith = error))

        controller.sendPlaybackCommand(PlaybackCommand.Play)
        advanceUntilIdle()

        val state = controller.playbackState.value as PlaybackState.Failed
        assertSame(error, state.error)
        assertEquals(cache.created.map { "$it.wav" }, cache.deleted.map { it.name })
    }

    @Test
    fun `test that a play after a failure tries again`() = runTest {
        val failing = FakeTtsEngine(failAtRequest = 1)
        val controller = controller(engine = failing)
        controller.sendPlaybackCommand(PlaybackCommand.Play)
        advanceUntilIdle()

        controller.sendPlaybackCommand(PlaybackCommand.Play)
        advanceUntilIdle()

        assertEquals(2, failing.requests.size)
        assertEquals(failing.files.single(), controller.readyItem.file)
    }

    @Test
    fun `test that an article with nothing to read fails without asking the engine`() = runTest {
        val controller = controller(text = " \n ")

        controller.sendPlaybackCommand(PlaybackCommand.Play)
        advanceUntilIdle()

        val state = controller.playbackState.value as PlaybackState.Failed
        assertTrue(state.error is NothingToReadException)
        assertTrue(engine.requests.isEmpty())
    }
}
