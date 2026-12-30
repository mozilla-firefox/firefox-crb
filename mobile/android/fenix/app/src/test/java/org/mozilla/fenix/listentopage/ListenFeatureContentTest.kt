/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

package org.mozilla.fenix.listentopage

import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.performClick
import androidx.test.ext.junit.runners.AndroidJUnit4
import kotlinx.coroutines.flow.MutableStateFlow
import mozilla.components.compose.base.theme.Theme
import mozilla.components.feature.listensheet.ListenSheetAction
import mozilla.components.feature.listensheet.ui.ArticleDetails
import mozilla.components.feature.listensheet.ui.ListenSheetPlaybackState
import mozilla.components.feature.listensheet.ui.ListenSheetState
import mozilla.components.support.test.robolectric.testContext
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.mozilla.fenix.R
import org.mozilla.fenix.theme.FirefoxTheme

@RunWith(AndroidJUnit4::class)
class ListenFeatureContentTest {
    @get:Rule val composeTestRule = createComposeRule()

    private val panelDescription = testContext.getString(R.string.reader_mode_panel_content_description_2)
    private val listenDescription = testContext.getString(R.string.reader_mode_panel_listen_content_description)
    private val playerDescription = testContext.getString(R.string.reader_mode_panel_media_player_content_description)

    @Test
    fun `GIVEN the player should not be displayed THEN the reader mode panel is shown instead of the player`() {
        setContent(shouldDisplayPlayer = false)

        composeTestRule.onNodeWithContentDescription(panelDescription).assertExists()
        composeTestRule.onNodeWithContentDescription(playerDescription).assertDoesNotExist()
    }

    @Test
    fun `GIVEN the player should be displayed THEN the player is shown instead of the reader mode panel`() {
        setContent(shouldDisplayPlayer = true)

        composeTestRule.onNodeWithContentDescription(playerDescription).assertExists()
        composeTestRule.onNodeWithContentDescription(panelDescription).assertDoesNotExist()
    }

    @Test
    fun `GIVEN the reader mode panel is shown WHEN the listen button is clicked THEN listening is requested`() {
        var listenClicks = 0
        setContent(shouldDisplayPlayer = false, onListenClicked = { listenClicks++ })

        composeTestRule.onNodeWithContentDescription(listenDescription).performClick()

        assertEquals(1, listenClicks)
    }

    @Test
    fun `GIVEN an expanded player WHEN the article is scrolled away from the top THEN collapsing is requested`() {
        val actions = mutableListOf<ListenSheetAction>()
        val scrollPosition = MutableStateFlow(0f)
        setContent(
            shouldDisplayPlayer = true,
            uiState = ListenSheetState(article = ARTICLE, playerExpanded = true),
            scrollPosition = scrollPosition,
            onAction = { actions.add(it) },
        )

        scrollTo(scrollPosition, FAR_FROM_TOP)
        scrollTo(scrollPosition, FAR_FROM_TOP * 2)

        assertEquals(listOf(ListenSheetAction.User.ModeChanged(false)), actions)
    }

    @Test
    fun `GIVEN a compact player WHEN the article is scrolled back to the top THEN expanding is requested`() {
        val actions = mutableListOf<ListenSheetAction>()
        val scrollPosition = MutableStateFlow(FAR_FROM_TOP * 2)
        setContent(
            shouldDisplayPlayer = true,
            uiState = ListenSheetState(article = ARTICLE, playerExpanded = false),
            scrollPosition = scrollPosition,
            onAction = { actions.add(it) },
        )

        scrollTo(scrollPosition, FAR_FROM_TOP)
        scrollTo(scrollPosition, 0f)

        assertEquals(listOf(ListenSheetAction.User.ModeChanged(true)), actions)
    }

    @Test
    fun `GIVEN an expanded player WHEN the article stays at the top THEN no mode change is requested`() {
        val actions = mutableListOf<ListenSheetAction>()
        val scrollPosition = MutableStateFlow(FAR_FROM_TOP)
        setContent(
            shouldDisplayPlayer = true,
            uiState = ListenSheetState(article = ARTICLE, playerExpanded = true),
            scrollPosition = scrollPosition,
            onAction = { actions.add(it) },
        )

        scrollTo(scrollPosition, 0f)
        scrollTo(scrollPosition, 1f)

        assertTrue(actions.isEmpty())
    }

    private fun scrollTo(scrollPosition: MutableStateFlow<Float>, position: Float) {
        scrollPosition.value = position
        composeTestRule.waitForIdle()
    }

    private fun setContent(
        shouldDisplayPlayer: Boolean,
        uiState: ListenSheetState =
            ListenSheetState(
                article = ARTICLE,
                playbackState = ListenSheetPlaybackState.Paused,
            ),
        scrollPosition: MutableStateFlow<Float> = MutableStateFlow(0f),
        onAction: (ListenSheetAction) -> Unit = {},
        onListenClicked: () -> Unit = {},
    ) {
        composeTestRule.setContent {
            FirefoxTheme(theme = Theme.Light) {
                ListenFeatureContent(
                    shouldDisplayPlayer = shouldDisplayPlayer,
                    isListeningEnabled = true,
                    uiState = uiState,
                    scrollPosition = scrollPosition,
                    onAction = onAction,
                    onListenClicked = onListenClicked,
                    onCustomizeReaderViewClicked = {},
                )
            }
        }
        composeTestRule.waitForIdle()
    }

    private companion object {
        val ARTICLE = ArticleDetails(title = "Match Preview: Wrexham AFC vs Sunderland AFC", site = "bbc.co.uk")

        const val FAR_FROM_TOP = 500f
    }
}
