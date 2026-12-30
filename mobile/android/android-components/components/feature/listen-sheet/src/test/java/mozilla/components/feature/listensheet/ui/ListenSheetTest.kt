/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

package mozilla.components.feature.listensheet.ui

import android.accessibilityservice.AccessibilityServiceInfo
import android.view.View
import android.view.ViewGroup
import android.view.accessibility.AccessibilityEvent
import android.view.accessibility.AccessibilityManager
import android.view.accessibility.AccessibilityNodeInfo
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.requiredWidth
import androidx.compose.runtime.State
import androidx.compose.runtime.mutableStateOf
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.assert
import androidx.compose.ui.test.assertIsEnabled
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.assertWidthIsEqualTo
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.core.view.AccessibilityDelegateCompat
import androidx.core.view.ViewCompat
import mozilla.components.compose.base.theme.AcornTheme
import mozilla.components.feature.listensheet.ListenSheetAction
import mozilla.components.feature.listensheet.R
import mozilla.components.support.test.robolectric.testContext
import mozilla.components.ui.icons.R as iconsR
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config

// The expanded player is taller than Robolectric's default window, so `assertIsDisplayed` on anything
// below the heading needs a window the whole card fits in.
@RunWith(RobolectricTestRunner::class)
@Config(qualifiers = "w840dp-h1200dp")
class ListenSheetTest {

    @get:Rule val composeTestRule = createComposeRule()

    private val forward = testContext.getString(R.string.mozac_feature_listensheet_forward_30_sec)
    private val rewind = testContext.getString(R.string.mozac_feature_listensheet_back_10_sec)
    private val pause = testContext.getString(R.string.mozac_feature_listensheet_pause)
    private val play = testContext.getString(R.string.mozac_feature_listensheet_play)
    private val close = testContext.getString(R.string.mozac_feature_listensheet_close)

    private lateinit var view: View

    private fun setContent(
        expanded: Boolean = true,
        expandedState: State<Boolean> = mutableStateOf(expanded),
        onAction: (ListenSheetAction) -> Unit = {},
        article: ArticleDetails = ArticleDetails(title = TITLE, site = SITE),
        playbackState: ListenSheetPlaybackState = ListenSheetPlaybackState.Playing,
        availableWidth: Dp = NARROW_WINDOW_WIDTH,
    ) {
        composeTestRule.setContent {
            view = LocalView.current
            AcornTheme {
                Box(modifier = Modifier.requiredWidth(availableWidth)) {
                    ListenSheet(
                        article = article,
                        playbackState = playbackState,
                        playerExpanded = expandedState.value,
                        onAction = onAction,
                        modifier = Modifier.fillMaxWidth(),
                    )
                }
            }
        }
    }

    @Test
    fun `WHEN the sheet is expanded THEN the full controls are shown`() {
        setContent(expanded = true)

        composeTestRule.onNodeWithTag(PLAY_PAUSE_BUTTON_TEST_TAG).assertExists()
        composeTestRule.onNodeWithContentDescription(close).assertExists()
        composeTestRule.onNodeWithContentDescription(rewind).assertExists()
        composeTestRule.onNodeWithContentDescription(forward).assertExists()
    }

    @Test
    fun `WHEN the sheet is compact THEN only the compact controls are shown`() {
        setContent(expanded = false)

        composeTestRule.onNodeWithTag(PLAY_PAUSE_BUTTON_TEST_TAG).assertExists()
        composeTestRule.onNodeWithContentDescription(close).assertExists()
        composeTestRule.onNodeWithContentDescription(rewind).assertExists()
        composeTestRule.onNodeWithContentDescription(forward).assertDoesNotExist()
    }

    @Test
    fun `GIVEN the sheet is compact WHEN the article heading is clicked THEN expanding is requested`() {
        val actions = mutableListOf<ListenSheetAction>()
        setContent(expanded = false, onAction = { actions.add(it) })

        composeTestRule.onNodeWithText(TITLE).performClick()

        assertEquals(listOf(ListenSheetAction.User.ModeChanged(true)), actions)
    }

    @Test
    fun `GIVEN the sheet is expanded WHEN the close button is clicked THEN closing is requested`() {
        assertClickRequests(expanded = true, description = close, action = ListenSheetAction.User.CloseClicked)
    }

