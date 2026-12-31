/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

package org.mozilla.focus.settings.privacy

import android.content.Context
import android.content.SharedPreferences
import androidx.activity.compose.LocalActivity
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.platform.LocalContext
import androidx.lifecycle.compose.LifecycleResumeEffect
import androidx.preference.PreferenceManager
import mozilla.components.concept.engine.Engine
import mozilla.components.concept.engine.Settings as EngineSettings
import mozilla.components.lib.auth.canUseBiometricFeature
import mozilla.telemetry.glean.private.NoExtras
import org.mozilla.focus.GleanMetrics.PrivacySettings
import org.mozilla.focus.GleanMetrics.TrackingProtectionExceptions
import org.mozilla.focus.R
import org.mozilla.focus.components.EngineProvider
import org.mozilla.focus.engine.EngineSharedPreferencesListener
import org.mozilla.focus.engine.EngineSharedPreferencesListener.ChangeSource
import org.mozilla.focus.engine.EngineSharedPreferencesListener.TrackerChanged
import org.mozilla.focus.ext.components
import org.mozilla.focus.nimbus.FocusNimbus
import org.mozilla.focus.settings.BaseComposeFragment
import org.mozilla.focus.settings.openInPrivateTab
import org.mozilla.focus.state.AppAction
import org.mozilla.focus.state.Screen
import org.mozilla.focus.utils.Settings
import org.mozilla.focus.utils.SupportUtils

/** Settings fragment for privacy and security options. */
class PrivacySecuritySettingsFragment : BaseComposeFragment() {
    override val titleRes: Int = R.string.preference_privacy_and_security_header

    @Composable override fun Content() = PrivacySecuritySettingsPage()
}

/** Settings page for privacy and security options. */
@Composable
fun PrivacySecuritySettingsPage() {
    val context = LocalContext.current
    val activity = LocalActivity.current
    val components = context.components
    val stateHolder = remember {
        PrivacySecuritySettingsStateHolder(
            context = context,
            settings = components.settings,
            engineSettings = components.engine.settings,
            engineSharedPreferencesListener = EngineSharedPreferencesListener(context),
            fetchHasExceptions = { onResult ->
                components.trackingProtectionUseCases.fetchExceptions.invoke { onResult(it.isNotEmpty()) }
            },
            setUsageReporting = { enabled ->
                if (enabled) {
                    components.usageReportingMetricsService.start()
                } else {
                    components.usageReportingMetricsService.stop()
                }
            },
            recreateActivity = { activity?.recreate() },
        )
    }
    LifecycleResumeEffect(stateHolder) {
        stateHolder.resume()
        onPauseOrDispose { stateHolder.pause() }
    }

    PrivacySecuritySettingsScreen(
        state = stateHolder.state,
        onToolTipDismiss = stateHolder::onToolTipDismiss,
        onSettingChange = stateHolder::onSettingChange,
        onLearnMoreClick = { setting -> learnMoreUrl(context, setting)?.let { components.openInPrivateTab(it) } },
        onCookieOptionSelected = stateHolder::onCookieOptionSelected,
        onSitePermissionsClick = {
            components.appStore.dispatch(AppAction.OpenSettings(page = Screen.Settings.Page.SitePermissions))
        },
        onExceptionsClick = {
            TrackingProtectionExceptions.allowListOpened.record(NoExtras())
            components.appStore.dispatch(AppAction.OpenSettings(page = Screen.Settings.Page.PrivacyExceptions))
        },
    )
}

/**
 * Holds the state of the privacy and security settings page and saves its changes.
 *
 * @param context The [Context] used to read the preferences and resources.
 * @param settings The [Settings] read and saved by the page.
 * @param engineSettings The engine settings that follow the HTTPS-Only mode.
 * @param engineSharedPreferencesListener Applies the tracking protection, Safe Browsing, JavaScript and web fonts
 *   changes to the engine.
 * @param fetchHasExceptions Gives whether there are tracking protection exceptions to the callback.
 * @param setUsageReporting Starts or stops the usage reporting.
 * @param recreateActivity Recreates the activity, for it to apply the secure window flags.
 * @param canUseBiometricFeature Returns whether the device can unlock with biometrics.
 */
