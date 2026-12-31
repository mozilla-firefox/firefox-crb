/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

package org.mozilla.fenix.settings.account

import androidx.lifecycle.Lifecycle.State
import androidx.lifecycle.coroutineScope
import androidx.test.ext.junit.runners.AndroidJUnit4
import kotlin.test.assertEquals
import kotlinx.coroutines.launch
import org.junit.Test
import org.junit.runner.RunWith
import org.mozilla.fenix.helpers.lifecycle.TestLifecycleOwner

@RunWith(AndroidJUnit4::class)
class SignOutFragmentTest {

    private var dismissals = 0

    @Test
    fun `GIVEN the dialog is started WHEN sign out finishes THEN it is dismissed`() {
        signOutFinished(TestLifecycleOwner(State.STARTED))

        assertEquals(1, dismissals)
    }

    @Test
    fun `GIVEN the dialog has stopped WHEN sign out finishes THEN it is dismissed once started again`() {
        val owner = TestLifecycleOwner(State.CREATED)

        signOutFinished(owner)
        assertEquals(0, dismissals)

        owner.onStart()
        assertEquals(1, dismissals)
    }

    @Test
    fun `GIVEN sign out finished while stopped WHEN the dialog is destroyed THEN it is not dismissed`() {
        val owner = TestLifecycleOwner(State.CREATED)

        signOutFinished(owner)
        owner.onDestroy()

        assertEquals(0, dismissals)
    }

    private fun signOutFinished(owner: TestLifecycleOwner) {
        owner.lifecycle.coroutineScope.launch {
            dismissWhenStarted(owner.lifecycle) { dismissals++ }
        }
    }
}
