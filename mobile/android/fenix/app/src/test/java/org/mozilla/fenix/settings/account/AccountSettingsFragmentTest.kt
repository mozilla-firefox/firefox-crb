/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

package org.mozilla.fenix.settings.account

import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleOwner
import androidx.lifecycle.LifecycleRegistry
import androidx.preference.EditTextPreference
import androidx.preference.Preference
import androidx.preference.PreferenceCategory
import androidx.preference.SwitchPreferenceCompat
import io.mockk.Runs
import io.mockk.every
import io.mockk.just
import io.mockk.mockk
import io.mockk.spyk
import io.mockk.verify
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNull
import kotlin.test.assertTrue
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.test.StandardTestDispatcher
import kotlinx.coroutines.test.resetMain
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import kotlinx.coroutines.test.setMain
import mozilla.components.concept.sync.AccountObserver
import mozilla.components.service.fxa.sync.SyncStatusObserver
import mozilla.components.support.test.robolectric.testContext
import org.junit.After
import org.junit.Before
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.mozilla.fenix.GleanMetrics.SyncAccount
import org.mozilla.fenix.GleanMetrics.SyncSettingsNotice
import org.mozilla.fenix.R
import org.mozilla.fenix.ext.components
import org.mozilla.fenix.helpers.FenixGleanTestRule
import org.mozilla.fenix.utils.Settings
import org.robolectric.RobolectricTestRunner
import org.robolectric.util.ReflectionHelpers

@OptIn(ExperimentalCoroutinesApi::class)
@Suppress("NoDispatchersSetMainInTests") // Lifecycle scopes use Dispatchers.Main.
@RunWith(RobolectricTestRunner::class)
class AccountSettingsFragmentTest {

    @get:Rule val gleanTestRule = FenixGleanTestRule(testContext)

    private val dispatcher = StandardTestDispatcher()
    private lateinit var fragment: AccountSettingsFragment
    private lateinit var lifecycle: LifecycleRegistry
    private lateinit var preferences: Map<String, Preference>
    private lateinit var settings: Settings

    @Before
    fun setUp() {
        Dispatchers.setMain(dispatcher)
        val owner = mockk<LifecycleOwner>()
        lifecycle = LifecycleRegistry.createUnsafe(owner)
        every { owner.lifecycle } returns lifecycle
        lifecycle.currentState = Lifecycle.State.RESUMED
        every { testContext.components.settings.accountSettingsNewUi } returns true
        every { testContext.components.backgroundServices.accountManager.accountNeedsReauth() } returns true

        settings = testContext.components.settings

        preferences = buildMap {
            put(testContext.getString(R.string.pref_key_sync_now), Preference(testContext))
            put(testContext.getString(R.string.pref_key_sync_enable_sync), SwitchPreferenceCompat(testContext))
            put(testContext.getString(R.string.preferences_sync_category), PreferenceCategory(testContext))
            put(testContext.getString(R.string.pref_key_sync_device_name), EditTextPreference(testContext))
            put(
                testContext.getString(R.string.pref_key_account_error_card_auth),
                AccountErrorPreference(testContext).apply { isVisible = false },
            )
            AccountSettingsFragment.SyncEngineUiData.entries.forEach {
                put(testContext.getString(it.prefId), SwitchPreferenceCompat(testContext))
            }
            put(
                testContext.getString(R.string.pref_key_per_device_sync_notice),
                PerDeviceSyncNoticePreference(testContext),
            )
        }
        fragment = spyk()
        every { fragment.context } returns testContext
        every { fragment.viewLifecycleOwner } returns owner
        every { fragment.preferenceScreen } returns mockk(relaxed = true)
        every { fragment.findPreference<Preference>(any()) } answers { preferences[firstArg<String>()] }
        ReflectionHelpers.setField(fragment, "accountManager", testContext.components.backgroundServices.accountManager)
        ReflectionHelpers.setField(
            fragment,
            "accountSettingsStore",
            AccountSettingsFragmentStore(AccountSettingsFragmentState()),
        )
    }

    @After
    fun tearDown() {
        lifecycle.currentState = Lifecycle.State.DESTROYED
        Dispatchers.resetMain()
    }

    @Test
    fun `authentication failure ends syncing without a terminal sync callback`() =
        runTest(dispatcher) {
            val syncObserver = ReflectionHelpers.getField<SyncStatusObserver>(fragment, "syncStatusObserver")
            val accountObserver = ReflectionHelpers.getField<AccountObserver>(fragment, "accountStateObserver")
            val syncNow = preferences.getValue(testContext.getString(R.string.pref_key_sync_now))
            val engines = preferences.getValue(testContext.getString(R.string.preferences_sync_category))
            val deviceName = preferences.getValue(testContext.getString(R.string.pref_key_sync_device_name))

            syncObserver.onStarted()
            runCurrent()
            assertFalse(syncNow.isEnabled)
            assertTrue(engines.shouldDisableDependents())
            assertFalse(deviceName.isEnabled)

            accountObserver.onAuthenticationProblems()
            runCurrent()

            assertEquals(testContext.getString(R.string.preferences_sync_now), syncNow.title)
            assertTrue(syncNow.isEnabled)
            assertFalse(engines.shouldDisableDependents())
            assertTrue(deviceName.isEnabled)
            assertTrue(preferences.getValue(testContext.getString(R.string.pref_key_account_error_card_auth)).isVisible)
            assertFalse(engines.isVisible)
            val deviceSync = preferences.getValue(testContext.getString(R.string.pref_key_sync_enable_sync))
            assertFalse(deviceSync.isEnabled)
            assertFalse((deviceSync as SwitchPreferenceCompat).isChecked)
        }

