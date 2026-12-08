/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

package mozilla.components.feature.ipprotection.storage

import kotlinx.coroutines.test.StandardTestDispatcher
import kotlinx.coroutines.test.runTest
import mozilla.components.feature.ipprotection.store.IPProtectionAction
import mozilla.components.feature.ipprotection.store.IPProtectionStore
import mozilla.components.feature.ipprotection.store.state.AccountStatus
import mozilla.components.service.fxa.manager.AccountState
import mozilla.components.service.fxa.manager.FxaAccountManager
import mozilla.components.service.fxa.store.SyncAction
import mozilla.components.service.fxa.store.SyncStore
import mozilla.components.support.test.argumentCaptor
import mozilla.components.support.test.mock
import org.junit.Assert.assertEquals
import org.junit.Test
import org.mockito.Mockito.atLeastOnce
import org.mockito.Mockito.verify

class IPProtectionStorageSynchronizerTest {

    private val testDispatcher = StandardTestDispatcher()

    @Test
    fun `FxaAccountStoreSync maps RestoredIdentity to NeedsAuthentication`() =
        runTest(testDispatcher) {
            val syncStore = SyncStore()
            val ipProtectionStore: IPProtectionStore = mock()
            val accountManager: FxaAccountManager = mock()

            val synchronizer =
                FxaAccountStoreSync(
                    syncStore = syncStore,
                    ipProtectionStore = ipProtectionStore,
                    lazyAccountManager = lazy { accountManager },
                    dispatcher = testDispatcher,
                )

            synchronizer.initialize()
            testDispatcher.scheduler.advanceUntilIdle()

            syncStore.dispatch(SyncAction.UpdateAccountState(AccountState.RestoredIdentity))
            testDispatcher.scheduler.advanceUntilIdle()

            val actionCaptor = argumentCaptor<IPProtectionAction.AccountAction.AccountManagerStateChanged>()
            verify(ipProtectionStore, atLeastOnce()).dispatch(actionCaptor.capture())

            val lastAction = actionCaptor.value
            assertEquals(AccountStatus.NeedsAuthentication, lastAction.status)
        }
}
