/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

package mozilla.components.service.fxa.store

import mozilla.components.concept.sync.Avatar
import mozilla.components.concept.sync.ConstellationState
import mozilla.components.concept.sync.Profile
import mozilla.components.lib.state.State
import mozilla.components.service.fxa.manager.AccountState
import mozilla.components.service.fxa.sync.WorkManagerSyncManager

/**
 * Global state of Sync.
 *
 * @property status The current status of Sync.
 * @property account The current Sync [Account], if any.
 * @property accountState The current [AccountState] of Sync.
 * @property constellationState The current constellation state, if any.
 * @property restoredIdentity The recognized account identity recovered from a restore credential, if any.
 */
data class SyncState(
    val status: SyncStatus = SyncStatus.NotInitialized,
    val account: Account? = null,
    val accountState: AccountState = AccountState.Unknown,
    val constellationState: ConstellationState? = null,
    val restoredIdentity: RestoredIdentityInfo? = null,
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
 * Identity information recovered from Android Credential Manager restore credentials.
 *
 * A restored identity indicates that Firefox recognized a previously used Firefox Account on this device, but the user
 * has not yet authenticated through the Firefox Accounts sign-in flow.
 *
 * Unlike [Account], this object does not represent an authenticated or active Sync account and must not be used to
 * determine sign-in status or Sync eligibility.
 *
 * @property uid The Firefox Account identifier recovered from the restore credential.
 */
data class RestoredIdentityInfo(val uid: String)
