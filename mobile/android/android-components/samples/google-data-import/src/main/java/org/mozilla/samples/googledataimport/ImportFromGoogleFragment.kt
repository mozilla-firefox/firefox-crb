/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

package org.mozilla.samples.googledataimport

import android.os.Bundle
import android.view.LayoutInflater
import android.view.ViewGroup
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.material3.TopAppBar
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.painterResource
import androidx.fragment.app.Fragment
import androidx.fragment.compose.content
import mozilla.components.browser.state.action.CustomTabListAction
import mozilla.components.browser.state.helper.Target
import mozilla.components.browser.state.state.SessionState
import mozilla.components.browser.state.state.createCustomTab
import mozilla.components.compose.base.button.IconButton
import mozilla.components.compose.base.theme.AcornTheme
import mozilla.components.compose.engine.WebContent
import mozilla.components.ui.icons.R as iconsR

/** Opens the Google Takeout page in a web view. */
class ImportFromGoogleFragment : Fragment() {
    private val components by lazy { (requireActivity().application as SampleApplication).components }
    private lateinit var tabId: String

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val tab = createCustomTab(url = LAUNCH_URL, source = SessionState.Source.Internal.CustomTab)
        tabId = tab.id
        components.store.dispatch(CustomTabListAction.AddCustomTabAction(tab))
    }

    @OptIn(ExperimentalMaterial3Api::class)
    override fun onCreateView(
        inflater: LayoutInflater,
        container: ViewGroup?,
        savedInstanceState: Bundle?,
    ) = content {
        AcornTheme {
            Scaffold(
                topBar = {
                    TopAppBar(
                        title = { Text(text = "Import bookmarks") },
                        navigationIcon = {
                            IconButton(
                                onClick = { requireActivity().onBackPressedDispatcher.onBackPressed() },
                                contentDescription = null,
                            ) {
                                Icon(
                                    painter = painterResource(iconsR.drawable.mozac_ic_cross_24),
                                    contentDescription = null,
                                )
                            }
                        },
                    )
                }
            ) { paddingValues ->
                Box(modifier = Modifier.padding(paddingValues)) {
                    WebContent(components.engine, components.store, Target.CustomTab(tabId))
                }
            }
        }
    }

    override fun onDestroy() {
        super.onDestroy()
        components.store.dispatch(CustomTabListAction.RemoveCustomTabAction(tabId))
    }

    companion object {
        private const val LAUNCH_URL = "https://takeout.google.com/"
    }
}