    @Test
    fun `GIVEN per-device-notice-enabled is true and the notice has not been dismissed WHEN setting up the notice THEN it is visible`() {
        every { settings.perDeviceSyncNoticeEnabled } returns true
        every { settings.shouldShowPerDeviceSyncNotice } returns true
        val notice = perDeviceSyncNotice()
        notice.isVisible = false

        fragment.setUpPerDeviceSyncNotice()

        assertTrue(notice.isVisible)
    }

    @Test
    fun `GIVEN per-device-notice-enabled is false and the notice has not been dismissed WHEN setting up the notice THEN it is hidden`() {
        every { settings.perDeviceSyncNoticeEnabled } returns false
        every { settings.shouldShowPerDeviceSyncNotice } returns true
        val notice = perDeviceSyncNotice()

        fragment.setUpPerDeviceSyncNotice()

        assertFalse(notice.isVisible)
    }

    @Test
    fun `GIVEN per-device-notice-enabled is true and the notice has been dismissed WHEN setting up the notice THEN it is hidden`() {
        every { settings.perDeviceSyncNoticeEnabled } returns true
        every { settings.shouldShowPerDeviceSyncNotice } returns false
        val notice = perDeviceSyncNotice()

        fragment.setUpPerDeviceSyncNotice()

        assertFalse(notice.isVisible)
    }

    @Test
    fun `GIVEN a per-device sync notice WHEN it is dismissed THEN it is hidden and shouldShowPerDeviceSyncNotice is updated`() {
        every { settings.perDeviceSyncNoticeEnabled } returns true
        every { settings.shouldShowPerDeviceSyncNotice } returns true
        val notice = perDeviceSyncNotice()
        fragment.setUpPerDeviceSyncNotice()

        notice.onDismiss?.invoke()

        verify { settings.shouldShowPerDeviceSyncNotice = false }
        assertFalse(notice.isVisible)
    }

    @Test
    fun `GIVEN a per-device sync notice WHEN learn more is clicked THEN the notice is not hidden`() {
        every { settings.perDeviceSyncNoticeEnabled } returns true
        every { settings.shouldShowPerDeviceSyncNotice } returns true
        every { fragment.openPerDeviceSyncSumoTopic() } just Runs
        val notice = perDeviceSyncNotice()
        fragment.setUpPerDeviceSyncNotice()

        notice.onLearnMoreClick?.invoke()

        verify(exactly = 0) { settings.shouldShowPerDeviceSyncNotice = false }
        assertTrue(notice.isVisible)
    }

    @Test
    fun `GIVEN a per-device sync notice WHEN setting it up THEN shown is not recorded until it is actually displayed`() {
        every { settings.perDeviceSyncNoticeEnabled } returns true
        every { settings.shouldShowPerDeviceSyncNotice } returns true

        fragment.setUpPerDeviceSyncNotice()

        assertNull(SyncSettingsNotice.shown.testGetValue())
    }

    @Test
    fun `GIVEN a per-device sync notice WHEN it is displayed THEN shown is recorded`() {
        every { settings.perDeviceSyncNoticeEnabled } returns true
        every { settings.shouldShowPerDeviceSyncNotice } returns true
        val notice = perDeviceSyncNotice()
        fragment.setUpPerDeviceSyncNotice()

        notice.onShown?.invoke()

        assertEquals(1, SyncSettingsNotice.shown.testGetValue()?.size)
    }

    @Test
    fun `GIVEN a per-device sync notice WHEN it is dismissed THEN dismissed is recorded`() {
        every { settings.perDeviceSyncNoticeEnabled } returns true
        every { settings.shouldShowPerDeviceSyncNotice } returns true
        val notice = perDeviceSyncNotice()
        fragment.setUpPerDeviceSyncNotice()

        notice.onDismiss?.invoke()

        assertEquals(1, SyncSettingsNotice.dismissed.testGetValue()?.size)
        assertNull(SyncSettingsNotice.learnMoreClicked.testGetValue())
    }

    @Test
    fun `GIVEN a per-device sync notice WHEN learn more is clicked THEN learnMoreClicked is recorded`() {
        every { settings.perDeviceSyncNoticeEnabled } returns true
        every { settings.shouldShowPerDeviceSyncNotice } returns true
        every { fragment.openPerDeviceSyncSumoTopic() } just Runs
        val notice = perDeviceSyncNotice()
        fragment.setUpPerDeviceSyncNotice()

        notice.onLearnMoreClick?.invoke()

        assertEquals(1, SyncSettingsNotice.learnMoreClicked.testGetValue()?.size)
        assertNull(SyncSettingsNotice.dismissed.testGetValue())
    }

    @Test
    fun `GIVEN a sync engine WHEN it is toggled THEN engineToggled is recorded`() {
        fragment.updateSyncEngineState(AccountSettingsFragment.SyncEngineUiData.HISTORY, true)
        fragment.updateSyncEngineState(AccountSettingsFragment.SyncEngineUiData.BOOKMARKS, false)

        val events = SyncAccount.engineToggled.testGetValue()!!
        assertEquals(2, events.size)
        assertEquals("history", events[0].extra!!["engine"])
        assertEquals("true", events[0].extra!!["enabled"])
        assertEquals("bookmarks", events[1].extra!!["engine"])
        assertEquals("false", events[1].extra!!["enabled"])
    }

    private fun perDeviceSyncNotice() =
        preferences.getValue(testContext.getString(R.string.pref_key_per_device_sync_notice))
            as PerDeviceSyncNoticePreference
}
