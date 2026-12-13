/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

package org.mozilla.fenix.compose

import android.os.Bundle
import android.view.LayoutInflater
import android.view.View
import android.view.ViewGroup
import androidx.compose.runtime.Composable
import androidx.fragment.app.Fragment
import androidx.fragment.compose.content
import org.mozilla.fenix.ext.hideToolbar
import org.mozilla.fenix.theme.FirefoxTheme

/**
 * [Fragment] hosting a full screen [Composable] that draws its own top app bar in place of the activity toolbar.
 *
 * The content is wrapped in [FirefoxTheme].
 */
abstract class BaseComposeFragment : Fragment() {

    /** The content of the screen. */
    @Composable abstract fun Content()

    override fun onCreateView(
        inflater: LayoutInflater,
        container: ViewGroup?,
        savedInstanceState: Bundle?,
    ): View = content { FirefoxTheme { Content() } }

    override fun onResume() {
        super.onResume()
        hideToolbar()
    }
}
