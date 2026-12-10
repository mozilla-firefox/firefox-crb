/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

package mozilla.components.compose.browser.toolbar

import androidx.appcompat.content.res.AppCompatResources
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.DividerDefaults
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.adaptive.currentWindowAdaptiveInfoV2
import androidx.compose.runtime.Composable
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.testTag
import androidx.compose.ui.semantics.testTagsAsResourceId
import androidx.compose.ui.tooling.preview.Preview
import androidx.compose.ui.tooling.preview.PreviewLightDark
import mozilla.components.compose.base.theme.AcornTheme
import mozilla.components.compose.base.theme.acornPrivateColorScheme
import mozilla.components.compose.base.theme.privateColorPalette
import mozilla.components.compose.browser.toolbar.concept.Action
import mozilla.components.compose.browser.toolbar.concept.Action.ActionButtonRes
import mozilla.components.compose.browser.toolbar.concept.Action.SearchSelectorAction
import mozilla.components.compose.browser.toolbar.concept.Action.SearchSelectorAction.ContentDescription.StringResContentDescription
import mozilla.components.compose.browser.toolbar.concept.Action.SearchSelectorAction.Icon.DrawableIcon
import mozilla.components.compose.browser.toolbar.concept.BrowserToolbarTestTags.ADDRESSBAR_EDIT_MODE
import mozilla.components.compose.browser.toolbar.concept.BrowserToolbarTestTags.ADDRESSBAR_EDIT_MODE_HORIZONTAL_DIVIDER
import mozilla.components.compose.browser.toolbar.store.BrowserToolbarInteraction.BrowserToolbarEvent
import mozilla.components.compose.browser.toolbar.store.ToolbarGravity
import mozilla.components.compose.browser.toolbar.store.ToolbarGravity.Bottom
import mozilla.components.compose.browser.toolbar.store.ToolbarGravity.Top
import mozilla.components.compose.browser.toolbar.ui.BrowserActionsColorScheme
import mozilla.components.compose.browser.toolbar.ui.BrowserToolbarQuery
import mozilla.components.compose.browser.toolbar.ui.BrowserToolbarUrlBoxHeight
import mozilla.components.compose.browser.toolbar.ui.InlineAutocompleteTextField
import mozilla.components.compose.browser.toolbar.ui.UrlBoxAppearance
import mozilla.components.compose.browser.toolbar.ui.collapseBrowserActions
import mozilla.components.compose.browser.toolbar.ui.displayUrlBoxPadding
import mozilla.components.compose.browser.toolbar.ui.editUrlBoxPadding
import mozilla.components.compose.browser.toolbar.ui.transitionPadding
import mozilla.components.compose.browser.toolbar.ui.urlBox
import mozilla.components.compose.browser.toolbar.ui.urlBoxText
import mozilla.components.concept.toolbar.AutocompleteResult
import mozilla.components.ui.icons.R as iconsR

/**
 * Sub-component of the [BrowserToolbar] responsible for allowing the user to edit the current URL ("edit mode").
 *
 * @param query The current query.
 * @param hint Hint to show in the absence of a query.
 * @param suggestion [AutocompleteResult] to show as an inline autocomplete suggestion for the current [query].
 * @param isQueryPrefilled Whether [query] is prefilled and not user entered.
 * @param usePrivateModeQueries Whether queries should be done in private / incognito mode.
 * @param gravity [ToolbarGravity] for where the toolbar is being placed on the screen.
 * @param backgroundColor Color of the background.
 * @param outlineColor Color of the divider.
 * @param showDivider Whether to show the divider on the edge of the toolbar facing the webpage.
 * @param editActionsStart List of [Action]s to be displayed at the start of the URL of the edit toolbar.
 * @param editActionsEnd List of [Action]s to be displayed at the end of the URL of the edit toolbar.
 * @param browserActionsStart Browser actions shown before the URL box of the display toolbar, which collapse while
 *   transitioning from it.
 * @param browserActionsEnd Browser actions shown after the URL box of the display toolbar, which collapse while
 *   transitioning from it.
 * @param browserActionsColor Optional `onSurface` color override applied to [browserActionsStart] and
 *   [browserActionsEnd].
 * @param transitionProgress Progress of the transition from the display toolbar, from 0 (laid out like the display
 *   toolbar) to 1 (fully transitioned).
 * @param urlBoxAppearance Height of the URL box and opacity of its text, for callers animating them. Defaults to
 *   [BrowserToolbarUrlBoxHeight] and fully opaque text.
 * @param onUrlEdit Will be called when the URL value changes. An updated text value comes as a parameter of the
 *   callback.
 * @param onUrlCommitted Will be called when the user has finished editing and wants to initiate loading the entered
 *   URL. The committed text value comes as a parameter of the callback.
 * @param onInteraction Callback for handling [BrowserToolbarEvent]s on user interactions.
 */
