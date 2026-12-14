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
import androidx.credentials.exceptions.ClearCredentialProviderConfigurationException
import androidx.credentials.exceptions.ClearCredentialUnsupportedException
import androidx.credentials.exceptions.CreateCredentialException
import androidx.credentials.exceptions.CreateCredentialProviderConfigurationException
import androidx.credentials.exceptions.CreateCredentialUnsupportedException
import androidx.credentials.exceptions.GetCredentialException
import androidx.credentials.exceptions.GetCredentialProviderConfigurationException
import androidx.credentials.exceptions.GetCredentialUnsupportedException
import androidx.credentials.exceptions.NoCredentialException
import androidx.credentials.exceptions.restorecredential.CreateRestoreCredentialDomException
import androidx.credentials.exceptions.restorecredential.E2eeUnavailableException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.launch
import mozilla.components.concept.sync.AccountObserver
import mozilla.components.concept.sync.OAuthAccount
import mozilla.components.concept.sync.Profile
import mozilla.components.service.fxa.store.RecognizedAccountIdentity
import mozilla.components.service.fxa.store.SyncAction
import mozilla.components.service.fxa.store.SyncStore
import mozilla.components.support.base.log.logger.Logger
import mozilla.components.support.ktx.kotlin.isValidWebAuthnRpId
import org.json.JSONArray
import org.json.JSONException
import org.json.JSONObject

/**
 * Manages Android Credential Manager Restore Credentials for Firefox Sync Account.
 *
 * Implements Android Credential Manager Restore Credentials flow:
 * 1. Creates or updates a restore key when account profile information becomes available.
 * 2. Retrieves a restore key to recognize a previously known account identity when no local authenticated account
 *    exists.
 * 3. Deletes the restore key when the user signs out.
 *
 * Restore credential state is managed directly via Credential Manager APIs without depending on local app data backup
 * or SharedPreferences.
 *
 * **Provider Dependency:** This class uses only the GMS-free `androidx.credentials` APIs. At runtime, restore
 * credential operations require the host application to include a compatible credential provider as a runtime
 * dependency (for example, `runtimeOnly("androidx.credentials:credentials-play-services-auth:<version>")` in
 * GMS-enabled build variants). On builds or devices without a configured provider, operations safely no-op.
 *
 * @param syncStore Used to surface a recognized identity in the [SyncStore].
 * @param coroutineScope Application-lifetime scope used to launch credential operations independently of UI lifecycles.
 */
