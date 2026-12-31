/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

package org.mozilla.focus.exceptions

import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.platform.LocalContext
import mozilla.components.browser.state.store.BrowserStore
import org.mozilla.focus.R
import org.mozilla.focus.ext.components
import org.mozilla.focus.settings.BaseComposeFragment
import org.mozilla.focus.settings.RefreshOnResume
import org.mozilla.focus.state.AppAction
import org.mozilla.focus.state.AppStore
import org.mozilla.focus.state.Screen

/** Settings fragment listing the websites for which tracking protection is disabled. */
class ExceptionsListFragment : BaseComposeFragment() {
    override val titleRes: Int = R.string.preference_exceptions

    @Composable override fun Content() = ExceptionsListPage()
}

/** Settings page listing the websites for which tracking protection is disabled. */
@Composable
fun ExceptionsListPage() {
    val components = LocalContext.current.components
    val controller = remember {
        val trackingProtectionUseCases = components.trackingProtectionUseCases
        ExceptionsListController(
            fetchExceptions = { onResult -> trackingProtectionUseCases.fetchExceptions(onResult) },
            removeException = { exception -> trackingProtectionUseCases.removeException(exception) },
            removeAllExceptions = { onRemoved -> trackingProtectionUseCases.removeAllExceptions(onRemoved) },
            navigateUp = { navigateUpFromExceptions(components.appStore, components.store) },
        )
    }
    RefreshOnResume(controller::load)

    val exceptions = controller.exceptions
    val state = remember(exceptions) { ExceptionsUiState(exceptions = exceptions.toSortedItems()) }
    ExceptionsListScreen(
        state = state,
        onRemoveClick = controller::remove,
        onRemoveAllClick = controller::removeAll,
        removeAllEnabled = controller.canRemoveAll,
    )
}

/**
 * Leaves the exceptions page, unless the user already left it: the exceptions are fetched and removed asynchronously,
 * so this can be called once another screen is shown.
 */
internal fun navigateUpFromExceptions(appStore: AppStore, browserStore: BrowserStore) {
    if (appStore.state.screen == Screen.Settings(Screen.Settings.Page.PrivacyExceptions)) {
        appStore.dispatch(AppAction.NavigateUp(browserStore.state.selectedTabId))
    }
}
