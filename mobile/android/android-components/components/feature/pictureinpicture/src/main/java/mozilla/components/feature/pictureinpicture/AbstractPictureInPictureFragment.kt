/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

package mozilla.components.feature.pictureinpicture

import android.os.Bundle
import android.view.LayoutInflater
import android.view.View
import android.view.ViewGroup
import androidx.fragment.app.Fragment
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.Dispatchers
import mozilla.components.browser.state.store.BrowserStore
import mozilla.components.concept.engine.Engine
import mozilla.components.concept.engine.EngineView
import mozilla.components.support.base.feature.ViewBoundFeatureWrapper

/**
 * Shows a video in the browser activity while the activity is in picture-in-picture mode, once its session has arrived.
 * Shown by the app when [FullScreenPictureInPictureFeature] asks for it.
 */
abstract class AbstractPictureInPictureFragment : Fragment() {
    protected abstract val store: BrowserStore
    protected abstract val engine: Engine
    protected abstract val pictureInPictureUseCases: PictureInPictureUseCases

    /** Dispatcher the browser state is observed on. */
    protected open val mainDispatcher: CoroutineDispatcher = Dispatchers.Main

    /** Whether the app is in the foreground, reported along with the window telemetry. */
    protected abstract fun isAppInForeground(): Boolean

    /** Invoked to take the fragment down, once the video is gone or the activity leaves picture-in-picture mode. */
    protected abstract fun dismiss()

    private val pictureInPictureSessionFeature = ViewBoundFeatureWrapper<PictureInPictureSessionFeature>()
    private var engineView: EngineView? = null

    override fun onCreateView(inflater: LayoutInflater, container: ViewGroup?, savedInstanceState: Bundle?): View {
        val engineView = engine.createView(requireContext())
        this.engineView = engineView
        return engineView.asView()
    }

    override fun onViewCreated(view: View, savedInstanceState: Bundle?) {
        super.onViewCreated(view, savedInstanceState)
        val engineView = engineView ?: return
        pictureInPictureSessionFeature.set(
            PictureInPictureSessionFeature(
                store = store,
                engineView = engineView,
                onVideoGone = ::onVideoGone,
                pictureInPictureUseCases = pictureInPictureUseCases,
                isAppInForeground = ::isAppInForeground,
                mainDispatcher = mainDispatcher,
            ),
            owner = viewLifecycleOwner,
            view = view,
        )
        pictureInPictureSessionFeature.get()?.onPictureInPictureModeChanged(requireActivity().isInPictureInPictureMode)
    }

    override fun onPictureInPictureModeChanged(isInPictureInPictureMode: Boolean) {
        super.onPictureInPictureModeChanged(isInPictureInPictureMode)
        pictureInPictureSessionFeature.get()?.onPictureInPictureModeChanged(isInPictureInPictureMode)
        if (!isInPictureInPictureMode) {
            dismiss()
        }
    }

    override fun onDestroyView() {
        super.onDestroyView()
        engineView?.release()
        engineView = null
    }

    /** Takes the browser out of sight along with the fragment, since nothing is left to show in picture-in-picture. */
    private fun onVideoGone() {
        val activity = requireActivity()
        dismiss()
        if (activity.isInPictureInPictureMode) {
            activity.moveTaskToBack(false)
        }
    }
}
