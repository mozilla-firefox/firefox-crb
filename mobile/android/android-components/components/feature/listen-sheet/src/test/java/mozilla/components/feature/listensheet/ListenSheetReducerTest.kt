/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

package mozilla.components.feature.listensheet

import mozilla.components.feature.listensheet.ui.ListenSheetPlaybackState
import mozilla.components.feature.listensheet.ui.ListenSheetState
import org.junit.Assert.assertEquals
import org.junit.Assert.assertSame
import org.junit.Test

class ListenSheetReducerTest {

    @Test
    fun `GIVEN an expanded player WHEN the mode changes to compact THEN the playerExpanded is false`() {
        val store = ListenSheetStore(ListenSheetState(), ::listenSheetReducer)

        store.dispatch(ListenSheetAction.User.ModeChanged(false))
        assertEquals(false, store.state.playerExpanded)
    }

    @Test
    fun `GIVEN a compact player WHEN the mode changes to expanded THEN the playerExpanded is true`() {
        val state =
            listenSheetReducer(ListenSheetState(playerExpanded = false), ListenSheetAction.User.ModeChanged(true))

        assertEquals(true, state.playerExpanded)
    }

    @Test
    fun `WHEN a user action that the sheet does not keep is reduced THEN the state is unchanged`() {
        val initialState = ListenSheetState(playbackState = ListenSheetPlaybackState.Playing)

        listOf(
                ListenSheetAction.User.PlayPauseClicked,
                ListenSheetAction.User.RewindClicked,
                ListenSheetAction.User.ForwardClicked,
                ListenSheetAction.User.CloseClicked,
                ListenSheetAction.User.ListenRequested(tabId = "tab-1", url = "https://example.com"),
            )
            .forEach { action ->
                assertSame(initialState, listenSheetReducer(initialState, action))
            }
    }
}
