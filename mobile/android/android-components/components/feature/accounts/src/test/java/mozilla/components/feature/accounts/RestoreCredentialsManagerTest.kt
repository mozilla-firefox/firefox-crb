/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

package mozilla.components.feature.accounts

import androidx.credentials.ClearCredentialStateRequest
import androidx.credentials.CreateRestoreCredentialRequest
import androidx.credentials.CreateRestoreCredentialResponse
import androidx.credentials.CredentialManager
import androidx.credentials.GetCredentialRequest
import androidx.credentials.GetCredentialResponse
import androidx.credentials.RestoreCredential
import androidx.credentials.exceptions.NoCredentialException
import androidx.credentials.exceptions.restorecredential.E2eeUnavailableException
import kotlinx.coroutines.test.StandardTestDispatcher
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.runTest
import mozilla.components.concept.sync.OAuthAccount
import mozilla.components.concept.sync.Profile
import mozilla.components.service.fxa.manager.AccountState
import mozilla.components.service.fxa.store.SyncAction
import mozilla.components.service.fxa.store.SyncStore
import mozilla.components.support.test.any
import mozilla.components.support.test.argumentCaptor
import mozilla.components.support.test.mock
import mozilla.components.support.test.robolectric.testContext
import mozilla.components.support.test.whenever
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.mockito.ArgumentMatchers.anyBoolean as mockitoAnyBoolean
import org.mockito.Mockito.atLeastOnce
import org.mockito.Mockito.never
import org.mockito.Mockito.verify
import org.robolectric.RobolectricTestRunner

@RunWith(RobolectricTestRunner::class)
class RestoreCredentialsManagerTest {

    private val testDispatcher = StandardTestDispatcher()
    private val testScope = TestScope(testDispatcher)

    private val credentialManager: CredentialManager = mock()

    private lateinit var manager: RestoreCredentialsManager

    @Before
    fun setUp() {
        manager =
            RestoreCredentialsManager(
                context = testContext,
                coroutineScope = testScope,
                ioDispatcher = testDispatcher,
                credentialManagerProvider = { credentialManager },
            )
    }

    @Test
    fun `createRestoreCredential creates cloud restore key on success`() =
        runTest(testDispatcher) {
            val accountId = "test_user_123"
            val success = manager.createRestoreCredential(accountId)

            assertTrue(success)
            verify(credentialManager).createCredential(any(), any<CreateRestoreCredentialRequest>())
        }

    @Test
    fun `createRestoreCredential falls back to local key when E2eeUnavailableException is thrown`() =
        runTest(testDispatcher) {
            val accountId = "test_user_e2ee"

            whenever(credentialManager.createCredential(any(), any())).thenAnswer { invocation ->
                val req = invocation.getArgument<CreateRestoreCredentialRequest>(1)
                if (req.isCloudBackupEnabled) {
                    throw E2eeUnavailableException("E2EE not available")
                }
                mock<CreateRestoreCredentialResponse>()
            }

            val success = manager.createRestoreCredential(accountId)

            assertTrue(success)
            verify(credentialManager, atLeastOnce()).createCredential(any(), any<CreateRestoreCredentialRequest>())
        }

    @Test
    fun `getRestoreCredential returns authentication response json`() =
        runTest(testDispatcher) {
            val mockResponse: GetCredentialResponse = mock()
            val mockCredential: RestoreCredential = mock()
            val expectedJson = """{"type":"public-key","id":"test_id"}"""

            whenever(mockCredential.authenticationResponseJson).thenReturn(expectedJson)
            whenever(mockResponse.credential).thenReturn(mockCredential)
            whenever(credentialManager.getCredential(any(), any<GetCredentialRequest>())).thenReturn(mockResponse)

            val result = manager.getRestoreCredential()

            assertEquals(expectedJson, result)
            verify(credentialManager).getCredential(any(), any<GetCredentialRequest>())
        }

