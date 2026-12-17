/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

package org.mozilla.fenix.settings.settingssearch

import android.os.Bundle
import androidx.annotation.VisibleForTesting
import androidx.navigation.NavController
import androidx.navigation.navOptions
import org.mozilla.fenix.R

/**
 * Data class for a settings search item navigation information based on the xml file it comes from.
 *
 * @property xmlResourceId The resource ID of the xml file that the item comes from, or `null` for Compose-based screens
 *   that have no backing XML file and are indexed via a [SettingsSearchProvider].
 * @property topBreadcrumbResourceId The top breadcrumb of the item as a resource id.
 * @property secondaryBreadcrumbResourceId The secondary breadcrumb of the item as a resource id.
 * @property categoryHeaderResourceId The category header of the item as a resource id.
 * @property destinationIds The navigation path to the destination where the item is displayed: the IDs of the nested
 *   navigation graphs to enter, outermost first, followed by the destination ID.
 */
sealed class PreferenceFileInformation(
    val xmlResourceId: Int? = null,
    val topBreadcrumbResourceId: Int,
    val secondaryBreadcrumbResourceId: Int = 0,
    val categoryHeaderResourceId: Int,
    val destinationIds: List<Int>,
) {
    init {
        require(destinationIds.isNotEmpty()) { "destinationIds must not be empty" }
    }

    /** Represents the main "General" settings screen. */
    object GeneralPreferences :
        PreferenceFileInformation(
            xmlResourceId = R.xml.preferences,
            topBreadcrumbResourceId = R.string.settings_title,
            categoryHeaderResourceId = R.string.settings_title,
            destinationIds = listOf(R.id.settingsFragment),
        )

    /**
     * Represents the "Accessibility" settings screen. This screen is Compose-based and has no backing XML preference
     * file.
     */
    object AccessibilityPreferences :
        PreferenceFileInformation(
            topBreadcrumbResourceId = R.string.preferences_accessibility,
            categoryHeaderResourceId = R.string.preferences_category_general,
            destinationIds = listOf(R.id.accessibilityFragment),
        )

    /** Represents the "Autofill" settings screen. */
    object AutofillPreferences :
        PreferenceFileInformation(
            xmlResourceId = R.xml.autofill_preferences,
            topBreadcrumbResourceId = R.string.preferences_autofill,
            categoryHeaderResourceId = R.string.preferences_category_general,
            destinationIds = listOf(R.id.autofill_graph),
        )

    /** Represents the "Customization" settings screen. */
    object CustomizationPreferences :
        PreferenceFileInformation(
            xmlResourceId = R.xml.customization_preferences,
            topBreadcrumbResourceId = R.string.preferences_customize,
            categoryHeaderResourceId = R.string.preferences_category_general,
            destinationIds = listOf(R.id.customizationFragment),
        )

    /** Represents the "Default Search Engine" settings screen. */
    object DefaultSearchEnginePreferences :
        PreferenceFileInformation(
            xmlResourceId = R.xml.default_search_engine_preferences,
            topBreadcrumbResourceId = R.string.preferences_default_search_engine,
            categoryHeaderResourceId = R.string.preferences_category_general,
            destinationIds = listOf(R.id.search_engine_graph, R.id.defaultEngineFragment),
        )

    /** Represents the "Downloads" settings screen. */
    object DownloadsSettingsPreferences :
        PreferenceFileInformation(
            xmlResourceId = R.xml.downloads_settings_preferences,
            topBreadcrumbResourceId = R.string.preferences_downloads_2,
            categoryHeaderResourceId = R.string.preferences_category_advanced,
            destinationIds = listOf(R.id.openDownloadsSettingsFragment),
        )

    /** Represents the "Home" settings screen. */
    object HomePreferences :
        PreferenceFileInformation(
            xmlResourceId = R.xml.home_preferences,
            topBreadcrumbResourceId = R.string.preferences_home_2,
            categoryHeaderResourceId = R.string.preferences_category_general,
            destinationIds = listOf(R.id.homeSettingsFragment),
        )

    /** Represents the "Open Links in Apps" settings screen. */
    object OpenLinksInAppsPreferences :
        PreferenceFileInformation(
            xmlResourceId = R.xml.open_links_in_apps_preferences,
            topBreadcrumbResourceId = R.string.preferences_open_links_in_apps,
            categoryHeaderResourceId = R.string.preferences_category_advanced,
            destinationIds = listOf(R.id.openLinksInAppsFragment),
        )

    /** Represents the "Private Browsing" settings screen. */
    object PrivateBrowsingPreferences :
        PreferenceFileInformation(
            xmlResourceId = R.xml.private_browsing_preferences,
            topBreadcrumbResourceId = R.string.preferences_private_browsing_options,
            categoryHeaderResourceId = R.string.preferences_category_privacy_security,
            destinationIds = listOf(R.id.privateBrowsingFragment),
        )

    /** Represents the "Save Logins" settings screen. */
    object SaveLoginsPreferences :
        PreferenceFileInformation(
            xmlResourceId = R.xml.save_logins_preferences,
            topBreadcrumbResourceId = R.string.preferences_passwords_save_logins_2,
            categoryHeaderResourceId = R.string.preferences_category_general,
            destinationIds = listOf(R.id.saveLoginSettingFragment),
        )

    /** Represents the "Search Settings" settings screen. */
    object SearchSettingsPreferences :
        PreferenceFileInformation(
            xmlResourceId = R.xml.search_settings_preferences,
            topBreadcrumbResourceId = R.string.preferences_search,
            categoryHeaderResourceId = R.string.preferences_category_general,
            destinationIds = listOf(R.id.search_engine_graph),
        )

    /** Represents the "Site Settings" settings screen. */
    object SiteSettingsPreferences :
        PreferenceFileInformation(
            xmlResourceId = R.xml.site_permissions_preferences,
            topBreadcrumbResourceId = R.string.preferences_site_settings,
            categoryHeaderResourceId = R.string.preferences_category_privacy_security,
            destinationIds = listOf(R.id.sitePermissionsFragment),
        )

    /** Represents the "Tabs" settings screen. */
    object TabsPreferences :
        PreferenceFileInformation(
            xmlResourceId = R.xml.tabs_preferences,
            topBreadcrumbResourceId = R.string.preferences_tabs,
            categoryHeaderResourceId = R.string.preferences_category_general,
            destinationIds = listOf(R.id.tabsSettingsFragment),
        )

    /** Represents the "Tracking Protection" settings screen. */
    object TrackingProtectionPreferences :
        PreferenceFileInformation(
            xmlResourceId = R.xml.tracking_protection_preferences,
            topBreadcrumbResourceId = R.string.preference_enhanced_tracking_protection,
            categoryHeaderResourceId = R.string.preferences_category_privacy_security,
            destinationIds = listOf(R.id.trackingProtectionFragment),
        )

    /** Represents the Secret Settings screen. */
    object SecretSettingsPreferences :
        PreferenceFileInformation(
            xmlResourceId = R.xml.secret_settings_preferences,
            topBreadcrumbResourceId = R.string.preferences_debug_settings,
            categoryHeaderResourceId = R.string.preferences_debug_settings,
            destinationIds = listOf(R.id.secretSettingsPreference),
        )

    /**
     * Represents the "Data Collection" settings screen. This screen is Compose-based and has no backing XML preference
     * file.
     */
    object DataChoicesPreferences :
        PreferenceFileInformation(
            topBreadcrumbResourceId = R.string.preferences_data_collection,
            categoryHeaderResourceId = R.string.preferences_category_privacy_security,
            destinationIds = listOf(R.id.dataChoicesFragment),
        )

    /**
     * Represents the "AI Controls" settings screen. This screen is Compose-based and has no backing XML preference
     * file.
     */
    object AIControlsPreferences :
        PreferenceFileInformation(
            topBreadcrumbResourceId = R.string.preferences_ai_controls,
            categoryHeaderResourceId = R.string.preferences_category_general,
            destinationIds = listOf(R.id.aiControlsFragment),
        )

    /**
     * Represents the "Page summaries" settings screen. This screen is compose-based and has no backing XML preference
     * file.
     */
    object PageSummariesPreferences :
        PreferenceFileInformation(
            topBreadcrumbResourceId = R.string.preferences_page_summaries,
            categoryHeaderResourceId = R.string.preferences_category_general,
            destinationIds = listOf(R.id.pageSummariesSettingsFragment),
        )

    /**
     * Represents the "Firefox Labs" settings screen. This screen is Compose-based and has no backing XML preference
     * file.
     */
    object FirefoxLabsPreferences :
        PreferenceFileInformation(
            topBreadcrumbResourceId = R.string.settings_title,
            categoryHeaderResourceId = R.string.preferences_category_advanced,
            destinationIds = listOf(R.id.firefoxLabsFragment),
        )
}

/**
 * Navigates to the destination of [preferenceFileInformation] by entering each of its nested navigation graphs in turn.
 * The start destinations visited on the way are popped, so going back leaves the outermost graph.
 *
 * @param preferenceFileInformation The [PreferenceFileInformation] whose destination to navigate to.
 * @param args Arguments to pass to the destination.
 */
fun NavController.navigateToPreferenceFile(preferenceFileInformation: PreferenceFileInformation, args: Bundle? = null) {
    navigateToDestination(preferenceFileInformation.destinationIds, args)
}

/**
 * Navigates to the last of [destinationIds], first entering each of the nested navigation graphs before it.
 *
 * @param destinationIds The IDs of the nested navigation graphs to enter, outermost first, followed by the destination
 *   ID.
 * @param args Arguments to pass to the destination.
 */
@VisibleForTesting
internal fun NavController.navigateToDestination(destinationIds: List<Int>, args: Bundle?) {
    destinationIds.dropLast(1).forEach { navigate(it) }
    val graphNavOptions = if (destinationIds.size > 1) navOptions { popUpTo(destinationIds.first()) {} } else null
    navigate(destinationIds.last(), args, graphNavOptions)
}
