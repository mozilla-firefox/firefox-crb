/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

package mozilla.components.feature.accounts

import android.content.Context
import android.util.Base64
import androidx.credentials.ClearCredentialStateRequest
import androidx.credentials.CreateRestoreCredentialRequest
import androidx.credentials.CredentialManager
import androidx.credentials.GetCredentialRequest
import androidx.credentials.GetCredentialResponse
import androidx.credentials.GetRestoreCredentialOption
import androidx.credentials.RestoreCredential
import androidx.credentials.exceptions.ClearCredentialException
import androidx.credentials.exceptions.CreateCredentialException
import androidx.credentials.exceptions.GetCredentialException
import androidx.credentials.exceptions.restorecredential.CreateRestoreCredentialDomException
import androidx.credentials.exceptions.restorecredential.E2eeUnavailableException
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import mozilla.components.concept.sync.AccountObserver
import mozilla.components.concept.sync.AuthType
import mozilla.components.concept.sync.OAuthAccount
import mozilla.components.concept.sync.Profile
import mozilla.components.service.fxa.manager.AccountState
import mozilla.components.service.fxa.store.RestoredIdentityInfo
import mozilla.components.service.fxa.store.SyncAction
import mozilla.components.service.fxa.store.SyncStore
import mozilla.components.support.base.log.logger.Logger
import org.json.JSONArray
import org.json.JSONException
import org.json.JSONObject

/**
 * Manages Android Credential Manager Restore Credentials for Firefox Sync Account.
 *
 * Implements Android Credential Manager Restore Credentials flow:
 * 1. Creates a restore key when a user signs in with Firefox Sync account.
 * 2. Retrieves a restore key on device setup / first launch to recognize previously signed-in account identity.
 * 3. Deletes the restore key when the user signs out.
 *
 * Restore credential state is managed directly via Credential Manager APIs without depending on local app data backup
 * or SharedPreferences.
 *
 * @param syncStore Used to surface a recognized identity in the sync store.
 * @param coroutineScope Scope used to launch fire-and-forget work.
 * @param ioDispatcher Dispatcher used to run Credential Manager operations.
 * @param credentialManagerProvider Provider for Android Credential Manager.
 */