    @Test
    fun `GIVEN the sheet is compact WHEN the close button is clicked THEN closing is requested`() {
        assertClickRequests(expanded = false, description = close, action = ListenSheetAction.User.CloseClicked)
    }

    @Test
    fun `GIVEN the sheet is expanded WHEN the playback button is clicked THEN play or pause is requested`() {
        assertClickRequests(expanded = true, description = pause, action = ListenSheetAction.User.PlayPauseClicked)
    }

    @Test
    fun `GIVEN the sheet is compact WHEN the playback button is clicked THEN play or pause is requested`() {
        assertClickRequests(expanded = false, description = pause, action = ListenSheetAction.User.PlayPauseClicked)
    }

    @Test
    fun `GIVEN the sheet is expanded WHEN the rewind button is clicked THEN rewinding is requested`() {
        assertClickRequests(expanded = true, description = rewind, action = ListenSheetAction.User.RewindClicked)
    }

    @Test
    fun `GIVEN the sheet is compact WHEN the rewind button is clicked THEN rewinding is requested`() {
        assertClickRequests(expanded = false, description = rewind, action = ListenSheetAction.User.RewindClicked)
    }

    @Test
    fun `GIVEN the sheet is expanded WHEN the forward button is clicked THEN forwarding is requested`() {
        assertClickRequests(expanded = true, description = forward, action = ListenSheetAction.User.ForwardClicked)
    }

    // Play button tests
    @Test
    fun `GIVEN playing WHEN shown THEN the playback button has a pause label`() {
        setContent(expanded = false, playbackState = ListenSheetPlaybackState.Playing)

        composeTestRule.onNodeWithTag(PLAY_PAUSE_BUTTON_TEST_TAG).assert(hasContentDescription(pause))
    }

    @Test
    fun `GIVEN buffering WHEN shown THEN the playback button has a pause label`() {
        setContent(expanded = false, playbackState = ListenSheetPlaybackState.Buffering)

        composeTestRule.onNodeWithTag(PLAY_PAUSE_BUTTON_TEST_TAG).assert(hasContentDescription(pause))
    }

    @Test
    fun `GIVEN buffering WHEN it lasts past the delay THEN the playback button shows a loading indicator`() {
        composeTestRule.mainClock.autoAdvance = false
        setContent(expanded = false, playbackState = ListenSheetPlaybackState.Buffering)

        composeTestRule.mainClock.advanceTimeBy(LOADING_INDICATOR_DELAY_MS / 2)
        composeTestRule.onNodeWithTag(PLAY_PAUSE_BUTTON_LOADING_TEST_TAG).assertDoesNotExist()

        composeTestRule.mainClock.advanceTimeBy(LOADING_INDICATOR_DELAY_MS)
        composeTestRule.onNodeWithTag(PLAY_PAUSE_BUTTON_LOADING_TEST_TAG).assertExists()
    }

    @Test
    fun `GIVEN playing WHEN shown THEN the playback button shows no loading indicator`() {
        composeTestRule.mainClock.autoAdvance = false
        setContent(expanded = false, playbackState = ListenSheetPlaybackState.Playing)

        composeTestRule.mainClock.advanceTimeBy(LOADING_INDICATOR_DELAY_MS * 2)

        composeTestRule.onNodeWithTag(PLAY_PAUSE_BUTTON_LOADING_TEST_TAG).assertDoesNotExist()
    }

    @Test
    fun `GIVEN paused WHEN shown THEN the playback button has a play label`() {
        setContent(expanded = false, playbackState = ListenSheetPlaybackState.Paused)

        composeTestRule.onNodeWithTag(PLAY_PAUSE_BUTTON_TEST_TAG).assert(hasContentDescription(play))
    }

    // Article heading tests
    @Test
    fun `GIVEN an article with a title WHEN shown THEN the title and the site are shown`() {
        setContent(expanded = true, playbackState = ListenSheetPlaybackState.Paused)

        composeTestRule.onNodeWithText(TITLE, useUnmergedTree = true).assertExists()
        composeTestRule.onNodeWithText(SITE, useUnmergedTree = true).assertExists()
    }

