/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

package org.mozilla.focus.settings.permissions.permissionoptions

import android.content.Intent
import android.net.Uri
import android.provider.Settings
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.remember
import androidx.compose.ui.platform.LocalContext
import androidx.lifecycle.compose.LocalLifecycleOwner
import mozilla.components.lib.state.ext.observeAsComposableState
import org.mozilla.focus.ext.components
import org.mozilla.focus.settings.permissions.SitePermissionOption
import org.mozilla.focus.state.AppAction

/**
 * Settings page that displays a list of options for a specific site permission (e.g., Camera, Location). It allows the
 * user to select an option, such as "Ask every time", "Allowed", or "Blocked".
 *
 * It uses a `SitePermissionOptionsScreenStore` to manage its state and an interactor to handle user actions.
 *
 * For permissions that require a corresponding Android system permission (like Camera or Location), this page also
 * checks for the system-level permission and guides the user to the app's settings if it's denied.
 *
 * @param sitePermission The [SitePermission] whose options are shown.
 */
@Composable
fun SitePermissionOptionsPage(sitePermission: SitePermission) {
    val context = LocalContext.current
    val lifecycleOwner = LocalLifecycleOwner.current
    val sitePermissionOptionsStorage = remember { SitePermissionOptionsStorage(context = context) }
    val sitePermissionOptionsScreenStore =
        remember(sitePermission) {
            SitePermissionOptionsScreenStore(
                SitePermissionOptionsScreenState(),
                listOf(
                    SitePermissionOptionsStorageMiddleware(
                        sitePermission = sitePermission,
                        storage = sitePermissionOptionsStorage,
                    )
                ),
            )
        }
    val interactor =
        remember(sitePermissionOptionsScreenStore) {
            DefaultSitePermissionOptionsScreenInteractor(
                sitePermissionOptionsScreenStore = sitePermissionOptionsScreenStore
            )
        }
    val hardwarePermissionCheckFeature =
        remember(sitePermissionOptionsScreenStore) {
            HardwarePermissionCheckFeature(
                storage = sitePermissionOptionsStorage,
                store = sitePermissionOptionsScreenStore,
                sitePermission = sitePermission,
            )
        }
    DisposableEffect(lifecycleOwner, hardwarePermissionCheckFeature) {
        lifecycleOwner.lifecycle.addObserver(hardwarePermissionCheckFeature)
        onDispose { lifecycleOwner.lifecycle.removeObserver(hardwarePermissionCheckFeature) }
    }

    val sitePermissionOptionsList =
        sitePermissionOptionsScreenStore.observeAsComposableState { state -> state.sitePermissionOptionList }.value
    val sitePermissionOptionSelected =
        sitePermissionOptionsScreenStore.observeAsComposableState { state -> state.selectedSitePermissionOption }.value
    val isAndroidPermissionGranted =
        sitePermissionOptionsScreenStore.observeAsComposableState { state -> state.isAndroidPermissionGranted }.value
    if (sitePermissionOptionSelected != null) {
        CreateOptionsPermissionList(
            sitePermissionOptionSelected = sitePermissionOptionSelected,
            sitePermissionOptionsList = sitePermissionOptionsList,
            isAndroidPermissionGranted = isAndroidPermissionGranted,
            permissionLabel = sitePermissionOptionsScreenStore.state.sitePermissionLabel,
            onOptionSelected = { sitePermissionOption ->
                interactor.handleSitePermissionOptionSelected(sitePermissionOption)
                context.components.appStore.dispatch(AppAction.SitePermissionOptionChange(true))
            },
            goToPhoneSettings = {
                val intent = Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS)
                intent.data = Uri.fromParts("package", context.packageName, null)
                context.startActivity(intent)
            },
        )
    }
}

@Composable
private fun CreateOptionsPermissionList(
    sitePermissionOptionSelected: SitePermissionOption,
    sitePermissionOptionsList: List<SitePermissionOption>,
    isAndroidPermissionGranted: Boolean,
    permissionLabel: String,
    onOptionSelected: (SitePermissionOption) -> Unit,
    goToPhoneSettings: () -> Unit,
) {
    val state = remember {
        mutableIntStateOf(sitePermissionOptionSelected.prefKeyId)
    }
    val optionsListItems = ArrayList<SitePermissionOptionListItem>()
    sitePermissionOptionsList.forEach { sitePermissionOption ->
        val sitePermissionOptionListItem =
            SitePermissionOptionListItem(
                sitePermissionOption = sitePermissionOption,
                onClick = {
                    state.intValue = sitePermissionOption.prefKeyId
                    onOptionSelected(sitePermissionOption)
                },
            )
        optionsListItems.add(sitePermissionOptionListItem)
    }
    OptionsPermissionList(
        optionsListItems = optionsListItems,
        state = state,
        goToPhoneSettings = goToPhoneSettings,
        permissionLabel = permissionLabel,
        componentPermissionBlockedByAndroidVisibility = !isAndroidPermissionGranted,
    )
}
