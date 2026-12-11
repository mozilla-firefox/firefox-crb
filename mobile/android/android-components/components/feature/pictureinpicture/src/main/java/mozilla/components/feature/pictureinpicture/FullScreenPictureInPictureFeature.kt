/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

package mozilla.components.feature.pictureinpicture

import android.os.Build
import androidx.appcompat.app.AppCompatActivity
import androidx.lifecycle.DefaultLifecycleObserver
import androidx.lifecycle.LifecycleOwner
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.cancel
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.map
import mozilla.components.browser.state.selector.findTabOrCustomTabOrSelectedTab
import mozilla.components.browser.state.state.PictureInPictureSource
import mozilla.components.browser.state.state.SessionState
import mozilla.components.browser.state.store.BrowserStore
import mozilla.components.concept.base.crash.CrashReporting
import mozilla.components.concept.engine.mediasession.MediaSession
import mozilla.components.feature.pictureinpicture.ext.pictureInPictureParams
import mozilla.components.feature.pictureinpicture.ext.tryEnterPictureInPictureMode
import mozilla.components.feature.pictureinpicture.ext.trySetPictureInPictureParams
import mozilla.components.feature.session.SessionUseCases
import mozilla.components.lib.state.ext.flowScoped

/**
 * Moves a fullscreen video into picture-in-picture along with the browser [activity] when the user leaves it, asking
 * the app to show an [AbstractPictureInPictureFragment] since a backgrounded app can't start its own activity.
 *
 * @param activity The browser activity going into picture-in-picture mode.
 * @param store The store the video is handed over through.
 * @param pictureInPictureUseCases Asks the engine for the video of a tab.
 * @param sessionUseCases Takes the video out of fullscreen before it moves into the window.
 * @param source The source the window is requested with.
 * @param crashReporter Reports the device refusing picture-in-picture mode.
 * @param tabId The ID of the tab the browser shows, or null for the selected tab.
 * @param onOpen Invoked once the window has the video, to show the app's [AbstractPictureInPictureFragment].
 * @param mainDispatcher Dispatcher the browser state is observed on.
 */
class FullScreenPictureInPictureFeature(
    private val activity: AppCompatActivity,
    private val store: BrowserStore,
    private val pictureInPictureUseCases: PictureInPictureUseCases,
    private val sessionUseCases: SessionUseCases,
    private val source: PictureInPictureSource,
    private val crashReporter: CrashReporting,
    private val tabId: String?,
    private val onOpen: () -> Unit,
    private val mainDispatcher: CoroutineDispatcher = Dispatchers.Main,
) : DefaultLifecycleObserver {
    private var scope: CoroutineScope? = null
    private var openScope: CoroutineScope? = null
    private var pendingTabId: String? = null

    override fun onCreate(owner: LifecycleOwner) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S) {
            return
        }
        scope =
            store.flowScoped(owner, mainDispatcher) { flow ->
                flow
                    .map { state ->
                        val tab = state.findTabOrCustomTabOrSelectedTab(tabId)
                        (tab?.hasFullScreenVideo() == true) to tab?.mediaSessionState?.elementMetadata
                    }
                    .distinctUntilChanged()
                    .collect { [hasFullScreenVideo, metadata] ->
                        activity.trySetPictureInPictureParams(
                            metadata.toPictureInPictureParams(hasFullScreenVideo),
                            crashReporter,
                        )
                    }
            }
    }

    /**
     * Should be called when the user presses home to put the browser in picture-in-picture mode if a fullscreen video
     * plays.
     */
    fun onHomePressed(): Boolean {
        val tab = store.state.findTabOrCustomTabOrSelectedTab(tabId)?.takeIf { it.hasFullScreenVideo() } ?: return false
        return activity.tryEnterPictureInPictureMode(
            tab.mediaSessionState?.elementMetadata.toPictureInPictureParams(),
            crashReporter,
        )
    }

    /**
     * Should be called when the activity goes into or out of picture-in-picture mode.
     *
     * @param isInPictureInPictureMode True if the activity is in picture-in-picture mode.
     */
    fun onPictureInPictureModeChanged(isInPictureInPictureMode: Boolean) {
        if (isInPictureInPictureMode) {
            moveFullScreenVideoToPiPWindow()
        }
    }

    private fun moveFullScreenVideoToPiPWindow() {
        val window = store.state.pictureInPictureWindow
        if (window.session != null || window.requestedTabId != null) {
            return
        }
        val tab = store.state.findTabOrCustomTabOrSelectedTab(tabId)?.takeIf { it.hasFullScreenVideo() } ?: return
        sessionUseCases.exitFullscreen(tab.id)
        pictureInPictureUseCases.request(source, tab.id)
        openOnceVideoArrives(tab.id)
    }

    /**
     * Invokes [onOpen] once the window has the video of the tab with ID [tabId], since the engine only keeps that tab
     * active for the window from then on and the app may take its view down when opening. Closes the window if the
     * activity has left picture-in-picture by then, and takes the browser out of sight if the window gets no video
     * while the activity is still in picture-in-picture.
     */
    private fun openOnceVideoArrives(tabId: String) {
        openScope?.cancel()
        pendingTabId = tabId
        openScope =
            store.flowScoped(dispatcher = mainDispatcher) { flow ->
                // Wait until the engine answers, with a session or without one
                val window =
                    flow
                        .map { state -> state.pictureInPictureWindow }
                        .first { window -> window.session != null || window.requestedTabId == null }
                pendingTabId = null
                when {
                    // Got the video while still in picture-in-picture
                    window.session?.tabId == tabId && activity.isInPictureInPictureMode -> onOpen()
                    // No video for the window, so hide the browser still showing in picture-in-picture
                    window.session == null && activity.isInPictureInPictureMode -> activity.moveTaskToBack(false)
                    // Got the video after the user left picture-in-picture, so nothing would show or close it
                    window.session?.tabId == tabId -> pictureInPictureUseCases.closeWindow()
                    else -> Unit
                }
            }
    }

    override fun onDestroy(owner: LifecycleOwner) {
        scope?.cancel()
        scope = null
        openScope?.cancel()
        openScope = null
        closePendingWindow()
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            activity.trySetPictureInPictureParams(pictureInPictureParams(null, null, autoEnter = false), crashReporter)
        }
    }

    private fun closePendingWindow() {
        val tabId = pendingTabId ?: return
        pendingTabId = null
        val window = store.state.pictureInPictureWindow
        if (window.requestedTabId == tabId || window.session?.tabId == tabId) {
            pictureInPictureUseCases.closeWindow()
        }
    }

    /**
     * Returns the parameters of a window fitting the video, letting the activity enter picture-in-picture mode by
     * itself when the user leaves it if [autoEnter] is true.
     */
    private fun MediaSession.ElementMetadata?.toPictureInPictureParams(autoEnter: Boolean? = null) =
        pictureInPictureParams(this?.width?.toInt(), this?.height?.toInt(), autoEnter)

    private fun SessionState.hasFullScreenVideo() =
        content.fullScreen && mediaSessionState?.playbackState == MediaSession.PlaybackState.PLAYING
}