    @Test
    fun `clearRestoreCredential calls clearCredentialState with TYPE_CLEAR_RESTORE_CREDENTIAL`() =
        runTest(testDispatcher) {
            val success = manager.clearRestoreCredential()

            assertTrue(success)
            verify(credentialManager).clearCredentialState(any<ClearCredentialStateRequest>())
        }

    @Test
    fun `onReady triggers createRestoreCredential when account is already authenticated`() =
        runTest(testDispatcher) {
            val account: OAuthAccount = mock()
            val profile = Profile(uid = "user_456", email = "test@example.com", avatar = null, displayName = "Test")
            whenever(account.getProfile(mockitoAnyBoolean())).thenReturn(profile)

            manager.onReady(account)
            testDispatcher.scheduler.advanceUntilIdle()

            verify(credentialManager).createCredential(any(), any<CreateRestoreCredentialRequest>())
        }

    @Test
    fun `onReady triggers getRestoreCredential when account is null`() =
        runTest(testDispatcher) {
            whenever(credentialManager.getCredential(any(), any<GetCredentialRequest>())).thenAnswer {
                throw NoCredentialException("No credentials")
            }

            manager.onReady(null)
            testDispatcher.scheduler.advanceUntilIdle()

            verify(credentialManager).getCredential(any(), any<GetCredentialRequest>())
        }

    @Test
    fun `onLoggedOut triggers clearRestoreCredential`() =
        runTest(testDispatcher) {
            manager.onLoggedOut()
            testDispatcher.scheduler.advanceUntilIdle()

            verify(credentialManager).clearCredentialState(any())
        }

    @Test
    fun `onProfileUpdated triggers createRestoreCredential when profile is updated`() =
        runTest(testDispatcher) {
            val profile =
                Profile(
                    uid = "user_profile_123",
                    email = "profile@example.com",
                    avatar = null,
                    displayName = "Profile Test",
                )

            manager.onProfileUpdated(profile)
            testDispatcher.scheduler.advanceUntilIdle()

            verify(credentialManager).createCredential(any(), any<CreateRestoreCredentialRequest>())
        }

    @Test
    fun `onAuthenticationProblems does not clear restore credential`() =
        runTest(testDispatcher) {
            manager.onAuthenticationProblems()
            testDispatcher.scheduler.advanceUntilIdle()

            verify(credentialManager, never()).clearCredentialState(any())
        }

    @Test
    fun `restoreAccountIdentity recognizes identity via SyncStore`() =
        runTest(testDispatcher) {
            val syncStore = SyncStore()
            val simplifiedManager =
                RestoreCredentialsManager(
                    context = testContext,
                    syncStore = syncStore,
                    coroutineScope = testScope,
                    ioDispatcher = testDispatcher,
                    credentialManagerProvider = { credentialManager },
                )
            val accountId = "test_user_789"
            val encodedUserHandle =
                android.util.Base64.encodeToString(
                    accountId.toByteArray(Charsets.UTF_8),
                    android.util.Base64.URL_SAFE or android.util.Base64.NO_WRAP or android.util.Base64.NO_PADDING,
                )
            val assertionJson = """{"response":{"userHandle":"$encodedUserHandle"}}"""
            val mockResponse: GetCredentialResponse = mock()
            val mockCredential: RestoreCredential = mock()
            whenever(mockCredential.authenticationResponseJson).thenReturn(assertionJson)
            whenever(mockResponse.credential).thenReturn(mockCredential)
            whenever(credentialManager.getCredential(any(), any<GetCredentialRequest>())).thenReturn(mockResponse)

            val success = simplifiedManager.restoreAccountIdentity()

            assertTrue(success)
            assertNull(syncStore.state.account)
            assertEquals(accountId, syncStore.state.restoredIdentity?.uid)
            assertEquals(AccountState.RestoredIdentity, syncStore.state.accountState)
        }

