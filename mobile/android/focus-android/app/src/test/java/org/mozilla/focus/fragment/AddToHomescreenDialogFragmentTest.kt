/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

package org.mozilla.focus.fragment

import android.os.Bundle
import android.os.Looper
import android.os.Parcel
import androidx.appcompat.app.AppCompatActivity
import kotlin.test.assertNotNull
import mozilla.components.browser.state.action.TabListAction
import mozilla.components.browser.state.state.createTab
import mozilla.components.support.base.log.Log
import mozilla.components.support.test.robolectric.testContext
import org.junit.After
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.mozilla.focus.R
import org.mozilla.focus.TestFocusApplication
import org.mozilla.focus.ext.components
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(application = TestFocusApplication::class)
class AddToHomescreenDialogFragmentTest {
    private val originalLogLevel = Log.logLevel

    @Before
    fun setUp() {
        // BrowserIcons logs the icon URL at debug level, which would print the very long test URL.
        Log.logLevel = Log.Priority.INFO
    }

    @After
    fun tearDown() {
        Log.logLevel = originalLogLevel
    }

    @Test
    fun `GIVEN a tab with a very long URL and title WHEN the dialog is shown and the activity state is saved THEN the saved state stays small`() {
        val longText = "a".repeat(LONG_TEXT_LENGTH)
        val tab = createTab(url = "https://example.com/?q=$longText", title = longText, private = true)
        testContext.components.store.dispatch(TabListAction.AddTabAction(tab, select = true))

        val controller =
            Robolectric.buildActivity(AppCompatActivity::class.java)
                .also { it.get().setTheme(R.style.AppTheme) }
                .setup()
        val fragmentManager = controller.get().supportFragmentManager
        AddToHomescreenDialogFragment.newInstance(
                tabId = tab.id,
                blockingEnabled = true,
                requestDesktop = false,
            )
            .show(fragmentManager, AddToHomescreenDialogFragment.FRAGMENT_TAG)
        fragmentManager.executePendingTransactions()
        shadowOf(Looper.getMainLooper()).idle()
        val fragment = fragmentManager.findFragmentByTag(AddToHomescreenDialogFragment.FRAGMENT_TAG)
        assertNotNull((fragment as AddToHomescreenDialogFragment).dialog)

        val outState = Bundle()
        controller.saveInstanceState(outState)

        val parcel = Parcel.obtain()
        try {
            outState.writeToParcel(parcel, 0)
            assertTrue(
                "Saved state is ${parcel.dataSize()} bytes",
                parcel.dataSize() < MAX_SAVED_STATE_SIZE,
            )
        } finally {
            parcel.recycle()
        }
    }

    private companion object {
        const val LONG_TEXT_LENGTH = 600_000
        const val MAX_SAVED_STATE_SIZE = 100_000
    }
}
