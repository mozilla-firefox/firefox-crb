/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

package mozilla.components.service.fxa.store

import mozilla.components.concept.sync.Avatar
import mozilla.components.concept.sync.ConstellationState
import mozilla.components.concept.sync.Profile
import mozilla.components.lib.state.State
import mozilla.components.service.fxa.manager.AccountState
import mozilla.components.service.fxa.sync.SyncConnectionState
import mozilla.components.service.fxa.sync.WorkManagerSyncManager

/**
 * Global state of Sync.
 *
 * @property status The current status of Sync.
 * @property account The current Sync [Account], if any.
 * @property accountState The current [AccountState] of Sync.
 * @property constellationState The current constellation state, if any.
 * @property recognizedIdentity The recognized account identity recovered from a restore credential, if any.
 */
data class SyncState(
    val status: SyncStatus = SyncStatus.NotInitialized,
    val account: Account? = null,
    val accountState: AccountState = AccountState.Unknown,
    val constellationState: ConstellationState? = null,
    val syncConnectionState: SyncConnectionState = SyncConnectionState.Uninitialized,
    val recognizedIdentity: RecognizedAccountIdentity? = null,
) : State

/**
 * Various statuses described the [SyncState].
 *
 * Starts as [NotInitialized]. Becomes [Started] during the length of a Sync. Becomes [Idle] when a Sync is completed.
 * Becomes [Error] when a Sync encounters an error. Becomes [LoggedOut] when Sync is logged out.
 *
 * See [WorkManagerSyncManager] for implementation details.
 */
enum class SyncStatus {
    Started,
    Idle,
    Error,
    NotInitialized,
    LoggedOut,
}

/**
 * Account information available for a synced account.
 *
 * @property uid See [Profile.uid].
 * @property email See [Profile.email].
 * @property avatar See [Profile.avatar].
 * @property displayName See [Profile.displayName].
 */
data class Account(
    val uid: String?,
    val email: String?,
    val avatar: Avatar?,
    val displayName: String?,
)

/**
 * Identity information associated with a previously known account.
 *
 * Unlike [Account], this object does not represent an authenticated or active account and must not be used to determine
 * sign-in status, Sync eligibility, or feature authorization.
 *
 * A recognized identity is independent of [SyncState.accountState] and may coexist with any account state.
 *
 * @property uid The unique identifier associated with the account identity.
 */
data class RecognizedAccountIdentity(val uid: String)