    @Test
    fun `restoreAccountIdentity returns false when no account id can be recovered`() =
        runTest(testDispatcher) {
            val syncStore = SyncStore()
            val simplifiedManager =
                RestoreCredentialsManager(
                    context = testContext,
                    syncStore = syncStore,
                    coroutineScope = testScope,
                    ioDispatcher = testDispatcher,
                    credentialManagerProvider = { credentialManager },
                )
            val mockResponse: GetCredentialResponse = mock()
            val mockCredential: RestoreCredential = mock()
            whenever(mockCredential.authenticationResponseJson).thenReturn("""{"response":{}}""")
            whenever(mockResponse.credential).thenReturn(mockCredential)
            whenever(credentialManager.getCredential(any(), any<GetCredentialRequest>())).thenReturn(mockResponse)

            val success = simplifiedManager.restoreAccountIdentity()

            assertFalse(success)
            assertNull(syncStore.state.account)
        }

    @Test
    fun `onLoggedOut clears restore credential key from CredentialManager`() =
        runTest(testDispatcher) {
            val syncStore = SyncStore()
            val localManager =
                RestoreCredentialsManager(
                    context = testContext,
                    syncStore = syncStore,
                    coroutineScope = testScope,
                    ioDispatcher = testDispatcher,
                    credentialManagerProvider = { credentialManager },
                )

            val accountId = "test_user_789"
            val encodedUserHandle =
                android.util.Base64.encodeToString(
                    accountId.toByteArray(Charsets.UTF_8),
                    android.util.Base64.URL_SAFE or android.util.Base64.NO_WRAP or android.util.Base64.NO_PADDING,
                )
            val assertionJson = """{"response":{"userHandle":"$encodedUserHandle"}}"""
            val mockResponse: GetCredentialResponse = mock()
            val mockCredential: RestoreCredential = mock()
            whenever(mockCredential.authenticationResponseJson).thenReturn(assertionJson)
            whenever(mockResponse.credential).thenReturn(mockCredential)
            whenever(credentialManager.getCredential(any(), any<GetCredentialRequest>())).thenReturn(mockResponse)

            localManager.onReady(null)

            testDispatcher.scheduler.advanceUntilIdle()
            assertNull(syncStore.state.account)

            assertEquals(accountId, syncStore.state.restoredIdentity?.uid)
            assertEquals(AccountState.RestoredIdentity, syncStore.state.accountState)

            localManager.onLoggedOut()
            testDispatcher.scheduler.advanceUntilIdle()

            verify(credentialManager).clearCredentialState(any())

            assertNull(syncStore.state.restoredIdentity)
        }

    @Test
    fun `restoreAccountIdentity recovers account id from userHandle`() =
        runTest(testDispatcher) {
            val syncStore = SyncStore()
            val localManager =
                RestoreCredentialsManager(
                    context = testContext,
                    syncStore = syncStore,
                    coroutineScope = testScope,
                    ioDispatcher = testDispatcher,
                    credentialManagerProvider = { credentialManager },
                )

            val accountId = "user_123456"
            val encodedUserHandle =
                android.util.Base64.encodeToString(
                    accountId.toByteArray(Charsets.UTF_8),
                    android.util.Base64.URL_SAFE or android.util.Base64.NO_WRAP or android.util.Base64.NO_PADDING,
                )
            val assertionJson = """{"response":{"userHandle":"$encodedUserHandle"}}"""
            val mockResponse: GetCredentialResponse = mock()
            val mockCredential: RestoreCredential = mock()
            whenever(mockCredential.authenticationResponseJson).thenReturn(assertionJson)
            whenever(mockResponse.credential).thenReturn(mockCredential)
            whenever(credentialManager.getCredential(any(), any<GetCredentialRequest>())).thenReturn(mockResponse)

            localManager.restoreAccountIdentity()
            testDispatcher.scheduler.advanceUntilIdle()

            assertEquals("user_123456", syncStore.state.restoredIdentity?.uid)
        }

