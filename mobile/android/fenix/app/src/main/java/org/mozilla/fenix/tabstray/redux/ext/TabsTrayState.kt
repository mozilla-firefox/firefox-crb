/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

package org.mozilla.fenix.tabstray.redux.ext

import android.util.Log
import org.mozilla.fenix.tabstray.data.TabStorageUpdate
import org.mozilla.fenix.tabstray.data.TabsTrayItem
import org.mozilla.fenix.tabstray.data.toTabList
import org.mozilla.fenix.tabstray.navigation.TabManagerNavDestination
import org.mozilla.fenix.tabstray.redux.state.Page
import org.mozilla.fenix.tabstray.redux.state.TabsTrayState

internal fun TabsTrayState.withStorageUpdate(storageUpdate: TabStorageUpdate) =
    copy(
        mode = mode.withFreshSelection(storageUpdate),
        selectedTabId = storageUpdate.selectedTabId,
        normalTabsState =
            normalTabsState.copy(
                items = storageUpdate.normalItems,
                selectedItemIndex = storageUpdate.selectedNormalItemIndex,
                tabCount = storageUpdate.normalTabCount,
            ),
        inactiveTabs = inactiveTabs.copy(tabs = storageUpdate.inactiveTabs),
        privateBrowsing =
            privateBrowsing.copy(
                tabs = storageUpdate.privateTabs,
                selectedItemIndex = storageUpdate.selectedPrivateItemIndex,
            ),
        tabGroupState = tabGroupState.copy(groups = storageUpdate.tabGroups),
        config = config.copy(tabGroupsEnabled = storageUpdate.tabGroupsEnabled),
        hasTabDataLoaded = true,
    )

/**
 * Replaces the selected tabs and groups of a [TabsTrayState.Mode.Select] with their up-to-date copies from
 * [storageUpdate], matched by id. Selected items that no longer exist are dropped, and the mode falls back to
 * [TabsTrayState.Mode.Normal] if a non-empty selection became empty. An empty selection is kept. Other modes are
 * returned unchanged.
 */
private fun TabsTrayState.Mode.withFreshSelection(storageUpdate: TabStorageUpdate): TabsTrayState.Mode {
    if (this !is TabsTrayState.Mode.Select) return this

    val freshTabs =
        (storageUpdate.normalItems.toTabList() +
                storageUpdate.privateTabs.toTabList() +
                storageUpdate.inactiveTabs +
                storageUpdate.tabGroups.flatMap { it.tabs })
            .associateBy { it.id }
    val freshGroups = storageUpdate.tabGroups.associateBy { it.id }

    val newTabs = selectedTabs.mapNotNull { freshTabs[it.id] }.toSet()
    val newGroups = selectedTabGroups.mapNotNull { freshGroups[it.id] }.toSet()

    val hadSelection = selectedTabs.isNotEmpty() || selectedTabGroups.isNotEmpty()

    return if (hadSelection && newTabs.isEmpty() && newGroups.isEmpty()) {
        TabsTrayState.Mode.Normal
    } else {
        copy(selectedTabs = newTabs, selectedTabGroups = newGroups)
    }
}

/**
 * Returns a copy of this state with the [TabsTrayItem.TabGroup] matching [groupId] expanded, or this state unchanged if
 * [groupId] is null or no such group exists.
 */
internal fun TabsTrayState.withExpandedTabGroup(groupId: String?): TabsTrayState {
    val group =
        groupId?.let { id -> tabGroupState.groups.find { it.id == id } }
            ?: run {
                Log.w("TabsTrayState", "Failed to find and expand group matching id $groupId.")
                return this
            }
    return copy(
        selectedPage = Page.NormalTabs,
        backStack = backStack + TabManagerNavDestination.ExpandedTabGroup(group = group),
    )
}