@Composable
fun BrowserEditToolbar(
    query: String,
    hint: String,
    suggestion: AutocompleteResult? = null,
    isQueryPrefilled: Boolean = false,
    usePrivateModeQueries: Boolean = false,
    gravity: ToolbarGravity = Top,
    backgroundColor: Color = MaterialTheme.colorScheme.surface,
    outlineColor: Color = DividerDefaults.color,
    showDivider: Boolean = true,
    editActionsStart: List<Action> = emptyList(),
    editActionsEnd: List<Action> = emptyList(),
    browserActionsStart: List<Action> = emptyList(),
    browserActionsEnd: List<Action> = emptyList(),
    browserActionsColor: Color? = null,
    transitionProgress: () -> Float = { 1f },
    urlBoxAppearance: UrlBoxAppearance? = null,
    onUrlEdit: (BrowserToolbarQuery) -> Unit = {},
    onUrlCommitted: (String) -> Unit = {},
    onInteraction: (BrowserToolbarEvent) -> Unit,
) {
    Surface(color = backgroundColor) {
        Box(
            modifier =
                Modifier.fillMaxWidth().semantics {
                    testTag = ADDRESSBAR_EDIT_MODE
                    testTagsAsResourceId = true
                }
        ) {
            TransitionFromDisplayToolbar(
                gravity = gravity,
                browserActionsStart = browserActionsStart,
                browserActionsEnd = browserActionsEnd,
                browserActionsColor = browserActionsColor,
                transitionProgress = transitionProgress,
                urlBoxAppearance = urlBoxAppearance,
            ) {
                ActionContainer(
                    actions = editActionsStart,
                    onInteraction = onInteraction,
                )

                InlineAutocompleteTextField(
                    query = query,
                    hint = hint,
                    suggestion = suggestion,
                    showQueryAsPreselected = isQueryPrefilled,
                    usePrivateModeQueries = usePrivateModeQueries,
                    modifier = Modifier.weight(1f).urlBoxText(urlBoxAppearance),
                    onUrlEdit = onUrlEdit,
                    onUrlCommitted = onUrlCommitted,
                )

                ActionContainer(
                    actions = editActionsEnd,
                    onInteraction = onInteraction,
                )
            }

            if (showDivider) {
                HorizontalDivider(
                    modifier =
                        Modifier.semantics {
                                testTag = ADDRESSBAR_EDIT_MODE_HORIZONTAL_DIVIDER
                            }
                            .align(
                                when (gravity) {
                                    Top -> Alignment.BottomCenter
                                    Bottom -> Alignment.TopCenter
                                }
                            ),
                    color = outlineColor,
                )
            }
        }
    }
}

/**
 * Lays out the URL box of the edit toolbar, transitioning it from the bounds of the URL box of the display toolbar
 * while collapsing the browser actions around it.
 *
 * @param gravity [ToolbarGravity] for where the toolbar is being placed on the screen.
 * @param browserActionsStart Browser actions shown before the URL box of the display toolbar.
 * @param browserActionsEnd Browser actions shown after the URL box of the display toolbar.
 * @param browserActionsColor Optional `onSurface` color override applied to the browser actions.
 * @param transitionProgress Progress of the transition, from 0 (laid out like the display toolbar) to 1.
 * @param urlBoxAppearance Height of the URL box, or null for [BrowserToolbarUrlBoxHeight].
 * @param urlBoxContent Content of the URL box.
 */
