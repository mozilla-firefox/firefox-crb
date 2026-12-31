/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

package org.mozilla.focus.settings

import android.os.Bundle
import android.view.LayoutInflater
import android.view.View
import android.view.ViewGroup
import androidx.compose.material3.TopAppBar
import androidx.compose.runtime.Composable
import androidx.core.content.ContextCompat
import androidx.fragment.app.Fragment
import androidx.fragment.compose.content
import org.mozilla.focus.R
import org.mozilla.focus.ext.hideToolbar

/**
 * Fragment acting as a wrapper over a [Composable] which will be shown below a [TopAppBar].
 *
 * Useful for Fragments shown in otherwise fullscreen Activities such that they would be shown beneath the status bar
 * not below it.
 *
 * Classes extending this are expected to provide the [Composable] content and toolbar title.
 */
abstract class BaseComposeFragment : Fragment() {
    /** Screen title shown in toolbar. */
    open val titleRes: Int? = null

    open val titleText: String? = null

    open val backgroundColorResource: Int = R.color.settings_background

    /** Callback for the up navigation button shown in toolbar. */
    open fun onNavigateUp(): () -> Unit = {
        activity?.onBackPressedDispatcher?.onBackPressed()
    }

    /** content of the screen in compose. That will be shown below Toolbar */
    @Composable abstract fun Content()

    override fun onCreateView(
        inflater: LayoutInflater,
        container: ViewGroup?,
        savedInstanceState: Bundle?,
    ): View {
        val title = getTitle()
        return content {
            SettingsPageScaffold(
                title = title,
                onNavigateUp = onNavigateUp(),
                backgroundColorResource = backgroundColorResource,
            ) {
                this@BaseComposeFragment.Content()
            }
        }
            .apply {
                isTransitionGroup = true
                setBackgroundColor(ContextCompat.getColor(requireContext(), backgroundColorResource))
            }
    }

    override fun onViewCreated(view: View, savedInstanceState: Bundle?) {
        super.onViewCreated(view, savedInstanceState)
        hideToolbar()
    }

    private fun getTitle(): String {
        var title = ""
        titleRes?.let { title = getString(it) }
        titleText?.let { title = it }
        return title
    }
}
