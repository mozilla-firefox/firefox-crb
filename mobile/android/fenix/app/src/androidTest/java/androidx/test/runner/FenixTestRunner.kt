/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

package androidx.test.runner

import android.os.Bundle
import android.util.Log
import androidx.test.internal.runner.RunnerArgs
import java.nio.ByteBuffer
import java.security.MessageDigest
import org.junit.runner.Description
import org.junit.runner.Request

// AndroidJUnitRunner exposes its filtered request through a package-private hook.
class FenixTestRunner : AndroidJUnitRunner() {
    override fun buildRequest(runnerArgs: RunnerArgs, bundleArgs: Bundle): Request {
        val request = super.buildRequest(runnerArgs, bundleArgs)
        val seed = bundleArgs.getString("taeShuffleSeed")?.toLong() ?: return request

        val digest = MessageDigest.getInstance("SHA-256")
        val ranks = mutableMapOf<String, Long>()
        val order =
            compareBy<Description> { test ->
                    ranks.getOrPut(test.displayName) {
                        ByteBuffer.wrap(digest.digest("$seed:${test.displayName}".toByteArray())).long
                    }
                }
                .thenBy { it.displayName }
        val runner = request.sortWith(order).runner
        Log.i(TAG, "Seed $seed")
        bundleArgs.getString("class")?.split(',')?.forEach { Log.i(TAG, "Target $it") }
        logOrder(runner.description)
        return Request.runner(runner)
    }

    private fun logOrder(description: Description) {
        if (description.methodName != null) {
            Log.i(TAG, "Test ${description.className}#${description.methodName}")
        } else {
            description.children.forEach(::logOrder)
        }
    }

    private companion object {
        const val TAG = "TAEShuffle"
    }
}
