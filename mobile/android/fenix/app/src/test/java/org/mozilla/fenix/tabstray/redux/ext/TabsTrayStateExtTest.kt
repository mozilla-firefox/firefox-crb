/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

package org.mozilla.fenix.tabstray.redux.ext

import kotlin.test.assertEquals
import kotlin.test.assertSame
import org.junit.Test
import org.mozilla.fenix.tabstray.data.TabStorageUpdate
import org.mozilla.fenix.tabstray.data.TabsTrayItem
import org.mozilla.fenix.tabstray.data.createTab
import org.mozilla.fenix.tabstray.data.createTabGroup
import org.mozilla.fenix.tabstray.navigation.TabManagerNavDestination
import org.mozilla.fenix.tabstray.redux.state.Page
import org.mozilla.fenix.tabstray.redux.state.TabsTrayState

class TabsTrayStateExtTest {

    private val group = createTabGroup(id = "group-1", title = "Group 1")
    private val state =
        TabsTrayState(
            selectedPage = Page.PrivateTabs,
            tabGroupState = TabsTrayState.TabGroupState(groups = listOf(createTabGroup(id = "other"), group)),
        )

    @Test
    fun `GIVEN no group ID WHEN expanding a tab group THEN the state is unchanged`() {
        assertSame(state, state.withExpandedTabGroup(groupId = null))
    }

    @Test
    fun `GIVEN a group ID that does not match any group WHEN expanding a tab group THEN the state is unchanged`() {
        assertSame(state, state.withExpandedTabGroup(groupId = "missing"))
    }

    @Test
    fun `GIVEN a matching group ID WHEN expanding a tab group THEN the expanded group is pushed onto the back stack`() {
        val result = state.withExpandedTabGroup(groupId = group.id)

        assertEquals(
            listOf(TabManagerNavDestination.Root, TabManagerNavDestination.ExpandedTabGroup(group = group)),
            result.backStack,
        )
    }

    @Test
    fun `GIVEN a matching group ID WHEN expanding a tab group THEN the normal tabs page is selected`() {
        val result = state.withExpandedTabGroup(groupId = group.id)

        assertEquals(Page.NormalTabs, result.selectedPage)
    }

    private fun storageUpdate(
        normalItems: List<TabsTrayItem> = emptyList(),
        privateTabs: List<TabsTrayItem> = emptyList(),
    ) =
        TabStorageUpdate(
            selectedTabId = null,
            normalItems = normalItems,
            normalTabCount = normalItems.size,
            selectedNormalItemIndex = 0,
            inactiveTabs = emptyList(),
            privateTabs = privateTabs,
            selectedPrivateItemIndex = 0,
            tabGroups = emptyList(),
            tabGroupsEnabled = true,
        )

    @Test
    fun `GIVEN a selected tab WHEN storage update has a fresher copy THEN the selection holds the fresh copy`() {
        val stale = createTab(url = "https://a.com", id = "a", title = "old")
        val fresh = createTab(url = "https://a.com", id = "a", title = "new")
        val selectState = TabsTrayState(mode = TabsTrayState.Mode.Select(setOf(stale), emptySet()))

        val result = selectState.withStorageUpdate(storageUpdate(normalItems = listOf(fresh)))

        assertEquals(setOf(fresh), result.mode.selectedTabs)
        assertEquals("new", result.mode.selectedTabs.single().title)
    }

    @Test
    fun `GIVEN a selected private tab WHEN storage update arrives THEN the selection is kept`() {
        val stale = createTab(url = "https://a.com", id = "a", title = "old")
        val fresh = createTab(url = "https://a.com", id = "a", title = "new")
        val selectState = TabsTrayState(mode = TabsTrayState.Mode.Select(setOf(stale), emptySet()))

        val result = selectState.withStorageUpdate(storageUpdate(privateTabs = listOf(fresh)))

        assertEquals(setOf(fresh), result.mode.selectedTabs)
    }

    @Test
    fun `GIVEN selected tabs WHEN storage update no longer contains them THEN mode returns to normal`() {
        val tab = createTab(url = "https://a.com", id = "a")
        val selectState = TabsTrayState(mode = TabsTrayState.Mode.Select(setOf(tab), emptySet()))

        val result = selectState.withStorageUpdate(storageUpdate())

        assertEquals(TabsTrayState.Mode.Normal, result.mode)
    }

    @Test
    fun `GIVEN select mode with nothing selected WHEN storage update arrives THEN select mode is kept`() {
        val emptySelect = TabsTrayState.Mode.Select(emptySet(), emptySet())
        val selectState = TabsTrayState(mode = emptySelect)

        val result = selectState.withStorageUpdate(storageUpdate())

        assertEquals(emptySelect, result.mode)
    }
}