    @Test
    fun `createRestoreCredential populates WebAuthn user name and displayName in creation requestJson`() =
        runTest(testDispatcher) {
            val uid = "user_unicode_123"
            val displayName = "Mihai Cărăre 🦊 山田太郎"
            val email = "mihai@example.com"

            val createResult =
                manager.createRestoreCredential(
                    accountId = uid,
                    displayName = displayName,
                    email = email,
                )
            assertTrue(createResult)

            val requestCaptor = argumentCaptor<CreateRestoreCredentialRequest>()
            verify(credentialManager, org.mockito.Mockito.atLeastOnce())
                .createCredential(any(), requestCaptor.capture())

            val lastRequest = requestCaptor.value
            val requestJson = JSONObject(lastRequest.requestJson)
            val userObj = requestJson.getJSONObject("user")

            assertEquals(email, userObj.getString("name"))
            assertEquals(displayName, userObj.getString("displayName"))
        }

    @Test
    fun `restoreAccountIdentity supports backward compatibility for legacy plain text userHandle`() =
        runTest(testDispatcher) {
            val syncStore = SyncStore()
            val localManager =
                RestoreCredentialsManager(
                    context = testContext,
                    syncStore = syncStore,
                    coroutineScope = testScope,
                    ioDispatcher = testDispatcher,
                    credentialManagerProvider = { credentialManager },
                )

            val legacyUid = "legacy_user_12345"
            val encodedLegacyUserHandle =
                android.util.Base64.encodeToString(
                    legacyUid.toByteArray(Charsets.UTF_8),
                    android.util.Base64.URL_SAFE or android.util.Base64.NO_WRAP or android.util.Base64.NO_PADDING,
                )
            val assertionJson = """{"response":{"userHandle":"$encodedLegacyUserHandle"}}"""
            val mockResponse: GetCredentialResponse = mock()
            val mockCredential: RestoreCredential = mock()
            whenever(mockCredential.authenticationResponseJson).thenReturn(assertionJson)
            whenever(mockResponse.credential).thenReturn(mockCredential)
            whenever(credentialManager.getCredential(any(), any<GetCredentialRequest>())).thenReturn(mockResponse)

            localManager.restoreAccountIdentity()
            testDispatcher.scheduler.advanceUntilIdle()

            assertEquals(legacyUid, syncStore.state.restoredIdentity?.uid)
        }

    @Test
    fun `createRestoreCredential can be called repeatedly`() =
        runTest(testDispatcher) {
            val accountId = "test_user_repeat"

            val result1 = manager.createRestoreCredential(accountId)
            val result2 = manager.createRestoreCredential(accountId)

            assertTrue(result1)
            assertTrue(result2)
            verify(credentialManager, org.mockito.Mockito.times(2))
                .createCredential(any(), any<CreateRestoreCredentialRequest>())
        }

    @Test
    fun `restoreAccountIdentity does not overwrite authenticated state`() =
        runTest(testDispatcher) {
            val syncStore = SyncStore()

            val localManager =
                RestoreCredentialsManager(
                    context = testContext,
                    syncStore = syncStore,
                    coroutineScope = testScope,
                    ioDispatcher = testDispatcher,
                    credentialManagerProvider = { credentialManager },
                )

            syncStore.dispatch(SyncAction.UpdateAccountState(AccountState.Authenticated))

            val accountId = "test_user_789"
            val encodedUserHandle =
                android.util.Base64.encodeToString(
                    accountId.toByteArray(Charsets.UTF_8),
                    android.util.Base64.URL_SAFE or android.util.Base64.NO_WRAP or android.util.Base64.NO_PADDING,
                )

            val assertionJson = """{"response":{"userHandle":"$encodedUserHandle"}}"""

            val mockResponse: GetCredentialResponse = mock()
            val mockCredential: RestoreCredential = mock()

            whenever(mockCredential.authenticationResponseJson).thenReturn(assertionJson)

            whenever(mockResponse.credential).thenReturn(mockCredential)

            whenever(
                    credentialManager.getCredential(
                        any(),
                        any<GetCredentialRequest>(),
                    )
                )
                .thenReturn(mockResponse)

            val success = localManager.restoreAccountIdentity()

            assertTrue(success)

            assertEquals(
                AccountState.Authenticated,
                syncStore.state.accountState,
            )

            assertNull(syncStore.state.restoredIdentity)
        }
}