    @Test
    fun `GIVEN an article with no title WHEN shown THEN the url is shown in place of the title and the site is not`() {
        setContent(
            expanded = true,
            article = ArticleDetails(title = null, site = SITE, url = URL),
            playbackState = ListenSheetPlaybackState.Paused,
        )

        composeTestRule.onNodeWithText(URL, useUnmergedTree = true).assertExists()
        composeTestRule.onNodeWithText(SITE, useUnmergedTree = true).assertDoesNotExist()
    }

    // Error state tests
    @Test
    fun `GIVEN an error WHEN shown THEN the error message is shown`() {
        setContent(expanded = false, playbackState = ERROR)

        composeTestRule.onNodeWithText(ERROR_MESSAGE, useUnmergedTree = true).assertExists()
        composeTestRule.onNodeWithText(SITE, useUnmergedTree = true).assertDoesNotExist()
        composeTestRule.onNodeWithTag(PLAY_PAUSE_BUTTON_TEST_TAG).assert(hasContentDescription(ERROR_MESSAGE))
    }

    @Test
    fun `GIVEN an error WHEN shown expanded THEN all buttons are disabled except for the close button`() {
        setContent(expanded = true, playbackState = ERROR)

        composeTestRule.onNodeWithTag(PLAY_PAUSE_BUTTON_TEST_TAG).assertIsNotEnabled()
        composeTestRule.onNodeWithContentDescription(rewind).assertIsNotEnabled()
        composeTestRule.onNodeWithContentDescription(forward).assertIsNotEnabled()
        composeTestRule.onNodeWithContentDescription(close).assertIsEnabled()
    }

    @Test
    fun `GIVEN an error WHEN shown compact THEN all buttons are disabled except for the close button`() {
        setContent(expanded = false, playbackState = ERROR)

        composeTestRule.onNodeWithTag(PLAY_PAUSE_BUTTON_TEST_TAG).assertIsNotEnabled()
        composeTestRule.onNodeWithContentDescription(rewind).assertIsNotEnabled()
        composeTestRule.onNodeWithContentDescription(close).assertIsEnabled()
    }

    // Screen size adaptability tests
    @Test
    fun `GIVEN a window wider than the player WHEN the sheet is compact THEN the player stops growing at its max width`() {
        setContent(expanded = false, availableWidth = WIDE_WINDOW_WIDTH)

        composeTestRule.onNodeWithTag(LISTEN_SHEET_PLAYER_CARD_TEST_TAG).assertWidthIsEqualTo(PlayerMaxWidth)
    }

    @Test
    fun `GIVEN a window wider than the player WHEN the sheet is expanded THEN the player stops growing at its max width`() {
        setContent(expanded = true, availableWidth = WIDE_WINDOW_WIDTH)

        composeTestRule.onNodeWithTag(LISTEN_SHEET_PLAYER_CARD_TEST_TAG).assertWidthIsEqualTo(PlayerMaxWidth)
    }

    @Test
    fun `GIVEN a window narrower than the player WHEN the sheet is expanded THEN the player fills the window`() {
        setContent(expanded = true, availableWidth = NARROW_WINDOW_WIDTH)

        composeTestRule.onNodeWithTag(LISTEN_SHEET_PLAYER_CARD_TEST_TAG).assertWidthIsEqualTo(NARROW_WINDOW_WIDTH)
    }

    @Test
    fun `GIVEN a window narrower than the player WHEN the sheet is compact THEN the player fills the window`() {
        setContent(expanded = false, availableWidth = NARROW_WINDOW_WIDTH)

        composeTestRule.onNodeWithTag(LISTEN_SHEET_PLAYER_CARD_TEST_TAG).assertWidthIsEqualTo(NARROW_WINDOW_WIDTH)
    }

    // Accessibility tests
    @Test
    fun `WHEN the sheet is compact THEN the article heading announces expanding and changes to it`() {
        setContent(expanded = false)

        composeTestRule
            .onNodeWithText(TITLE)
            .assert(SemanticsMatcher.expectValue(SemanticsProperties.LiveRegion, LiveRegionMode.Polite))
            .assert(
                SemanticsMatcher("has the expand player click label") {
                    it.config.getOrNull(SemanticsActions.OnClick)?.label ==
                        testContext.getString(R.string.mozac_feature_listentopage_expand_player)
                }
            )
    }

