/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

package org.mozilla.fenix.ext

import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.launch
import kotlinx.coroutines.test.StandardTestDispatcher
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.advanceUntilIdle
import kotlinx.coroutines.test.runTest
import mozilla.components.support.utils.RunWhenReadyQueue
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

@OptIn(ExperimentalCoroutinesApi::class)
class RunWhenReadyQueueTest {

    @Test
    fun `awaitReady suspends until the queue is ready`() = runTest {
        val queue = RunWhenReadyQueue(TestScope(StandardTestDispatcher(testScheduler)))
        var resumed = false

        launch {
            queue.awaitReady()
            resumed = true
        }
        advanceUntilIdle()
        assertFalse(resumed)

        queue.ready()
        advanceUntilIdle()
        assertTrue(resumed)
    }

    @Test
    fun `awaitReady returns immediately if the queue is already ready`() = runTest {
        val queue = RunWhenReadyQueue(TestScope(StandardTestDispatcher(testScheduler)))
        queue.ready()
        advanceUntilIdle()

        queue.awaitReady()
    }

    @Test
    fun `awaitReady can be cancelled before the queue is ready`() = runTest {
        val queue = RunWhenReadyQueue(TestScope(StandardTestDispatcher(testScheduler)))
        var resumed = false

        val job = launch {
            queue.awaitReady()
            resumed = true
        }
        advanceUntilIdle()
        job.cancel()

        queue.ready()
        advanceUntilIdle()
        assertFalse(resumed)
    }
}
