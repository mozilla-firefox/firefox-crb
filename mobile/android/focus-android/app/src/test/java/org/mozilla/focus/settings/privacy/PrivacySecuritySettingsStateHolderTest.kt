/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

package org.mozilla.focus.settings.privacy

import android.os.Looper.getMainLooper
import androidx.core.content.edit
import androidx.preference.PreferenceManager
import mozilla.components.concept.engine.DefaultSettings
import mozilla.components.support.test.robolectric.testContext
import mozilla.telemetry.glean.testing.GleanTestRule
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.mozilla.focus.GleanMetrics.PrivacySettings
import org.mozilla.focus.R
import org.mozilla.focus.TestFocusApplication
import org.mozilla.focus.engine.EngineSharedPreferencesListener
import org.mozilla.focus.ext.settings
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(application = TestFocusApplication::class)
class PrivacySecuritySettingsStateHolderTest {

    @get:Rule val gleanTestRule = GleanTestRule(testContext)

    private val settings = testContext.settings
    private val preferences = PreferenceManager.getDefaultSharedPreferences(testContext)
    private var hasExceptions = false
    private val usageReportingChanges = mutableListOf<Boolean>()
    private var recreateCount = 0

    private fun createStateHolder(canUseBiometricFeature: Boolean = true) =
        PrivacySecuritySettingsStateHolder(
            context = testContext,
            settings = settings,
            engineSettings = DefaultSettings(),
            engineSharedPreferencesListener = EngineSharedPreferencesListener(testContext),
            fetchHasExceptions = { onResult -> onResult(hasExceptions) },
            setUsageReporting = { usageReportingChanges.add(it) },
            recreateActivity = { recreateCount++ },
            canUseBiometricFeature = { canUseBiometricFeature },
        )

    private fun turnOnStealthPreference() {
        preferences.edit { putBoolean(testContext.getString(R.string.pref_key_secure), true) }
        shadowOf(getMainLooper()).idle()
    }

    @Test
    fun `GIVEN the page is resumed WHEN a preference changes THEN it is recorded and shown`() {
        val stateHolder = createStateHolder()
        stateHolder.resume()

        turnOnStealthPreference()

        assertEquals(1, PrivacySettings.stealthSettingChanged.testGetValue()?.size)
        assertTrue(stateHolder.state.secureMode)
    }

    @Test
    fun `GIVEN the page is paused WHEN a preference changes THEN it is not recorded`() {
        val stateHolder = createStateHolder()
        stateHolder.resume()
        stateHolder.pause()

        turnOnStealthPreference()

        assertNull(PrivacySettings.stealthSettingChanged.testGetValue())
    }

    @Test
    fun `GIVEN biometrics can't be used WHEN the page is resumed THEN unlocking with biometrics is turned off`() {
        settings.setUseBiometrics(true)
        val stateHolder = createStateHolder(canUseBiometricFeature = false)

        stateHolder.resume()

        assertFalse(settings.shouldUseBiometrics())
        assertFalse(stateHolder.state.useBiometrics)
        assertFalse(stateHolder.state.biometricEnabled)
    }

    @Test
    fun `GIVEN biometrics are used WHEN the page is resumed THEN stealth mode is turned on and can't be changed`() {
        settings.setUseBiometrics(true)
        settings.setUseSecureMode(false)
        val stateHolder = createStateHolder()

        stateHolder.resume()

        assertTrue(settings.shouldUseSecureMode())
        assertTrue(stateHolder.state.secureMode)
        assertFalse(stateHolder.state.secureModeEnabled)
    }

    @Test
    fun `GIVEN there are exceptions WHEN the page is resumed THEN the exceptions row is enabled`() {
        hasExceptions = true
        val stateHolder = createStateHolder()

        stateHolder.resume()

        assertTrue(stateHolder.state.exceptionsEnabled)
    }

    @Test
    fun `WHEN unlocking with biometrics or stealth mode change THEN they are saved and the activity is recreated`() {
        val stateHolder = createStateHolder()

        stateHolder.onSettingChange(PrivacySecuritySetting.SECURE_MODE, true)
        stateHolder.onSettingChange(PrivacySecuritySetting.BIOMETRIC, true)

        assertTrue(settings.shouldUseSecureMode())
        assertTrue(settings.shouldUseBiometrics())
        assertTrue(stateHolder.state.secureMode)
        assertTrue(stateHolder.state.useBiometrics)
        assertEquals(2, recreateCount)
    }

    @Test
    fun `WHEN the daily usage ping changes THEN it is saved and the usage reporting follows it`() {
        val stateHolder = createStateHolder()

        stateHolder.onSettingChange(PrivacySecuritySetting.DAILY_USAGE_PING, true)
        stateHolder.onSettingChange(PrivacySecuritySetting.DAILY_USAGE_PING, false)

        assertFalse(settings.isDailyUsagePingEnabled)
        assertFalse(stateHolder.state.dailyUsagePing)
        assertEquals(listOf(true, false), usageReportingChanges)
    }

    @Test
    fun `WHEN the tooltip is dismissed THEN it is not shown again`() {
        val stateHolder = createStateHolder()

        stateHolder.onToolTipDismiss()

        assertFalse(settings.shouldShowPrivacySecuritySettingsToolTip)
        assertFalse(stateHolder.state.showToolTip)
    }
}