    @Test
    fun `GIVEN TalkBack is on the forward button WHEN the sheet collapses THEN the compact play button gets the focus`() {
        assertCollapseHandsFocus(from = PlayerControl.Forward, to = PlayerControl.PlayPause)
    }

    @Test
    fun `GIVEN TalkBack is on the rewind button WHEN the sheet collapses THEN the compact rewind button gets the focus`() {
        assertCollapseHandsFocus(from = PlayerControl.Rewind, to = PlayerControl.Rewind)
    }

    @Test
    fun `GIVEN TalkBack is not on the player WHEN the sheet collapses THEN no player control is given the focus`() {
        enableTouchExploration()
        val expanded = mutableStateOf(true)
        setContent(expandedState = expanded)
        val focusedTags = recordAccessibilityFocus()

        expanded.value = false
        composeTestRule.waitForIdle()

        assertEquals(emptyList<String?>(), focusedTags)
    }

    private fun assertClickRequests(expanded: Boolean, description: String, action: ListenSheetAction) {
        val actions = mutableListOf<ListenSheetAction>()
        setContent(expanded = expanded, onAction = { actions.add(it) })

        composeTestRule.onNodeWithContentDescription(description).performClick()

        assertEquals(listOf(action), actions)
    }

    private fun assertCollapseHandsFocus(from: PlayerControl, to: PlayerControl) {
        enableTouchExploration()
        val expanded = mutableStateOf(true)
        setContent(expandedState = expanded)
        val fromId = composeTestRule.onNodeWithTag(from.testTag).fetchSemanticsNode().id
        view.accessibilityNodeProvider.performAction(fromId, AccessibilityNodeInfo.ACTION_ACCESSIBILITY_FOCUS, null)
        assertEquals(from.testTag, accessibilityFocusedTag())
        val focusedTags = recordAccessibilityFocus()

        expanded.value = false
        composeTestRule.waitForIdle()

        assertEquals(listOf(to.testTag), focusedTags)
    }

    // Compose only lets accessibility focus be placed when a touch exploration service, such as TalkBack, is on.
    private fun enableTouchExploration() {
        val accessibilityManager = testContext.getSystemService(AccessibilityManager::class.java)
        shadowOf(accessibilityManager).apply {
            setEnabled(true)
            setTouchExplorationEnabled(true)
            setEnabledAccessibilityServiceList(listOf(AccessibilityServiceInfo()))
        }
    }

    private fun accessibilityFocusedTag(): String? =
        view.accessibilityNodeProvider.findFocus(AccessibilityNodeInfo.FOCUS_ACCESSIBILITY)?.viewIdResourceName

    /**
     * Returns the tags of the nodes that accessibility focus is moved to from now on, in order.
     *
     * Robolectric's window is never visible, so the window clears accessibility focus on its next layout. This records
     * where each focus event puts it, which is what TalkBack follows, instead of reading the focus back afterwards.
     */
    private fun recordAccessibilityFocus(): List<String?> {
        val focusedTags = mutableListOf<String?>()
        ViewCompat.setAccessibilityDelegate(
            view.parent as View,
            object : AccessibilityDelegateCompat() {
                override fun onRequestSendAccessibilityEvent(
                    host: ViewGroup,
                    child: View,
                    event: AccessibilityEvent,
                ): Boolean {
                    if (event.eventType == AccessibilityEvent.TYPE_VIEW_ACCESSIBILITY_FOCUSED) {
                        focusedTags += accessibilityFocusedTag()
                    }
                    return super.onRequestSendAccessibilityEvent(host, child, event)
                }
            },
        )
        return focusedTags
    }

    private companion object {
        const val TITLE = "Match Preview: Wrexham AFC vs Sunderland AFC"
        const val SITE = "bbc.co.uk"
        const val URL = "https://www.bbc.co.uk/sport/football/articles/c0l8m2y4kxpo"
        const val ERROR_MESSAGE = "Playback failed"
        val ERROR = ListenSheetPlaybackState.Error(ERROR_MESSAGE, iconsR.drawable.mozac_ic_warning_fill_24)
        val NARROW_WINDOW_WIDTH = 400.dp
        val WIDE_WINDOW_WIDTH = 840.dp
    }
}
