/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

package org.mozilla.focus.settings

import androidx.compose.runtime.Composable
import androidx.compose.ui.platform.LocalContext
import org.mozilla.focus.R
import org.mozilla.focus.ext.components
import org.mozilla.focus.state.AppAction
import org.mozilla.focus.state.Screen
import org.mozilla.focus.utils.SupportUtils

/** Settings fragment for Mozilla-related links and information. */
class MozillaSettingsFragment : BaseComposeFragment() {
    override val titleRes: Int = R.string.preference_category_mozilla

    @Composable override fun Content() = MozillaSettingsPage()
}

/** Settings page with Mozilla-related links and information. */
@Composable
fun MozillaSettingsPage() {
    val components = LocalContext.current.components
    val openSettingsPage = { page: Screen.Settings.Page -> components.appStore.dispatch(AppAction.OpenSettings(page)) }

    MozillaSettingsScreen(
        onAboutClick = { openSettingsPage(Screen.Settings.Page.About) },
        onHelpClick = { components.openInPrivateTab(SupportUtils.HELP_URL) },
        onPrivacyNoticeClick = { components.openInPrivateTab(SupportUtils.PRIVACY_NOTICE_URL) },
        onTermsOfUseClick = { components.openInPrivateTab(SupportUtils.TERMS_OF_USE_URL) },
        onLicensingInfoClick = { components.openInPrivateTab("about:license") },
        onLibrariesWeUseClick = { openSettingsPage(Screen.Settings.Page.Licenses) },
        onCrashReportsClick = { openSettingsPage(Screen.Settings.Page.CrashList) },
    )
}
