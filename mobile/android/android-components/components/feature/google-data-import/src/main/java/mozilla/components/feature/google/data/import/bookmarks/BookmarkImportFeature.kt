/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

package mozilla.components.feature.google.data.import.bookmarks

import androidx.lifecycle.DefaultLifecycleObserver
import androidx.lifecycle.LifecycleOwner
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.cancel
import kotlinx.coroutines.flow.mapNotNull
import mozilla.components.browser.state.action.CustomTabListAction
import mozilla.components.browser.state.store.BrowserStore
import mozilla.components.concept.engine.Engine
import mozilla.components.concept.engine.EngineSession
import mozilla.components.feature.google.data.import.bookmarks.store.BookmarkImportStore
import mozilla.components.feature.google.data.import.bookmarks.store.Initialize
import mozilla.components.feature.webflow.WebFlowExtension
import mozilla.components.feature.webflow.WebFlowFeature
import mozilla.components.lib.state.ext.flowScoped

/**
 * Feature that drives a [WebFlowFeature] to export user bookmarks from their Google account, saves it onto the device
 * as a file and imports into the app
 */
class BookmarkImportFeature(
    val engine: Engine,
    val store: BrowserStore,
    val bookmarkImportStore: BookmarkImportStore,
) : DefaultLifecycleObserver {
    private var webFlowFeature: WebFlowFeature? = null
    private var scope: CoroutineScope? = null

    init {
        scope =
            bookmarkImportStore.flowScoped(dispatcher = Dispatchers.Main) { flow ->
                flow
                    .mapNotNull { state -> state.engineSession }
                    .collect { session ->
                        startWebFlow(session)
                    }
            }
    }

    override fun onCreate(owner: LifecycleOwner) {
        super.onCreate(owner)

        bookmarkImportStore.dispatch(Initialize)
    }

    private fun startWebFlow(session: EngineSession) {
        webFlowFeature =
            WebFlowFeature(
                    engine = engine,
                    engineSession = session,
                    extension =
                        WebFlowExtension(
                            id = EXTENSION_ID,
                            url = EXTENSION_URL,
                            portName = EXTENSION_PORT_NAME,
                            targetUrl = EXTENSION_TARGET_URL,
                        ),
                )
                .apply {
                    start()
                }
    }

    override fun onDestroy(owner: LifecycleOwner) {
        super.onDestroy(owner)

        // clean up
        scope?.cancel()
        webFlowFeature?.stop()
        bookmarkImportStore.state.tabId?.let {
            store.dispatch(CustomTabListAction.RemoveCustomTabAction(it))
        }
    }

    companion object {
        const val EXTENSION_TARGET_URL = "https://takeout.google.com/"
        private const val EXTENSION_ID = "web-flow-runner@mozilla.org"
        private const val EXTENSION_URL = "resource://android/assets/extensions/web_flow_runner/"
        private const val EXTENSION_PORT_NAME = "mozacWebFlowRunner"
    }
}
