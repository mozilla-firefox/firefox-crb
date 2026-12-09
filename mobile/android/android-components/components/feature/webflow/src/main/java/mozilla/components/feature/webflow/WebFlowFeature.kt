/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

package mozilla.components.feature.webflow

import mozilla.components.concept.engine.Engine
import mozilla.components.concept.engine.EngineSession
import mozilla.components.support.base.log.logger.Logger
import mozilla.components.support.webextensions.BuiltInWebExtensionController
import org.json.JSONObject

/**
 * The built-in web extension that runs a web flow.
 *
 * @property id The id of the extension.
 * @property url The url of the extension's directory.
 * @property portName The name of the native port the extension connects to.
 * @property targetUrl TODO
 */
data class WebFlowExtension(
    val id: String,
    val url: String,
    val portName: String,
    val targetUrl: String,
)

/**
 * Runs a web flow through the given [extension].
 *
 * @param engine The [Engine] the web flow runs in.
 * @param extension The [WebFlowExtension] that runs the web flow.
 * @param config Returns the journey configuration of the web flow.
 * @param onAction Invoked for every [Action] the extension reports.
 */
class WebFlowFeature(
    private val engine: Engine,
    private val engineSession: EngineSession,
    private val extension: WebFlowExtension,
    private val config: () -> JSONObject,
) {
    private val logger = Logger("WebFlowFeature")
    private val extensionController = BuiltInWebExtensionController(
        extensionId = extension.id,
        extensionUrl = extension.url,
        defaultPort = extension.portName,
    )

    // This should be invoked when the view is created? We do not, I think, need to manage
    // the lifecycle here ourselves as content in the webview is paused automatically
    // when the view becomes inactive
    fun start() {
//        extensionController.registerContentMessageHandler(
//            engineSession,
//            object : MessageHandler {
//                override fun onPortConnected(port: Port) {
//                    port.postMessage(
//                        JSONObject()
//                            .put("type", "start")
//                            .put("config", config()),
//                    )
//                }
//
//                override fun onPortMessage(message: Any, port: Port) {
//                    logger.info("runner: $message")
//                }
//            },
//        )

        extensionController.install(
            runtime = engine,
            // Loading earlier could finish before the extension can inject
            // its content script into the page.
            onSuccess = {
                println("$this onSuccess")
//                engineSession.loadUrl(extension.targetUrl)
            },
            onError = { error ->
                println("$this onError")
                logger.error("Failed to install the web flow extension", error)
            },
        )
    }

    // better name?
    fun release() {
        extensionController.disconnectPort(engineSession)
        extensionController.uninstall(engine)
    }
}
