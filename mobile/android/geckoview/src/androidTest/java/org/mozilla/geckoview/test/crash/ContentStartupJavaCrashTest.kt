/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

package org.mozilla.geckoview.test.crash

import android.content.Context
import android.content.Intent
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.filters.MediumTest
import androidx.test.platform.app.InstrumentationRegistry
import java.io.File
import org.junit.Assert.assertTrue
import org.junit.Assume.assumeFalse
import org.junit.Assume.assumeTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.mozilla.geckoview.BuildConfig
import org.mozilla.geckoview.GeckoRuntime
import org.mozilla.geckoview.test.BaseSessionTest
import org.mozilla.geckoview.test.TestCrashHandler
import org.mozilla.geckoview.test.TestRuntimeService
import org.mozilla.geckoview.test.rule.GeckoSessionTestRule.ClosedSessionAtStart

@RunWith(AndroidJUnit4::class)
@MediumTest
class ContentStartupJavaCrashTest : BaseSessionTest() {
    private val targetContext
        get() = InstrumentationRegistry.getInstrumentation().targetContext

    private val timeout
        get() = sessionRule.env.defaultTimeoutMillis

    @Test
    @ClosedSessionAtStart
    fun crashContentBeforeGeckoLoad() {
        assumeTrue(BuildConfig.MOZ_CRASHREPORTER)
        // Isolated processes can't report Java exceptions before Gecko is loaded yet.
        assumeFalse(sessionRule.env.isIsolatedProcess)

        val client = TestCrashHandler.Client(targetContext)

        assertTrue(client.connect(timeout))
        try {
            client.setEvalNextJavaException(
                GeckoRuntime.CRASHED_PROCESS_VISIBILITY_MAIN,
                "main",
                null,
                "FLAG_CRASH_BEFORE_LOAD",
            )

            val runtime = CrashBeforeLoadRuntime(targetContext, temporaryProfile.get())
            runtime.start()
            try {
                val evalResult = client.getEvalResult(timeout)
                assertTrue(evalResult.mMsg, evalResult.mResult)
            } finally {
                if (runtime.isConnected) {
                    sessionRule.waitForResult(runtime.quit())
                }
            }
        } finally {
            client.disconnect()
        }
    }

    private inner class CrashBeforeLoadRuntime(context: Context, profileFolder: File) :
        TestRuntimeService.RuntimeInstance<RuntimeCrashTestService>(
            context,
            RuntimeCrashTestService::class.java,
            profileFolder,
        ) {
        override fun createIntent(context: Context): Intent {
            val intent = super.createIntent(context)
            intent.putExtra("env0", "MOZ_TEST_CRASH_CONTENT_BEFORE_LOAD=1")
            return intent
        }

        fun start() {
            sendIntent()
        }
    }
}