class RestoreCredentialsManager
internal constructor(
    private val context: Context,
    private val syncStore: SyncStore? = null,
    private val coroutineScope: CoroutineScope,
    private val relyingPartyId: String = DEFAULT_RP_ID,
    private val credentialManagerProvider: (Context) -> CredentialManager,
) : AccountObserver {

    constructor(
        context: Context,
        syncStore: SyncStore? = null,
        coroutineScope: CoroutineScope,
        relyingPartyId: String = DEFAULT_RP_ID,
    ) : this(
        context = context,
        syncStore = syncStore,
        coroutineScope = coroutineScope,
        relyingPartyId = relyingPartyId,
        credentialManagerProvider = { CredentialManager.create(it) },
    )

    init {
        require(relyingPartyId.isValidWebAuthnRpId()) {
            "relyingPartyId must be a valid domain host (e.g. 'accounts.firefox.com'), got: '$relyingPartyId'"
        }
    }

    private val credentialManager: CredentialManager by lazy {
        credentialManagerProvider(context)
    }

    private val logger = Logger("RestoreCredentialsManager")

    private var restoreJob: Job? = null
    private var createJob: Job? = null

    /**
     * Called when the account state is ready on app startup.
     *
     * If no local authenticated account exists, attempts to recover a recognized account identity from a restore
     * credential.
     */
    override fun onReady(authenticatedAccount: OAuthAccount?) {
        restoreJob?.cancel()
        restoreJob = null

        if (authenticatedAccount == null) {
            logger.debug("No authenticated account, attempting identity restoration.")
            restoreJob = coroutineScope.launch {
                restoreAccountIdentity()
            }
        }
    }

    /** Creates or updates a restore credential when an account profile is updated. */
    override fun onProfileUpdated(profile: Profile) {
        logger.debug("Account onProfileUpdated, creating restore credential.")
        createJob?.cancel()
        createJob = coroutineScope.launch {
            createRestoreCredentialFromProfile(profile)
        }
    }

    private suspend fun createRestoreCredentialFromProfile(profile: Profile) {
        val accountId = profile.uid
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
        logger.debug("Account logged out, clearing restore credential.")
        restoreJob?.cancel()
        restoreJob = null

        createJob?.cancel()
        createJob = null

        clearRestoreCredentialAsync()
        syncStore?.dispatch(SyncAction.UpdateRecognizedIdentity(null))
    }

    /**
     * Creates a restore key using Android Credential Manager with cloud backup and local fallback.
     *
     * @param accountId Unique Firefox Account ID.
     * @param displayName Optional user display name.
     * @param email Optional user email address.
     * @param creationJson Optional custom WebAuthn creation options JSON.
     */
    internal suspend fun createRestoreCredential(
        accountId: String,
        displayName: String? = null,
        email: String? = null,
        creationJson: String? = null,
    ): Boolean {
        if (accountId.isBlank()) {
            logger.warn("Cannot create restore credential for blank account ID.")
            return false
        }

        val requestJson = creationJson ?: generateDefaultCreationJson(accountId, displayName, email, relyingPartyId)

        return createCloudBackedCredential(requestJson)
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
            currentCoroutineContext().ensureActive()
            createLocalCredential(requestJson)
        } catch (e: CreateCredentialException) {
            logCredentialError("create", e)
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
            logCredentialError("create", retryEx, "local fallback")
            false
        }
    }

    /** Retrieves restore credentials and recognizes previously signed-in account identity. */
    internal suspend fun restoreAccountIdentity(): Boolean {
        val restoredJson = getRestoreCredential()
        currentCoroutineContext().ensureActive()
        if (restoredJson.isNullOrEmpty()) {
            return false
        }
        logger.info("Restored credential retrieved from Credential Manager.")
        return recognizeRestoredIdentity(restoredJson)
    }

    /** Retrieves the restore key from Credential Manager. */
    internal suspend fun getRestoreCredential(requestJson: String? = null): String? {
        val authenticationJson = requestJson ?: generateDefaultAuthenticationJson(relyingPartyId)
        val option = GetRestoreCredentialOption(authenticationJson)
        val request = GetCredentialRequest(listOf(option))

        try {
            val response: GetCredentialResponse = credentialManager.getCredential(context, request)
            val restoreCredential = response.credential as? RestoreCredential
            val credentialResponseJson = restoreCredential?.authenticationResponseJson
            if (credentialResponseJson != null) {
                logger.info("Successfully retrieved restore credential from Credential Manager.")
            }
            return credentialResponseJson
        } catch (e: GetCredentialException) {
            logCredentialError("retrieve", e)
            return null
        }
    }

    /** Asynchronously clears the restore credential state. */
    private fun clearRestoreCredentialAsync() {
        coroutineScope.launch {
            clearRestoreCredential()
        }
    }

    /** Deletes the restore key from Android Credential Manager when the user signs out. */
    internal suspend fun clearRestoreCredential(): Boolean {
        try {
            val clearRequest = ClearCredentialStateRequest(ClearCredentialStateRequest.TYPE_CLEAR_RESTORE_CREDENTIAL)
            credentialManager.clearCredentialState(clearRequest)
            logger.info("Successfully cleared restore credential state.")
            return true
        } catch (e: ClearCredentialException) {
            logCredentialError("clear", e)
            return false
        }
    }

    /**
     * Recovers and applies a recognized account identity from a restore credential.
     *
     * @return `true` if the recognized identity was applied.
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

        store.dispatch(SyncAction.UpdateRecognizedIdentity(RecognizedAccountIdentity(uid = accountId)))

        logger.info("Recognized previously signed-in account from restore credential.")
        return true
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
            logCredentialError("extract", e, "invalid assertion JSON")
            null
        }
    }

    /**
     * Logs Credential Manager exceptions, downgrading expected environment limitations (missing provider dependency,
     * unsupported device, or absent credentials) to debug logs.
     */
    private fun logCredentialError(operation: String, e: Throwable, detail: String? = null) {
        val suffix = detail?.let { " ($it)" } ?: ""
        when (e) {
            is CreateCredentialProviderConfigurationException,
            is GetCredentialProviderConfigurationException,
            is ClearCredentialProviderConfigurationException ->
                logger.debug(
                    "Restore credential $operation$suffix skipped: no credential provider configured " +
                        "(missing runtime provider dependency or Play Services): ${e.message}"
                )

            is CreateCredentialUnsupportedException,
            is GetCredentialUnsupportedException,
            is ClearCredentialUnsupportedException ->
                logger.debug(
                    "Restore credential $operation$suffix skipped (${e.javaClass.simpleName}): " +
                        "unsupported on this device: ${e.message}"
                )

            is NoCredentialException ->
                logger.debug("No restore credential found during $operation$suffix: ${e.message}")

            is CreateRestoreCredentialDomException ->
                logger.error("Invalid WebAuthn JSON format during $operation$suffix: ${e.message}", e)

            else ->
                logger.error(
                    "Failed to $operation restore credential$suffix (${e.javaClass.simpleName}): ${e.message}",
                    e,
                )
        }
    }

    companion object {
        private const val USER_ID_BASE64_FLAGS = Base64.URL_SAFE or Base64.NO_WRAP or Base64.NO_PADDING
        private const val DEFAULT_RP_ID = "accounts.firefox.com"
        private const val DEFAULT_CHALLENGE = "d2hpY2ggaXMgYSByYW5kb20gY2hhbGxlbmdl"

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
            relyingPartyId: String = DEFAULT_RP_ID,
        ): String {
            val rp =
                JSONObject().apply {
                    put("name", "Firefox Sync")
                    put("id", relyingPartyId)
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
                    put("challenge", DEFAULT_CHALLENGE)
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
        private fun generateDefaultAuthenticationJson(relyingPartyId: String = DEFAULT_RP_ID): String {
            return JSONObject()
                .apply {
                    put("rpId", relyingPartyId)
                    put("challenge", DEFAULT_CHALLENGE)
                    put("allowCredentials", JSONArray())
                }
                .toString()
        }
    }
}
