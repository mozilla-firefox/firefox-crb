/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

package org.mozilla.samples.browser.readerspike

import android.os.Bundle
import android.view.LayoutInflater
import android.view.View
import android.view.ViewGroup
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.Button
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.ComposeView
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.fragment.app.Fragment
import androidx.fragment.app.FragmentManager
import androidx.lifecycle.ViewModelProvider
import org.mozilla.samples.browser.R
import org.mozilla.samples.browser.ext.components

/** Throwaway prototype for bug 2105567 that shows Reader Mode in a session that is not a tab. */
class StandaloneReaderFragment : Fragment() {
    private val viewModel by lazy { ViewModelProvider(this)[StandaloneReaderViewModel::class.java] }
    private val article by lazy { ReaderArticle.fromBundle(requireArguments()) }

    override fun onCreateView(
        inflater: LayoutInflater,
        container: ViewGroup?,
        savedInstanceState: Bundle?,
    ): View {
        viewModel.initialize(components.engine, components.store, article)

        return ComposeView(requireContext()).apply {
            setContent { MaterialTheme { Surface { StandaloneReaderScreen(viewModel) } } }
        }
    }

    override fun onStart() {
        super.onStart()
        viewModel.onLinkClicked = { url ->
            components.tabsUseCases.addTab(url, private = article.private, contextId = article.contextId)
            parentFragmentManager.popBackStack()
        }
        viewModel.onArticleUnavailable = { parentFragmentManager.popBackStack() }
    }

    override fun onStop() {
        viewModel.onLinkClicked = null
        viewModel.onArticleUnavailable = null
        super.onStop()
    }

    companion object {
        fun show(fragmentManager: FragmentManager, article: ReaderArticle) {
            fragmentManager
                .beginTransaction()
                .replace(
                    R.id.container,
                    StandaloneReaderFragment().apply { arguments = article.toBundle() },
                )
                .addToBackStack(null)
                .commit()
        }
    }
}

private enum class Mode {
    Read,
    Listen,
}

@Composable
private fun StandaloneReaderScreen(viewModel: StandaloneReaderViewModel) {
    var mode by rememberSaveable { mutableStateOf(Mode.Read) }

    Column(Modifier.fillMaxSize()) {
        Row(Modifier.padding(8.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            Mode.entries.forEach { entry ->
                Button(onClick = { mode = entry }, enabled = entry != mode) { Text(entry.name) }
            }
        }

        when (mode) {
            Mode.Read -> Reader(viewModel)
            Mode.Listen -> Text("Listen placeholder", Modifier.padding(16.dp))
        }
    }
}

@Composable
private fun Reader(viewModel: StandaloneReaderViewModel) {
    LaunchedEffect(Unit) { viewModel.ensureSession() }

    viewModel.engineSession?.let { session ->
        AndroidView(
            factory = { context -> viewModel.engine.createView(context).apply { render(session) }.asView() },
            modifier = Modifier.fillMaxSize(),
        )
    }
}
