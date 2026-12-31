/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

package org.mozilla.focus.settings

import androidx.compose.runtime.Composable
import androidx.compose.ui.res.stringResource
import mozilla.components.lib.crash.R as crashR
import org.mozilla.focus.R
import org.mozilla.focus.autocomplete.AutocompleteAddPage
import org.mozilla.focus.autocomplete.AutocompleteListPage
import org.mozilla.focus.autocomplete.AutocompleteSettingsPage
import org.mozilla.focus.exceptions.ExceptionsListPage
import org.mozilla.focus.fragment.CrashListPage
import org.mozilla.focus.fragment.about.AboutPage
import org.mozilla.focus.locale.screen.LanguagePage
import org.mozilla.focus.settings.advanced.AdvancedSettingsPage
import org.mozilla.focus.settings.advanced.SecretSettingsPage
import org.mozilla.focus.settings.permissions.SitePermissionsPage
import org.mozilla.focus.settings.permissions.permissionoptions.SitePermissionOptionsPage
import org.mozilla.focus.settings.privacy.PrivacySecuritySettingsPage
import org.mozilla.focus.state.Screen
import org.mozilla.focus.state.Screen.Settings.Page

/** Whether this screen is one of the settings screens shown by [SettingsHostFragment]. */
internal fun Screen.isSettingsScreen(): Boolean =
    this is Screen.Settings || this is Screen.SitePermissionOptionsScreen || this is Screen.CrashListScreen

/** Returns the title of a settings [screen]. */
@Composable
internal fun settingsScreenTitle(screen: Screen): String =
    when (screen) {
        is Screen.Settings -> settingsPageTitle(screen.page)
        is Screen.SitePermissionOptionsScreen -> stringResource(screen.sitePermission.labelRes)
        is Screen.CrashListScreen -> settingsPageTitle(Page.CrashList)
        else -> ""
    }

/** Shows the page of a settings [screen]. */
@Composable
internal fun SettingsScreenContent(screen: Screen) {
    when (screen) {
        is Screen.Settings -> SettingsPageContent(screen.page)
        is Screen.SitePermissionOptionsScreen -> SitePermissionOptionsPage(screen.sitePermission)
        is Screen.CrashListScreen -> CrashListPage()
        else -> Unit
    }
}

@Composable
private fun settingsPageTitle(page: Page): String =
    when (page) {
        Page.Start -> stringResource(R.string.menu_settings)
        Page.General -> stringResource(R.string.preference_category_general)
        Page.Privacy -> stringResource(R.string.preference_privacy_and_security_header)
        Page.Search -> stringResource(R.string.preference_category_search)
        Page.Advanced -> stringResource(R.string.preference_category_advanced)
        Page.Mozilla -> stringResource(R.string.preference_category_mozilla)
        Page.About -> stringResource(R.string.menu_about)
        Page.Licenses -> stringResource(R.string.open_source_licenses_title, stringResource(R.string.app_name))
        Page.Locale -> stringResource(R.string.preference_language)
        Page.PrivacyExceptions -> stringResource(R.string.preference_exceptions)
        Page.SitePermissions -> stringResource(R.string.preference_site_permissions)
        Page.SecretSettings -> stringResource(R.string.preference_secret_settings)
        Page.SearchList -> stringResource(R.string.preference_choose_search_engine)
        Page.SearchRemove -> stringResource(R.string.preference_search_remove_title)
        Page.SearchAdd -> stringResource(R.string.action_option_add_search_engine)
        Page.SearchAutocomplete -> stringResource(R.string.preference_subitem_autocomplete)
        Page.SearchAutocompleteList -> stringResource(R.string.preference_autocomplete_subitem_manage_sites)
        Page.SearchAutocompleteAdd -> stringResource(R.string.preference_autocomplete_title_add)
        Page.CrashList -> stringResource(crashR.string.mozac_lib_crash_activity_title)
        Page.Accessibility -> stringResource(R.string.preference_category_accessibility)
    }

@Composable
private fun SettingsPageContent(page: Page) =
    when (page) {
        Page.Start -> SettingsPage()
        Page.General -> GeneralSettingsPage()
        Page.Privacy -> PrivacySecuritySettingsPage()
        Page.Search -> SearchSettingsPage()
        Page.Advanced -> AdvancedSettingsPage()
        Page.Mozilla -> MozillaSettingsPage()
        Page.About -> AboutPage()
        Page.Licenses -> AboutLibrariesPage()
        Page.Locale -> LanguagePage()
        Page.PrivacyExceptions -> ExceptionsListPage()
        Page.SitePermissions -> SitePermissionsPage()
        Page.SecretSettings -> SecretSettingsPage()
        Page.SearchList -> InstalledSearchEnginesPage()
        Page.SearchRemove -> RemoveSearchEnginesPage()
        Page.SearchAdd -> ManualAddSearchEnginePage()
        Page.SearchAutocomplete -> AutocompleteSettingsPage()
        Page.SearchAutocompleteList -> AutocompleteListPage()
        Page.SearchAutocompleteAdd -> AutocompleteAddPage()
        Page.CrashList -> CrashListPage()
        Page.Accessibility -> AccessibilityPage()
    }