@Composable
private fun TransitionFromDisplayToolbar(
    gravity: ToolbarGravity,
    browserActionsStart: List<Action>,
    browserActionsEnd: List<Action>,
    browserActionsColor: Color?,
    transitionProgress: () -> Float,
    urlBoxAppearance: UrlBoxAppearance?,
    urlBoxContent: @Composable RowScope.() -> Unit,
) {
    val windowSizeClass = currentWindowAdaptiveInfoV2().windowSizeClass
    val displayHorizontalPadding = PaddingValues(horizontal = windowSizeClass.browserChromebarHorizontalPadding())
    val displayUrlBoxPadding =
        displayUrlBoxPadding(
            gravity = gravity,
            hasBrowserActionsStart = browserActionsStart.isNotEmpty(),
            hasBrowserActionsEnd = browserActionsEnd.isNotEmpty(),
        )
    val isTransitionRunning by remember(transitionProgress) { derivedStateOf { transitionProgress() < 1f } }

    Row(
        modifier =
            Modifier.fillMaxWidth()
                .transitionPadding(from = displayHorizontalPadding, to = PaddingValues(), transitionProgress),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        if (isTransitionRunning) {
            CollapsingBrowserActions(browserActionsStart, browserActionsColor, isAtStart = true, transitionProgress)
        }

        Row(
            modifier =
                Modifier.weight(1f)
                    .transitionPadding(from = displayUrlBoxPadding, to = editUrlBoxPadding(), transitionProgress)
                    .urlBox(urlBoxAppearance, color = MaterialTheme.colorScheme.surfaceContainerHighest)
                    .clip(shape = CircleShape),
            verticalAlignment = Alignment.CenterVertically,
            content = urlBoxContent,
        )

        if (isTransitionRunning) {
            CollapsingBrowserActions(browserActionsEnd, browserActionsColor, isAtStart = false, transitionProgress)
        }
    }
}

/**
 * The browser actions of the display toolbar, sliding out of the toolbar edge and fading out as the URL box widens into
 * the edit toolbar. They are only shown during the transition, so they don't react to interactions.
 */
@Composable
private fun CollapsingBrowserActions(
    actions: List<Action>,
    color: Color?,
    isAtStart: Boolean,
    transitionProgress: () -> Float,
) {
    if (actions.isEmpty()) return

    BrowserActionsColorScheme(color) {
        ActionContainer(
            actions = actions,
            onInteraction = {},
            modifier = Modifier.clearAndSetSemantics {}.collapseBrowserActions(isAtStart, transitionProgress),
        )
    }
}

@PreviewLightDark
@Composable
private fun BrowserEditToolbarPreview() {
    AcornTheme {
        BrowserEditToolbar(
            query = "http://www.mozilla.org",
            hint = "Search or enter address",
            gravity = Top,
            suggestion = null,
            editActionsStart =
                listOf(
                    SearchSelectorAction(
                        icon =
                            DrawableIcon(
                                AppCompatResources.getDrawable(
                                    LocalContext.current,
                                    iconsR.drawable.mozac_ic_search_24,
                                )!!
                            ),
                        contentDescription = StringResContentDescription(android.R.string.untitled),
                        menu = { emptyList() },
                        onClick = null,
                    )
                ),
            editActionsEnd =
                listOf(
                    ActionButtonRes(
                        drawableResId = iconsR.drawable.mozac_ic_microphone_24,
                        contentDescription = android.R.string.untitled,
                        onClick = object : BrowserToolbarEvent {},
                    ),
                    ActionButtonRes(
                        drawableResId = iconsR.drawable.mozac_ic_qr_code_24,
                        contentDescription = android.R.string.untitled,
                        onClick = object : BrowserToolbarEvent {},
                    ),
                ),
            onInteraction = {},
        )
    }
}

@Preview
@Composable
private fun BrowserEditToolbarPrivatePreview() {
    AcornTheme(
        colors = privateColorPalette,
        colorScheme = acornPrivateColorScheme(),
    ) {
        BrowserEditToolbar(
            query = "http://www.mozilla.org",
            hint = "Search or enter address",
            gravity = Top,
            suggestion = null,
            editActionsStart =
                listOf(
                    SearchSelectorAction(
                        icon =
                            DrawableIcon(
                                AppCompatResources.getDrawable(
                                    LocalContext.current,
                                    iconsR.drawable.mozac_ic_search_24,
                                )!!
                            ),
                        contentDescription = StringResContentDescription(android.R.string.untitled),
                        menu = { emptyList() },
                        onClick = null,
                    )
                ),
            editActionsEnd =
                listOf(
                    ActionButtonRes(
                        drawableResId = iconsR.drawable.mozac_ic_microphone_24,
                        contentDescription = android.R.string.untitled,
                        onClick = object : BrowserToolbarEvent {},
                    ),
                    ActionButtonRes(
                        drawableResId = iconsR.drawable.mozac_ic_qr_code_24,
                        contentDescription = android.R.string.untitled,
                        onClick = object : BrowserToolbarEvent {},
                    ),
                ),
            onInteraction = {},
        )
    }
}
