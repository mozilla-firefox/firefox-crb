/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

package org.mozilla.focus.exceptions

import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import mozilla.components.concept.engine.content.blocking.TrackingProtectionException
import org.mozilla.focus.GleanMetrics.TrackingProtectionExceptions
import org.mozilla.focus.R
import org.mozilla.focus.ext.requireComponents
import org.mozilla.focus.settings.BaseComposeFragment
import org.mozilla.focus.state.AppAction

/** Settings fragment listing the websites for which tracking protection is disabled. */
class ExceptionsListFragment : BaseComposeFragment() {
    override val titleRes: Int = R.string.preference_exceptions

    private var exceptions by mutableStateOf<List<TrackingProtectionException>>(emptyList())
    private var isRemovingAll by mutableStateOf(false)

    override fun onResume() {
        super.onResume()
        loadExceptions()
    }

    @Composable
    override fun Content() {
        val exceptions = exceptions
        val state = remember(exceptions) { ExceptionsUiState(exceptions = exceptions.toSortedItems()) }
        ExceptionsListScreen(
            state = state,
            onRemoveClick = ::removeException,
            onRemoveAllClick = ::removeAllExceptions,
            removeAllEnabled = !isRemovingAll,
        )
    }

    // Goes back once there are no exceptions left, as the privacy settings disable the row opening this screen then.
    private fun loadExceptions() {
        requireComponents.trackingProtectionUseCases.fetchExceptions { loaded ->
            if (!isAdded) return@fetchExceptions
            exceptions = loaded
            if (loaded.isEmpty()) navigateUp()
        }
    }

    private fun removeException(item: ExceptionItem) {
        val exception = exceptions.firstOrNull { it.url == item.url } ?: return
        // Dropped right away, for a second tap before the list is reloaded not to remove and record it again.
        exceptions = exceptions - exception
        requireComponents.trackingProtectionUseCases.removeException(exception)
        TrackingProtectionExceptions.selectedItemsRemoved.record(
            TrackingProtectionExceptions.SelectedItemsRemovedExtra(1)
        )
        loadExceptions()
    }

    private fun removeAllExceptions() {
        isRemovingAll = true
        val exceptionsCount = exceptions.size
        requireComponents.trackingProtectionUseCases.removeAllExceptions {
            TrackingProtectionExceptions.allowListCleared.record(
                TrackingProtectionExceptions.AllowListClearedExtra(exceptionsCount)
            )
            if (isAdded) navigateUp()
        }
    }

    private fun navigateUp() {
        requireComponents.appStore.dispatch(AppAction.NavigateUp(requireComponents.store.state.selectedTabId))
    }
}
