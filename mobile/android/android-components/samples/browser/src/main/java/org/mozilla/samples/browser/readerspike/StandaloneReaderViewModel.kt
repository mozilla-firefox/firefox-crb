/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

package org.mozilla.samples.browser.readerspike

import android.os.Bundle
import android.util.Log
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.lifecycle.ViewModel
import java.net.URLEncoder
import java.util.UUID
import mozilla.components.browser.state.selector.findTab
import mozilla.components.browser.state.state.TabSessionState
import mozilla.components.browser.state.store.BrowserStore
import mozilla.components.concept.engine.Engine
import mozilla.components.concept.engine.EngineSession
import mozilla.components.concept.engine.request.RequestInterceptor
import mozilla.components.concept.engine.webextension.MessageHandler
import mozilla.components.concept.engine.webextension.Port
import mozilla.components.support.webextensions.BuiltInWebExtensionController
import org.json.JSONObject

//prob won't be necessry after migration ( copied from ReaderViewFeature, where they are internal).
//CONTENT_PORT connects to the original page, to save a copy of the article. ACTIVE_PORT connects to the
// reader page, to show the article. After the toolkit migration, the session loads
// about:reader and uses the GeckoView reader API.
private const val TAG = "ReaderSpike"
private const val EXTENSION_ID = "readerview@mozac.org"
private const val EXTENSION_URL = "resource://android/assets/extensions/readerview/"
private const val CONTENT_PORT = "mozacReaderview"
private const val ACTIVE_PORT = "mozacReaderviewActive"

/** The article to show, and the tab it came from. */
data class ReaderArticle(
    val tabId: String,
    val url: String,
    val private: Boolean,
    val contextId: String?,
) {
    fun toBundle() =
        Bundle().apply {
            putString("tabId", tabId)
            putString("url", url)
            putBoolean("private", private)
            putString("contextId", contextId)
        }

    companion object {
        fun fromTab(tab: TabSessionState) =
            ReaderArticle(
                tabId = tab.id,
                url = tab.readerState.activeUrl ?: tab.content.url,
                private = tab.content.private,
                contextId = tab.contextId,
            )

        fun fromBundle(bundle: Bundle) =
            ReaderArticle(
                tabId = bundle.getString("tabId").orEmpty(),
                url = bundle.getString("url").orEmpty(),
                private = bundle.getBoolean("private"),
                contextId = bundle.getString("contextId"),
            )
    }
}

/**
 * Owns the standalone reader session, so that it outlives the view of [StandaloneReaderFragment]. The session is never
 * added to the [BrowserStore].
 */
class StandaloneReaderViewModel : ViewModel() {
    lateinit var engine: Engine
        private set

    private lateinit var store: BrowserStore
    private lateinit var article: ReaderArticle
    private val extension = BuiltInWebExtensionController(EXTENSION_ID, EXTENSION_URL, ACTIVE_PORT)

    var onLinkClicked: ((String) -> Unit)? = null
    var onArticleUnavailable: (() -> Unit)? = null

    var engineSession by mutableStateOf<EngineSession?>(null)
        private set

    fun initialize(engine: Engine, store: BrowserStore, article: ReaderArticle) {
        if (::article.isInitialized) {
            return
        }
        this.engine = engine
        this.store = store
        this.article = article
    }

    fun ensureSession() {
        if (engineSession != null) {
            return
        }
        extension.install(
            engine,
            onSuccess = { webExtension ->
                webExtension.getMetadata()?.baseUrl?.let { engineSession = createSession(it) }
            },
            onError = { Log.e(TAG, "extension install failed", it) },
        )
    }

    override fun onCleared() {
        engineSession?.close()
    }

    private fun createSession(readerBaseUrl: String): EngineSession {
        val documentId = UUID.randomUUID().toString()
        extension.sendContentMessage(
            JSONObject().put("action", "cachePage").put("id", documentId),
            store.state.findTab(article.tabId)?.engineState?.engineSession,
            CONTENT_PORT,
        )

        return engine.createSession(article.private, article.contextId).also { session ->
            session.settings.historyTrackingDelegate = null
            session.settings.requestInterceptor = LinkInterceptor()
            extension.registerContentMessageHandler(session, ShowArticleHandler, ACTIVE_PORT)
            val encodedUrl = URLEncoder.encode(article.url, "UTF-8")
            session.loadUrl("${readerBaseUrl}readerview.html?url=$encodedUrl&id=$documentId&colorScheme=light")
        }
    }

    private object ShowArticleHandler : MessageHandler {
        override fun onPortConnected(port: Port) {
            val options =
                JSONObject().put("fontSize", 3).put("fontType", "serif").put("colorScheme", "light")
            port.postMessage(JSONObject().put("action", "show").put("value", options))
        }
    }

    /** Keeps the reader session on the article: web pages are opened by the browser instead. */
    private inner class LinkInterceptor : RequestInterceptor {
        override fun onLoadRequest(
            engineSession: EngineSession,
            uri: String,
            lastUri: String?,
            hasUserGesture: Boolean,
            isSameDomain: Boolean,
            isRedirect: Boolean,
            isDirectNavigation: Boolean,
            isSubframeRequest: Boolean,
        ): RequestInterceptor.InterceptionResponse? {
            if (isSubframeRequest || !(uri.startsWith("https://") || uri.startsWith("http://"))) {
                return null
            }
            if (hasUserGesture) {
                onLinkClicked?.invoke(uri)
            } else {
                // The reader page redirects to the original page when it cannot load the article.
                onArticleUnavailable?.invoke()
            }
            return RequestInterceptor.InterceptionResponse.Deny
        }
    }
}
