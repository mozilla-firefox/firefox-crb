/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

package mozilla.components.feature.tabdata.coordinator.fakes

import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.update
import mozilla.components.feature.tab.settings.data.TabSettings
import mozilla.components.feature.tabdata.coordinator.TabDataCoordinator
import mozilla.components.feature.tabdata.coordinator.data.TabCloseResult
import mozilla.components.feature.tabdata.coordinator.data.TabsSnapshot

/**
 * A simple fake [TabDataCoordinator] for unit tests. Its [tabsSnapshot] and [tabSettings] can be set directly, the
 * settings setters update [tabSettings] synchronously, opening and closing tab groups updates [tabsSnapshot], and every
 * other function is stubbed to do nothing.
 *
 * @param initialTabsSnapshot The [TabsSnapshot] emitted by [tabsSnapshot]. Null by default, mirroring a coordinator
 *   which is not yet fully initialized.
 * @param initialTabSettings The [TabSettings] emitted by [tabSettings]. Null by default, mirroring settings which have
 *   not been read from disk yet.
 * @property defaultTabSettings The [TabSettings] that updates are applied to while [tabSettings] is null.
 * @property selectedTabIds The IDs passed to [selectTab], in call order.
 * @property addNewTabToGroupIds The group IDs passed to [addNewTabToTabGroup], in call order.
 * @property openedTabGroupIds The group IDs passed to [openTabGroup] and [openTabGroups], in call order.
 * @property closedTabGroupIds The group IDs passed to [closeTabGroup] and [closeTabGroups], in call order.
 * @property closeAllNormalTabsCalls The `includeInactiveTabs` values passed to [closeAllNormalTabs], in call order.
 * @property closeTabsAndTabGroupsCalls The tab IDs and group IDs passed to [closeTabsAndTabGroups], in call order.
 * @property undoneTabCloseResults The results passed to [undoTabClose], in call order.
 */
class FakeTabDataCoordinator(
    initialTabsSnapshot: TabsSnapshot? = null,
    initialTabSettings: TabSettings? = null,
    override val defaultTabSettings: TabSettings = TabSettings(tabGroupsEnabled = true, inactiveTabsEnabled = true),
) : TabDataCoordinator {

    override val tabsSnapshot: MutableStateFlow<TabsSnapshot?> = MutableStateFlow(initialTabsSnapshot)

    override val tabSettings: MutableStateFlow<TabSettings?> = MutableStateFlow(initialTabSettings)

    val selectedTabIds = mutableListOf<String>()

    val addNewTabToGroupIds = mutableListOf<String>()

    val openedTabGroupIds = mutableListOf<String>()

    val closedTabGroupIds = mutableListOf<String>()

    val closeAllNormalTabsCalls = mutableListOf<Boolean>()

    val closeTabsAndTabGroupsCalls = mutableListOf<Pair<List<String>, List<String>>>()

    val undoneTabCloseResults = mutableListOf<TabCloseResult>()

    override fun initialize() = Unit

    override fun selectTab(tabId: String) {
        selectedTabIds.add(tabId)
    }

    override suspend fun createTabGroup(
        title: String,
        theme: String,
        tabIds: List<String>,
        anchorTabId: String?,
    ): String = ""

    override suspend fun updateTabGroup(tabGroupId: String, title: String, theme: String) = Unit

    override suspend fun addTabsToTabGroup(tabGroupId: String, tabIds: List<String>) = Unit

    override suspend fun addNewTabToTabGroup(tabGroupId: String) {
        addNewTabToGroupIds.add(tabGroupId)
    }

    override suspend fun mergeTabGroupIntoTab(tabGroupId: String, tabId: String) = Unit

    override suspend fun mergeTabGroups(sourceTabGroupId: String, destinationTabGroupId: String) = Unit

    override suspend fun deleteTabGroupAndTabs(tabGroupId: String) = Unit

    override suspend fun deleteTabGroupsById(tabGroupIds: List<String>) = Unit

    override suspend fun ungroupTabGroup(tabGroupId: String) = Unit

    override suspend fun openTabGroup(tabGroupId: String) {
        openedTabGroupIds.add(tabGroupId)
        updateTabGroupClosedState(tabGroupIds = setOf(tabGroupId), closed = false)
    }

    override suspend fun closeTabGroup(tabGroupId: String) {
        closedTabGroupIds.add(tabGroupId)
        updateTabGroupClosedState(tabGroupIds = setOf(tabGroupId), closed = true)
    }

    override suspend fun openTabGroups(tabGroupIds: List<String>) {
        openedTabGroupIds.addAll(tabGroupIds)
        updateTabGroupClosedState(tabGroupIds = tabGroupIds.toSet(), closed = false)
    }

    override suspend fun closeTabGroups(tabGroupIds: List<String>) {
        closedTabGroupIds.addAll(tabGroupIds)
        updateTabGroupClosedState(tabGroupIds = tabGroupIds.toSet(), closed = true)
    }

    override fun closeAllNormalTabs(includeInactiveTabs: Boolean): TabCloseResult {
        closeAllNormalTabsCalls.add(includeInactiveTabs)
        return TabCloseResult()
    }

    override fun closeTabsAndTabGroups(tabIds: List<String>, tabGroupIds: List<String>): TabCloseResult {
        closeTabsAndTabGroupsCalls.add(tabIds to tabGroupIds)
        return TabCloseResult()
    }

    override fun undoTabClose(result: TabCloseResult) {
        undoneTabCloseResults.add(result)
    }

    override suspend fun removeTabFromTabGroup(tabGroupId: String, tabId: String) = Unit

    override suspend fun reorderItem(sourceId: String, destinationId: String?, placeAfter: Boolean) = Unit

    override fun setTabGroupsEnabled(enabled: Boolean) {
        tabSettings.update { (it ?: defaultTabSettings).copy(tabGroupsEnabled = enabled) }
    }

    override fun setInactiveTabsEnabled(enabled: Boolean) {
        tabSettings.update { (it ?: defaultTabSettings).copy(inactiveTabsEnabled = enabled) }
    }

    private fun updateTabGroupClosedState(tabGroupIds: Set<String>, closed: Boolean) {
        val snapshot = tabsSnapshot.value ?: return
        val tabGroups =
            snapshot.tabGroups.map { group ->
                if (group.id in tabGroupIds) group.copy(closed = closed) else group
            }
        val closedTabGroupIds = tabGroups.filter { it.closed }.mapTo(mutableSetOf()) { it.id }

        tabsSnapshot.value =
            snapshot.copy(
                tabGroups = tabGroups,
                openTabGroups = tabGroups.filterNot { it.closed },
                browsableNormalTabs =
                    snapshot.normalTabs.filterNot { tab ->
                        (snapshot.settings.inactiveTabsEnabled && tab.inactive) || tab.tabGroupId in closedTabGroupIds
                    },
            )
    }
}