class PrivacySecuritySettingsStateHolder(
    private val context: Context,
    private val settings: Settings,
    private val engineSettings: EngineSettings,
    private val engineSharedPreferencesListener: EngineSharedPreferencesListener,
    private val fetchHasExceptions: (onResult: (Boolean) -> Unit) -> Unit,
    private val setUsageReporting: (enabled: Boolean) -> Unit,
    private val recreateActivity: () -> Unit,
    private val canUseBiometricFeature: () -> Boolean = { context.canUseBiometricFeature() },
) {
    private val preferences = PreferenceManager.getDefaultSharedPreferences(context)

    // SharedPreferences keeps its listeners weakly, so this one is kept here.
    private val preferenceListener = SharedPreferences.OnSharedPreferenceChangeListener { sharedPreferences, key ->
        onPreferenceChanged(sharedPreferences, key)
    }

    /** The current state of the page. */
    var state by mutableStateOf(readState(exceptionsEnabled = false))
        private set

    /** Reads the state again and follows the preferences, while the page is resumed. */
    fun resume() {
        if (!canUseBiometricFeature()) {
            settings.setUseBiometrics(false)
        }
        updateStealthAvailability()
        state = readState(exceptionsEnabled = false)

        preferences.registerOnSharedPreferenceChangeListener(preferenceListener)

        fetchHasExceptions { hasExceptions -> state = state.copy(exceptionsEnabled = hasExceptions) }
    }

    /** Stops following the preferences, when the page is paused. */
    fun pause() {
        preferences.unregisterOnSharedPreferenceChangeListener(preferenceListener)
    }

    /** Saves and applies the change of a switch. */
    fun onSettingChange(setting: PrivacySecuritySetting, value: Boolean) =
        when (setting) {
            PrivacySecuritySetting.BLOCK_ADS ->
                onTrackerChange(settings::setBlockAdTrackers, TrackerChanged.ADVERTISING, value)
            PrivacySecuritySetting.BLOCK_ANALYTICS ->
                onTrackerChange(settings::setBlockAnalyticTrackers, TrackerChanged.ANALYTICS, value)
            PrivacySecuritySetting.BLOCK_SOCIAL ->
                onTrackerChange(settings::setBlockSocialTrackers, TrackerChanged.SOCIAL, value)
            PrivacySecuritySetting.BLOCK_OTHER ->
                onTrackerChange(settings::setBlockOtherTrackers, TrackerChanged.CONTENT, value)
            PrivacySecuritySetting.BLOCK_WEB_FONTS -> onBlockWebFontsChange(value)
            PrivacySecuritySetting.BLOCK_JAVASCRIPT -> onBlockJavaScriptChange(value)
            PrivacySecuritySetting.BIOMETRIC -> onBiometricChange(value)
            PrivacySecuritySetting.SECURE_MODE -> onSecureModeChange(value)
            PrivacySecuritySetting.SAFE_BROWSING -> onSafeBrowsingChange(value)
            PrivacySecuritySetting.HTTPS_ONLY -> onHttpsOnlyChange(value)
            PrivacySecuritySetting.DAILY_USAGE_PING -> onDailyUsagePingChange(value)
        }

    /** Saves and applies the selected cookie blocking option. */
    fun onCookieOptionSelected(index: Int) {
        val value = context.resources.getStringArray(R.array.cookies_options_entry_values)[index]
        engineSharedPreferencesListener.updateTrackingProtectionPolicy(newCookieValue = value)
        settings.shouldBlockCookiesValue = value
        state = state.copy(cookieOptionIndex = index)
    }

    /** Hides the tooltip for good. */
    fun onToolTipDismiss() {
        settings.shouldShowPrivacySecuritySettingsToolTip = false
        state = state.copy(showToolTip = false)
    }

    private fun onPreferenceChanged(sharedPreferences: SharedPreferences, key: String?) {
        key?.let {
            recordTelemetry(it, sharedPreferences.all[key])
        }
        updateStealthAvailability()
        state = readState(exceptionsEnabled = state.exceptionsEnabled)
    }

    private fun recordTelemetry(key: String, newValue: Any?) {
        when (key) {
            context.getString(R.string.pref_key_telemetry) ->
                PrivacySettings.telemetrySettingChanged.record(
                    PrivacySettings.TelemetrySettingChangedExtra(newValue as? Boolean)
                )
            context.getString(R.string.pref_key_safe_browsing) ->
                PrivacySettings.safeBrowsingSettingChanged.record(
                    PrivacySettings.SafeBrowsingSettingChangedExtra(newValue as? Boolean)
                )
            context.getString(R.string.pref_key_biometric) ->
                PrivacySettings.unlockSettingChanged.record(
                    PrivacySettings.UnlockSettingChangedExtra(newValue as? Boolean)
                )
            context.getString(R.string.pref_key_secure) ->
                PrivacySettings.stealthSettingChanged.record(
                    PrivacySettings.StealthSettingChangedExtra(newValue as? Boolean)
                )
            context.getString(R.string.pref_key_performance_enable_cookies) ->
                PrivacySettings.blockCookiesChanged.record(
                    PrivacySettings.BlockCookiesChangedExtra(newValue as? String)
                )
            else -> {
                // Telemetry for the change is recorded elsewhere.
            }
        }
    }

    private fun readState(exceptionsEnabled: Boolean): PrivacySecuritySettingsUiState {
        val useBiometrics = settings.shouldUseBiometrics()
        return PrivacySecuritySettingsUiState(
            showToolTip =
                FocusNimbus.features.onboarding.value().isCfrEnabled &&
                    settings.shouldShowPrivacySecuritySettingsToolTip,
            blockAdTrackers = settings.shouldBlockAdTrackers(),
            blockAnalyticTrackers = settings.shouldBlockAnalyticTrackers(),
            blockSocialTrackers = settings.shouldBlockSocialTrackers(),
            blockOtherTrackers = settings.shouldBlockOtherTrackers(),
            blockWebFonts = settings.shouldBlockWebFonts(),
            blockJavaScript = settings.shouldBlockJavaScript(),
            cookieOptionIndex =
                context.resources
                    .getStringArray(R.array.cookies_options_entry_values)
                    .indexOf(settings.shouldBlockCookiesValue)
                    .takeIf { it >= 0 } ?: EngineProvider.DEFAULT_COOKIE_OPTION_INDEX,
            exceptionsEnabled = exceptionsEnabled,
            biometricEnabled = canUseBiometricFeature(),
            useBiometrics = useBiometrics,
            secureModeEnabled = !useBiometrics,
            secureMode = settings.shouldUseSecureMode(),
            safeBrowsing = settings.shouldUseSafeBrowsing(),
            httpsOnly = settings.getHttpsOnlyMode() == Engine.HttpsOnlyMode.ENABLED,
            dailyUsagePing = settings.isDailyUsagePingEnabled,
        )
    }

    private fun updateStealthAvailability() {
        if (settings.shouldUseBiometrics()) {
            settings.setUseSecureMode(true)
        }
    }

    private fun onTrackerChange(save: (Boolean) -> Unit, tracker: TrackerChanged, value: Boolean) {
        save(value)
        state = readState(exceptionsEnabled = state.exceptionsEnabled)
        engineSharedPreferencesListener.updateTrackingProtectionPolicy(
            ChangeSource.SETTINGS.source,
            tracker.tracker,
            value,
        )
    }

    private fun onBlockWebFontsChange(value: Boolean) {
        engineSharedPreferencesListener.updateWebFontsBlocking(value)
        settings.setBlockWebFonts(value)
        state = state.copy(blockWebFonts = value)
    }

    private fun onBlockJavaScriptChange(value: Boolean) {
        engineSharedPreferencesListener.updateJavaScriptSetting(value)
        settings.setBlockJavaScript(value)
        state = state.copy(blockJavaScript = value)
    }

    private fun onBiometricChange(value: Boolean) {
        settings.setUseBiometrics(value)
        state = state.copy(useBiometrics = value)
        // We need to recreate the activity to apply the SECURE flags.
        recreateActivity()
    }

    private fun onSecureModeChange(value: Boolean) {
        settings.setUseSecureMode(value)
        state = state.copy(secureMode = value)
        // We need to recreate the activity to apply the SECURE flags.
        recreateActivity()
    }

    private fun onSafeBrowsingChange(value: Boolean) {
        engineSharedPreferencesListener.updateSafeBrowsingPolicy(value)
        settings.setUseSafeBrowsing(value)
        state = state.copy(safeBrowsing = value)
    }

    private fun onHttpsOnlyChange(value: Boolean) {
        engineSettings.httpsOnlyMode = if (value) Engine.HttpsOnlyMode.ENABLED else Engine.HttpsOnlyMode.DISABLED
        settings.setHttpsOnlyModeEnabled(value)
        state = state.copy(httpsOnly = value)
    }

    private fun onDailyUsagePingChange(value: Boolean) {
        settings.isDailyUsagePingEnabled = value
        state = state.copy(dailyUsagePing = value)
        setUsageReporting(value)
    }
}

private fun learnMoreUrl(context: Context, setting: PrivacySecuritySetting): String? =
    when (setting) {
        PrivacySecuritySetting.SAFE_BROWSING -> SupportUtils.getSafeBrowsingURL()
        PrivacySecuritySetting.HTTPS_ONLY -> SupportUtils.getGenericSumoURLForTopic(SupportUtils.SumoTopic.HTTPS_ONLY)
        PrivacySecuritySetting.DAILY_USAGE_PING ->
            SupportUtils.getSumoURLForTopic(
                SupportUtils.getAppVersion(context),
                SupportUtils.SumoTopic.USAGE_PING_SETTINGS,
            )
        else -> null
    }
