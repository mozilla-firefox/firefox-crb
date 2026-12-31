/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

package org.mozilla.focus.settings.permissions

import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.platform.LocalContext
import org.mozilla.focus.R
import org.mozilla.focus.ext.components
import org.mozilla.focus.settings.BaseComposeFragment
import org.mozilla.focus.settings.RefreshOnResume
import org.mozilla.focus.settings.permissions.permissionoptions.SitePermissionOptionsStorage
import org.mozilla.focus.state.AppAction

/** Settings fragment for managing site permissions. */
class SitePermissionsFragment : BaseComposeFragment() {
    override val titleRes: Int = R.string.preference_site_permissions

    @Composable override fun Content() = SitePermissionsPage()
}

/** Settings page listing the site permissions, each opening its options. */
@Composable
fun SitePermissionsPage() {
    val context = LocalContext.current
    val stateHolder = remember { SitePermissionsStateHolder(SitePermissionOptionsStorage(context)) }
    RefreshOnResume(stateHolder::refresh)

    SitePermissionsScreen(
        state = stateHolder.state,
        onSitePermissionClick = { sitePermission ->
            context.components.appStore.dispatch(AppAction.OpenSitePermissionOptionsScreen(sitePermission))
        },
    )
}

/**
 * Holds the state of the site permissions page.
 *
 * @param storage The storage of the selected site permission options.
 */
class SitePermissionsStateHolder(private val storage: SitePermissionOptionsStorage) {
    /** The current state of the page. */
    var state by mutableStateOf(storage.toSitePermissionsUiState())
        private set

    /** Reads the state again from the stored options, which change on the options page of a permission. */
    fun refresh() {
        state = storage.toSitePermissionsUiState()
    }
}
