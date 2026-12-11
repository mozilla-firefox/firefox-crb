/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

package mozilla.components.feature.pictureinpicture

import android.view.View
import androidx.fragment.app.FragmentActivity
import androidx.test.ext.junit.runners.AndroidJUnit4
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.test.StandardTestDispatcher
import kotlinx.coroutines.test.TestScope
import mozilla.components.browser.state.state.BrowserState
import mozilla.components.browser.state.state.PictureInPictureSource
import mozilla.components.browser.state.state.PictureInPictureWindowState
import mozilla.components.browser.state.store.BrowserStore
import mozilla.components.concept.engine.Engine
import mozilla.components.concept.engine.EngineView
import mozilla.components.support.test.any
import mozilla.components.support.test.mock
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.mockito.Mockito.doReturn
import org.mockito.Mockito.verify
import org.robolectric.Robolectric

private val source =
    object : PictureInPictureSource {
        override val sourceName = "source"
    }

@RunWith(AndroidJUnit4::class)
class AbstractPictureInPictureFragmentTest {
    private val testDispatcher = StandardTestDispatcher()
    private val engineView: EngineView = mock()
    private val engine: Engine = mock()
    private lateinit var activity: TestActivity

    @Before
    fun setUp() {
        activity = Robolectric.buildActivity(TestActivity::class.java).setup().get()
        doReturn(View(activity)).`when`(engineView).asView()
        doReturn(engineView).`when`(engine).createView(any(), any())
    }

    @Test
    fun `GIVEN a video is requested WHEN the fragment is shown THEN it shows the engine view`() {
        val fragment = show(PictureInPictureWindowState(requestedTabId = "tab", requestedSource = source))

        assertEquals(engineView.asView(), fragment.view)
        assertFalse(fragment.isDismissed)
    }

    @Test
    fun `GIVEN no video is requested WHEN the fragment is shown THEN it is dismissed and the browser moved back`() {
        activity.inPictureInPicture = true

        val fragment = show(PictureInPictureWindowState())

        assertTrue(fragment.isDismissed)
        assertTrue(activity.movedTaskToBack)
    }

    @Test
    fun `WHEN the activity leaves picture-in-picture THEN the fragment is dismissed`() {
        val fragment = show(PictureInPictureWindowState(requestedTabId = "tab", requestedSource = source))

        fragment.onPictureInPictureModeChanged(false)

        assertTrue(fragment.isDismissed)
    }

    @Test
    fun `WHEN the fragment is removed THEN the engine view is released`() {
        val fragment = show(PictureInPictureWindowState(requestedTabId = "tab", requestedSource = source))

        activity.supportFragmentManager.beginTransaction().remove(fragment).commitNow()

        verify(engineView).release()
    }

    private fun show(window: PictureInPictureWindowState): TestFragment {
        val store = BrowserStore(BrowserState(pictureInPictureWindow = window))
        val fragment =
            TestFragment(
                store = store,
                engine = engine,
                pictureInPictureUseCases = PictureInPictureUseCases(store, TestScope(testDispatcher)),
                mainDispatcher = testDispatcher,
            )
        activity.supportFragmentManager.beginTransaction().add(android.R.id.content, fragment).commitNow()
        testDispatcher.scheduler.advanceUntilIdle()
        return fragment
    }

    class TestFragment(
        override val store: BrowserStore,
        override val engine: Engine,
        override val pictureInPictureUseCases: PictureInPictureUseCases,
        override val mainDispatcher: CoroutineDispatcher,
    ) : AbstractPictureInPictureFragment() {
        var isDismissed = false

        override fun isAppInForeground() = false

        override fun dismiss() {
            isDismissed = true
        }
    }

    class TestActivity : FragmentActivity() {
        var inPictureInPicture = false
        var movedTaskToBack = false

        override fun isInPictureInPictureMode(): Boolean = inPictureInPicture

        override fun moveTaskToBack(nonRoot: Boolean): Boolean {
            movedTaskToBack = true
            return true
        }
    }
}
