/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

package mozilla.components.lib.crash

import android.content.Context
import androidx.annotation.Keep
import java.io.IOException
import java.io.InputStream
import java.net.URL
import java.nio.channels.Channels
import java.nio.channels.FileChannel
import java.nio.file.Paths
import java.nio.file.StandardOpenOption
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.decodeFromStream
import kotlinx.serialization.json.jsonObject
import mozilla.components.support.base.log.logger.Logger

@OptIn(kotlinx.serialization.ExperimentalSerializationApi::class)
private fun hasStackTraces(extrasFile: InputStream) =
    Json.decodeFromStream<JsonObject>(extrasFile).containsKey("StackTraces")

/** Invoke native crash tools. */
internal class NativeCrashTools {
    inner class CrashPing {
        constructor(
            context: Context,
            buildId: String?,
            displayVersion: String?,
            serverEndpoint: String?,
            pingUploadEnabled: Boolean,
        ) {
            NativeCrashTools.nativeInitCrashping(
                java.io.File(context.filesDir, "crashtools_glean").path,
                context.packageName,
                buildId,
                displayVersion,
                serverEndpoint,
                pingUploadEnabled,
            )
        }

        /** Send a crash ping. If an error occurs, it is logged by the native code but nothing else is done. */
        fun sendCrashPing(extrasJson: String) {
            nativeSendPing(extrasJson)
        }

        /** Set whether ping upload is enabled or not. */
        fun setPingCollectionEnabled(enabled: Boolean) {
            nativeSetPingCollectionEnabled(enabled)
        }

        /** Test-only: get the metric values as a JSON string before the next crash ping is sent. */
        fun testMetricValuesBeforeNextSend(callback: JsonObject.() -> Unit) {
            nativeTestMetricValuesBeforeNextSend { metricsJson ->
                callback(Json.parseToJsonElement(metricsJson).jsonObject)
            }
        }
    }

    companion object {
        private val logger = Logger("crash/NativeCrashTools")

        private var loaded: Boolean = false
        @Volatile private var instance: NativeCrashTools? = null

        private var crashpingInitialized: Boolean = false
        @Volatile private var crashpingInstance: CrashPing? = null

        /** Load the native crate tools. If the native library is not found, returns null. */
        fun load(): NativeCrashTools? {
            if (loaded) {
                return instance
            }
            synchronized(this) {
                if (!loaded) {
                    loaded = true
                    try {
                        System.loadLibrary("crashtools")
                        logger.debug("loaded crashtools native library")
                        instance = NativeCrashTools()
                    } catch (e: UnsatisfiedLinkError) {
                        logger.error("failed to load crashtools native library: $e")
                    }
                }
                return instance
            }
        }

        // detekt doesn't know that we call this from the native code.
        @Suppress("UnusedPrivateMember")
        @JvmStatic
        // Make sure this method isn't removed by proguard since it needs to be called via JNI
        @Keep
        private fun postRequest(url: String, body: ByteArray, headers: Map<String, String>): Int {
            val url = URL(url)
            val urlConnection = url.openConnection() as java.net.HttpURLConnection
            return urlConnection.run {
                var response: Int
                try {
                    setDoOutput(true)
                    setRequestMethod("POST")
                    setFixedLengthStreamingMode(body.size)
                    for ((k, v) in headers) {
                        setRequestProperty(k, v)
                    }
                    getOutputStream().write(body)
                    response = getResponseCode()
                } finally {
                    disconnect()
                }
                response
            }
        }

        @JvmStatic
        @Throws(IOException::class)
        private external fun nativeInitCrashping(
            dataPath: String,
            appId: String,
            buildId: String?,
            displayVersion: String?,
            serverEndpoint: String?,
            pingUploadEnabled: Boolean,
        )
    }

    /**
     * Run the minidump analyzer. If an error occurs, it is logged but nothing else is done (because the minidump
     * analyzer is best-effort to augment crash information).
     */
    fun analyzeMinidump(minidumpPath: String, extrasPath: String, allThreads: Boolean) {
        // This may potentially be called concurrently by separate services (GleanCrashReporterService and
        // MozillaSocorroService). Since they might modify the same file (in the same way, for now, as allThreads is
        // always `false`), make sure only one runs. In practice, this should happen very rarely, if ever: telemetry is
        // sent immediately, while reports require user intervention.

        // We open a FileChannel because we need a RW channel for checking the contents and file locking. This is more
        // convenient than using RandomAccessFile as we also want an InputStream.
        FileChannel.open(Paths.get(extrasPath), StandardOpenOption.READ, StandardOpenOption.WRITE).lock().use {
            if (hasStackTraces(Channels.newInputStream(it.channel()))) {
                return
            }

            nativeAnalyzeMinidump(minidumpPath, extrasPath, allThreads)?.let {
                logger.error("error running minidump analyzer: $it")
            }
        }
    }

    fun crashPing(
        context: Context,
        buildId: String?,
        displayVersion: String?,
        serverEndpoint: String? = null,
        pingUploadEnabled: Boolean = true,
    ): CrashPing? {
        if (crashpingInitialized) {
            return crashpingInstance
        }
        synchronized(this) {
            if (!crashpingInitialized) {
                crashpingInitialized = true
                try {
                    crashpingInstance = CrashPing(context, buildId, displayVersion, serverEndpoint, pingUploadEnabled)
                } catch (e: IOException) {
                    logger.error("failed to initialize crashtools native library: $e")
                }
            }
            return crashpingInstance
        }
    }

    private external fun nativeAnalyzeMinidump(minidumpPath: String, extrasPath: String, allThreads: Boolean): String?

    private external fun nativeSendPing(extrasJson: String)

    private external fun nativeSetPingCollectionEnabled(enabled: Boolean)

    private external fun nativeTestMetricValuesBeforeNextSend(callback: (metricsJson: String) -> Unit)
}
