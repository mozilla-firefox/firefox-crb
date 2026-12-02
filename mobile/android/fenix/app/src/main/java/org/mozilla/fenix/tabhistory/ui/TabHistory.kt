/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

package org.mozilla.fenix.tabhistory.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.input.nestedscroll.nestedScroll
import androidx.compose.ui.platform.rememberNestedScrollInteropConnection
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.tooling.preview.PreviewParameter
import kotlinx.coroutines.flow.first
import mozilla.components.compose.base.BottomSheetHandle
import mozilla.components.compose.base.annotation.FlexibleWindowPreview
import mozilla.components.compose.base.theme.ThemedValue
import mozilla.components.compose.base.theme.ThemedValueProvider
import mozilla.components.support.ktx.util.URLStringUtils
import org.mozilla.fenix.R
import org.mozilla.fenix.compose.list.FaviconListItem
import org.mozilla.fenix.tabhistory.TabHistoryItem
import org.mozilla.fenix.tabhistory.TabHistoryViewInteractor
import org.mozilla.fenix.tabhistory.fakes.FakeTabHistoryInteractor
import org.mozilla.fenix.theme.FirefoxTheme

internal const val TAB_HISTORY_LIST_TEST_TAG = "tab_history_list"
internal const val TAB_HISTORY_ITEM_TEST_TAG = "tab_history_item"

private const val BOTTOM_SHEET_HANDLE_WIDTH_PERCENT = 0.1f

/**
 * The tab history sheet, listing the pages in a tab's session history with the newest at the top. The current page is
 * highlighted and scrolled to the middle of the list when the sheet opens.
 *
 * @param items The [TabHistoryItem]s to display, ordered from the oldest to the newest.
 * @param interactor The [TabHistoryViewInteractor] that handles user interactions.
 * @param onRequestDismiss Invoked when the user asks to dismiss the sheet from its handle.
 */
@Composable
internal fun TabHistory(
    items: List<TabHistoryItem>,
    interactor: TabHistoryViewInteractor,
    onRequestDismiss: () -> Unit,
) {
    val listState = rememberLazyListState()
    ScrollToCurrentItemOnce(listState = listState, currentIndex = items.indexOfFirst { it.isSelected })

    Column(horizontalAlignment = Alignment.CenterHorizontally) {
        BottomSheetHandle(
            onRequestDismiss = onRequestDismiss,
            contentDescription = stringResource(R.string.a11y_action_label_collapse),
            modifier =
                Modifier.padding(top = FirefoxTheme.layout.space.static100)
                    .fillMaxWidth(BOTTOM_SHEET_HANDLE_WIDTH_PERCENT),
        )

        LazyColumn(
            modifier =
                Modifier.fillMaxSize()
                    .nestedScroll(rememberNestedScrollInteropConnection())
                    .testTag(TAB_HISTORY_LIST_TEST_TAG),
            state = listState,
            contentPadding = PaddingValues(top = FirefoxTheme.layout.space.static100),
            reverseLayout = true,
            horizontalAlignment = Alignment.CenterHorizontally,
        ) {
            items(items = items, key = { it.index }) { item ->
                TabHistoryListItem(item = item, onClick = { interactor.goToHistoryItem(item) })
            }
        }
    }
}

@Composable
private fun ScrollToCurrentItemOnce(listState: LazyListState, currentIndex: Int) {
    var hasScrolled by rememberSaveable { mutableStateOf(false) }

    LaunchedEffect(currentIndex) {
        if (hasScrolled || currentIndex < 0) return@LaunchedEffect

        val viewportHeight = snapshotFlow { listState.layoutInfo.viewportSize.height }.first { it > 0 }
        listState.scrollToItem(currentIndex)
        val itemHeight = listState.layoutInfo.visibleItemsInfo.firstOrNull { it.index == currentIndex }?.size ?: 0
        listState.scrollToItem(currentIndex, scrollOffset = itemHeight / 2 - viewportHeight / 2)
        hasScrolled = true
    }
}

@Composable
private fun TabHistoryListItem(item: TabHistoryItem, onClick: () -> Unit) {
    val selectedModifier =
        if (item.isSelected) {
            Modifier.background(MaterialTheme.colorScheme.primaryContainer)
        } else {
            Modifier
        }

    FaviconListItem(
        label = item.title,
        url = item.url,
        modifier =
            Modifier.width(FirefoxTheme.layout.size.containerMaxWidth)
                .testTag("$TAB_HISTORY_ITEM_TEST_TAG.${item.url}")
                .then(selectedModifier)
                .semantics(mergeDescendants = true) {
                    selected = item.isSelected
                },
        description = URLStringUtils.toLosslessDisplayUrl(item.url),
        onClick = onClick,
    )
}

private class TabHistoryPreviewParameterProvider :
    ThemedValueProvider<List<TabHistoryItem>>(
        baseValues = sequenceOf(historyItems),
        displayNames = listOf("Tab history"),
    ) {
    private companion object {
        val historyItems =
            listOf(
                TabHistoryItem(title = "Mozilla", url = "https://www.mozilla.org", index = 0, isSelected = false),
                TabHistoryItem(
                    title = "MDN Web Docs",
                    url = "https://developer.mozilla.org",
                    index = 1,
                    isSelected = true,
                ),
                TabHistoryItem(title = "Example Domain", url = "https://example.com", index = 2, isSelected = false),
            )
    }
}

@FlexibleWindowPreview
@Composable
private fun TabHistoryPreview(
    @PreviewParameter(TabHistoryPreviewParameterProvider::class) items: ThemedValue<List<TabHistoryItem>>
) {
    FirefoxTheme(items.theme) {
        Surface {
            TabHistory(
                items = items.value,
                interactor = FakeTabHistoryInteractor(),
                onRequestDismiss = {},
            )
        }
    }
}