class RestoreCredentialsManager
internal constructor(
    private val context: Context,
    private val syncStore: SyncStore? = null,
    private val coroutineScope: CoroutineScope,
    private val ioDispatcher: CoroutineDispatcher = Dispatchers.IO,
    private val credentialManagerProvider: (Context) -> CredentialManager,
) : AccountObserver {

    constructor(
        context: Context,
        syncStore: SyncStore? = null,
        coroutineScope: CoroutineScope,
        ioDispatcher: CoroutineDispatcher = Dispatchers.IO,
    ) : this(
        context = context,
        syncStore = syncStore,
        coroutineScope = coroutineScope,
        ioDispatcher = ioDispatcher,
        credentialManagerProvider = { CredentialManager.create(it) },
    )

    private val credentialManager: CredentialManager by lazy {
        credentialManagerProvider(context)
    }

    private val logger = Logger("RestoreCredentialsManager")

    /**
     * Called when the account state is ready on app startup.
     *
     * - If no local authenticated account exists ([authenticatedAccount] is null), triggers credential restoration.
     * - If a local authenticated account exists ([authenticatedAccount] is non-null), creates/refreshes the restore
     *   credential.
     */
    override fun onReady(authenticatedAccount: OAuthAccount?) {
        if (authenticatedAccount == null) {
            coroutineScope.launch {
                restoreAccountIdentity()
            }
        } else {
            createRestoreCredentialFromAccount(authenticatedAccount)
        }
    }

    /** Creates a restore credential when an account is authenticated. */
    override fun onAuthenticated(account: OAuthAccount, authType: AuthType) {
        if (authType != AuthType.Existing) {
            createRestoreCredentialFromAccount(account)
        }
    }

    /** Creates or updates a restore credential when an account profile is updated. */
    override fun onProfileUpdated(profile: Profile) {
        coroutineScope.launch {
            createRestoreCredentialFromProfile(profile)
        }
    }

    private fun createRestoreCredentialFromAccount(account: OAuthAccount) {
        coroutineScope.launch {
            val profile = account.getProfile()
            createRestoreCredentialFromProfile(profile)
        }
    }

    private suspend fun createRestoreCredentialFromProfile(profile: Profile?) {
        val accountId = profile?.uid
        if (!accountId.isNullOrEmpty()) {
            createRestoreCredential(
                accountId = accountId,
                displayName = profile.displayName,
                email = profile.email,
            )
        }
    }

    /** Clears any recognized restore identity and restore credential state when the account logs out. */
    override fun onLoggedOut() {
        clearRestoreCredentialAsync()
    }

    /**
     * Creates a restore key using Android Credential Manager with cloud backup and local fallback.
     *
     * @param accountId Unique Firefox Account ID.
     * @param displayName Optional user display name.
     * @param email Optional user email address.
     * @param creationJson Optional custom WebAuthn creation options JSON.
     */
    suspend fun createRestoreCredential(
        accountId: String,
        displayName: String? = null,
        email: String? = null,
        creationJson: String? = null,
    ): Boolean =
        withContext(ioDispatcher) {
            if (accountId.isBlank()) {
                logger.warn("Cannot create restore credential for blank account ID.")
                return@withContext false
            }

            val requestJson = creationJson ?: generateDefaultCreationJson(accountId, displayName, email)

            createCloudBackedCredential(requestJson)
        }

    /** Attempts to create a cloud-backed restore key (`isCloudBackupEnabled = true`). */
    private suspend fun createCloudBackedCredential(requestJson: String): Boolean {
        return try {
            val request =
                CreateRestoreCredentialRequest(
                    requestJson = requestJson,
                    isCloudBackupEnabled = true,
                )
            credentialManager.createCredential(context, request)
            logger.info("Successfully created cloud-backed restore credential.")
            true
        } catch (e: E2eeUnavailableException) {
            logger.info("E2EE unavailable for cloud backup, retrying with local restore key: ${e.message}")
            createLocalCredential(requestJson)
        } catch (e: CreateCredentialException) {
            logCredentialCreationError(e)
            false
        }
    }

    /** Creates a local restore key (`isCloudBackupEnabled = false`) when cloud backup is unavailable. */
    private suspend fun createLocalCredential(requestJson: String): Boolean {
        return try {
            val localRequest =
                CreateRestoreCredentialRequest(
                    requestJson = requestJson,
                    isCloudBackupEnabled = false,
                )
            credentialManager.createCredential(context, localRequest)
            logger.info("Successfully created local restore credential.")
            true
        } catch (retryEx: CreateCredentialException) {
            logger.error("Failed to create local restore credential on fallback: ${retryEx.message}", retryEx)
            false
        }
    }

    /** Logs specific Credential Manager creation errors. */
    private fun logCredentialCreationError(e: CreateCredentialException) {
        when (e) {
            is CreateRestoreCredentialDomException ->
                logger.error("Invalid WebAuthn JSON format for restore credential: ${e.message}", e)
            else -> logger.error("Failed to create restore credential: ${e.message}", e)
        }
    }

    /** Retrieves restore credentials and recognizes previously signed-in account identity. */
    suspend fun restoreAccountIdentity(): Boolean =
        withContext(ioDispatcher) {
            val restoredJson = getRestoreCredential()
            if (restoredJson.isNullOrEmpty()) {
                return@withContext false
            }
            logger.info("Restored credential retrieved from Credential Manager.")
            recognizeRestoredIdentity(restoredJson)
        }

    /** Retrieves the restore key from Credential Manager. */
    suspend fun getRestoreCredential(requestJson: String? = null): String? =
        withContext(ioDispatcher) {
            val authenticationJson = requestJson ?: generateDefaultAuthenticationJson()
            val option = GetRestoreCredentialOption(authenticationJson)
            val request = GetCredentialRequest(listOf(option))

            try {
                val response: GetCredentialResponse = credentialManager.getCredential(context, request)
                val restoreCredential = response.credential as? RestoreCredential
                val credentialResponseJson = restoreCredential?.authenticationResponseJson
                if (credentialResponseJson != null) {
                    logger.info("Successfully retrieved restore credential from Credential Manager.")
                }
                credentialResponseJson
            } catch (e: GetCredentialException) {
                logger.debug("No restore credential retrieved: ${e.message}")
                null
            }
        }

    /** Asynchronously clears the restore credential state. */
    fun clearRestoreCredentialAsync() {
        coroutineScope.launch {
            clearRestoreCredential()
        }
    }

    /** Deletes the restore key from Android Credential Manager when the user signs out. */
    suspend fun clearRestoreCredential(): Boolean =
        withContext(ioDispatcher) {
            try {
                val clearRequest =
                    ClearCredentialStateRequest(ClearCredentialStateRequest.TYPE_CLEAR_RESTORE_CREDENTIAL)
                credentialManager.clearCredentialState(clearRequest)
                logger.info("Successfully cleared restore credential state.")
                true
            } catch (e: ClearCredentialException) {
                logger.error("Failed to clear restore credential state: ${e.message}", e)
                false
            }
        }

    /**
     * Recovers and applies a previously signed-in account identity from a restore credential.
     *
     * @return `true` if the restored identity was applied.
     */
    private fun recognizeRestoredIdentity(assertionJson: String): Boolean {
        val accountId = extractAccountId(assertionJson)
        if (accountId.isNullOrEmpty()) {
            logger.warn("Could not recover account id from the restored credential.")
            return false
        }

        val store =
            syncStore
                ?: run {
                    logger.warn("No SyncStore available to apply restored identity.")
                    return false
                }

        val previousState = store.state.accountState

        store.dispatch(SyncAction.RestoreIdentity(RestoredIdentityInfo(uid = accountId)))

        val applied = store.state.accountState == AccountState.RestoredIdentity

        if (applied) {
            logger.info("Recognized previously signed-in account from restore credential.")
        } else {
            logger.info("Skipping restored identity because current state is $previousState.")
        }

        return applied
    }

    /** Parses assertion JSON and extracts the base64url-decoded account ID from `userHandle`. */
    private fun extractAccountId(assertionJson: String): String? {
        return try {
            val response = JSONObject(assertionJson).optJSONObject("response") ?: return null

            if (response.isNull("userHandle")) {
                return null
            }

            response.optString("userHandle").takeIf { it.isNotEmpty() }?.let(::decodeAccountId)
        } catch (e: JSONException) {
            logger.error(
                "Failed to parse restore credential assertion JSON: ${e.message}",
                e,
            )
            null
        }
    }

    companion object {
        private const val USER_ID_BASE64_FLAGS = Base64.URL_SAFE or Base64.NO_WRAP or Base64.NO_PADDING

        /** Encodes [accountId] to base64url for the `user.id` field (max 64 bytes WebAuthn limit). */
        private fun encodeAccountId(accountId: String): String =
            Base64.encodeToString(accountId.toByteArray(Charsets.UTF_8), USER_ID_BASE64_FLAGS)

        /** Decodes base64url [value] from `userHandle` back to account ID. */
        private fun decodeAccountId(value: String): String? =
            try {
                String(
                        Base64.decode(value, USER_ID_BASE64_FLAGS),
                        Charsets.UTF_8,
                    )
                    .takeIf { it.isNotBlank() }
            } catch (_: IllegalArgumentException) {
                null
            }

        /**
         * Generates the default WebAuthn `PublicKeyCredentialCreationOptionsJSON` payload required by Android
         * Credential Manager's [CreateRestoreCredentialRequest] API to create a restore key.
         *
         * The Android Credential Manager API strictly requires valid WebAuthn JSON structure. The current
         * implementation intentionally generates compliant WebAuthn options locally because restore credentials are
         * being used for account recognition (prompting sign-in via existing FxA OAuth flow), rather than full passkey
         * authentication. The static challenge value is used solely to satisfy Credential Manager's WebAuthn JSON
         * schema requirement and does not perform server-side cryptographic assertion validation. The [accountId] is
         * base64url-encoded into `user.id` so it can be losslessly recovered from the assertion's `userHandle` during
         * identity restoration.
         *
         * Note: When dynamic FxA server WebAuthn endpoints are integrated in the future, server-issued options can
         * override this default payload.
         */
        private fun generateDefaultCreationJson(
            accountId: String,
            displayName: String? = null,
            email: String? = null,
        ): String {
            val rp =
                JSONObject().apply {
                    put("name", "Firefox Sync")
                    put("id", "accounts.firefox.com")
                }
            val user =
                JSONObject().apply {
                    put("id", encodeAccountId(accountId))
                    put("name", email ?: accountId)
                    put("displayName", displayName ?: email ?: "Firefox User")
                }
            val pubKeyCredParam =
                JSONObject().apply {
                    put("type", "public-key")
                    put("alg", -7)
                }
            val pubKeyCredParams =
                JSONArray().apply {
                    put(pubKeyCredParam)
                }

            return JSONObject()
                .apply {
                    put("rp", rp)
                    put("user", user)
                    put("challenge", "d2hpY2ggaXMgYSByYW5kb20gY2hhbGxlbmdl")
                    put("pubKeyCredParams", pubKeyCredParams)
                    put("attestation", "none")
                }
                .toString()
        }

        /**
         * Generates the default WebAuthn `PublicKeyCredentialRequestOptionsJSON` payload required by Android Credential
         * Manager's [GetRestoreCredentialOption] API to query for existing restore keys.
         *
         * The Android Credential Manager API strictly requires valid WebAuthn JSON structure to execute key retrieval.
         * The current implementation intentionally generates compliant WebAuthn options locally because restore
         * credentials are being used for account recognition rather than full passkey authentication.
         *
         * Note: When dynamic FxA server WebAuthn endpoints are integrated in the future, server-issued options can
         * override this default payload.
         */
        private fun generateDefaultAuthenticationJson(): String {
            return JSONObject()
                .apply {
                    put("rpId", "accounts.firefox.com")
                    put("challenge", "d2hpY2ggaXMgYSByYW5kb20gY2hhbGxlbmdl")
                    put("allowCredentials", JSONArray())
                }
                .toString()
        }
    }
}
