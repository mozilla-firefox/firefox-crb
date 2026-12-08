/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

package org.mozilla.fenix.settings.logins.ui

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TopAppBar
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.CollectionInfo
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.collectionInfo
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.testTag
import androidx.compose.ui.semantics.testTagsAsResourceId
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.tooling.preview.PreviewLightDark
import androidx.compose.ui.tooling.preview.PreviewParameter
import androidx.compose.ui.unit.dp
import androidx.navigation.NavHostController
import androidx.navigation.compose.NavHost
import androidx.navigation.compose.composable
import androidx.navigation.compose.rememberNavController
import kotlinx.coroutines.flow.map
import mozilla.components.compose.base.LinkText
import mozilla.components.compose.base.LinkTextState
import mozilla.components.compose.base.SelectableChip
import mozilla.components.compose.base.annotation.FlexibleWindowPreview
import mozilla.components.compose.base.button.IconButton
import mozilla.components.compose.base.menu.DropdownMenu
import mozilla.components.compose.base.menu.MenuItem
import mozilla.components.compose.base.text.Text
import mozilla.components.compose.base.textfield.TextField
import mozilla.components.compose.base.theme.PreviewThemeProvider
import mozilla.components.compose.base.theme.Theme
import mozilla.components.support.ktx.kotlin.trimmed
import mozilla.components.ui.icons.R as iconsR
import org.mozilla.fenix.R
import org.mozilla.fenix.compose.list.IconListItem
import org.mozilla.fenix.compose.list.SelectableFaviconListItem
import org.mozilla.fenix.settings.biometric.ui.SecureScreen
import org.mozilla.fenix.settings.logins.ui.LoginsSortOrder.Alphabetical.isGuidToDelete
import org.mozilla.fenix.theme.FirefoxTheme

/**
 * The UI host for the Saved Logins list screen and related sub screens.
 *
 * @param buildStore A builder function to construct a [LoginsStore] using the NavController that's local to the nav
 *   graph for the Logins view hierarchy.
 * @param exitLogins A callback invoked when the user indicates to exit the secure screen.
 * @param startDestination the screen on which to initialize [SavedLoginsScreen] with.
 */
@Composable
internal fun SavedLoginsScreen(
    buildStore: (NavHostController) -> LoginsStore,
    exitLogins: () -> Unit = {},
    startDestination: String = LoginsDestinations.LIST,
) {
    val navController = rememberNavController()
    val store = remember { buildStore(navController) }

    SecureScreen(
        title = stringResource(R.string.logins_biometric_prompt_message_2),
        onExit = exitLogins,
    ) {
        NavHost(
            navController = navController,
            startDestination = startDestination,
        ) {
            composable(route = LoginsDestinations.LIST) {
                BackHandler { store.dispatch(LoginsListBackClicked) }
                LoginsList(store = store)
            }
            composable(route = LoginsDestinations.ADD_LOGIN) {
                BackHandler { store.dispatch(AddLoginBackClicked) }
                AddLoginScreen(store = store)
            }
            composable(route = LoginsDestinations.EDIT_LOGIN) {
                BackHandler { store.dispatch(EditLoginBackClicked) }
                EditLoginScreen(store = store)
            }
            composable(route = LoginsDestinations.LOGIN_DETAILS) {
                BackHandler { store.dispatch(LoginsDetailBackClicked) }
                LoginDetailsScreen(store = store)
            }
        }
    }
}

internal object LoginsDestinations {
    const val LIST = "list"
    const val ADD_LOGIN = "add login"
    const val EDIT_LOGIN = "edit login"
    const val LOGIN_DETAILS = "login details"
}

@Composable
private fun LoginsList(store: LoginsStore) {
    val state by store.stateFlow.collectAsState()

    LaunchedEffect(Unit) {
        store.dispatch(LoginsListAppeared)
    }

    Scaffold(
        topBar = {
            LoginsListTopBar(
                store = store,
                text = state.searchText ?: "",
            )
        },
        contentWindowInsets = WindowInsets(0.dp),
        modifier = Modifier.semantics { testTagsAsResourceId = true },
    ) { paddingValues ->
        if (state.searchText.isNullOrEmpty() && state.loginItems.isEmpty()) {
            EmptyList(dispatcher = store::dispatch, paddingValues = paddingValues)
            return@Scaffold
        }

        Column(
            modifier = Modifier.padding(paddingValues).fillMaxSize(),
            horizontalAlignment = Alignment.CenterHorizontally,
        ) {
            if (state.isListSectionsEnabled) {
                SingleSelectChipRow(
                    options = loginsSortOrderOptions,
                    selectedOption = state.sortOrder,
                    label = { stringResource(it.labelRes) },
                    modifier =
                        Modifier.width(FirefoxTheme.layout.size.containerMaxWidth).semantics {
                            testTag = LoginsTestingTags.SAVED_LOGINS_SORT_CHIPS
                        },
                    onOptionSelected = { store.dispatch(it.sortAction) },
                )
            }

            LoginsSectionedList(
                state = state,
                onLoginClicked = { store.dispatch(LoginClicked(it)) },
                modifier = Modifier.width(FirefoxTheme.layout.size.containerMaxWidth).weight(1f, false),
            )

            AddPasswordItem(
                modifier = Modifier.width(FirefoxTheme.layout.size.containerMaxWidth),
                onAddPasswordClicked = { store.dispatch(AddLoginAction.InitAdd) },
            )
        }
    }
}

@Composable
private fun LoginsSectionedList(
    state: LoginsState,
    onLoginClicked: (LoginItem) -> Unit,
    modifier: Modifier = Modifier,
) {
    val sections =
        remember(state.loginItems, state.sortOrder, state.isListSectionsEnabled) {
            if (state.isListSectionsEnabled) {
                state.loginItems.toSections(state.sortOrder)
            } else {
                listOf(LoginsListSection(header = null, items = state.loginItems))
            }
        }

    val listState = rememberLazyListState()
    LaunchedEffect(state.sortOrder) { listState.scrollToItem(0) }

    LazyColumn(
        state = listState,
        modifier =
            modifier.semantics {
                testTag = LoginsTestingTags.SAVED_LOGINS_LIST
                collectionInfo = CollectionInfo(rowCount = state.loginItems.size, columnCount = 1)
            },
    ) {
        sections.forEach { section ->
            section.header?.let { header ->
                stickyHeader(key = "header:$header", contentType = header::class) {
                    ListSectionHeader(text = header.text())
                }
            }

            items(items = section.items, key = { it.guid }) { item ->
                if (state.isGuidToDelete(item.guid)) {
                    return@items
                }

                SelectableFaviconListItem(
                    label = item.url.trimmed(),
                    url = item.url,
                    isSelected = false,
                    onClick = { onLoginClicked(item) },
                    description = item.username.trimmed(),
                    modifier =
                        Modifier.semantics {
                            testTag = LoginsTestingTags.SAVED_LOGINS_LIST_ITEM + ".${item.url.trimmed()}"
                        },
                )
            }
        }
    }
}

@Composable
private fun AddPasswordItem(
    modifier: Modifier = Modifier,
    onAddPasswordClicked: () -> Unit,
) {
    IconListItem(
        label = stringResource(R.string.preferences_logins_add_login_2),
        modifier = modifier,
        beforeIconPainter = painterResource(iconsR.drawable.mozac_ic_plus_24),
        description = stringResource(R.string.saved_logins_add_new_login_button_content_description),
        onClick = { onAddPasswordClicked() },
    )
}

@Composable
@Suppress("MaxLineLength")
private fun EmptyList(
    dispatcher: (LoginsAction) -> Unit,
    paddingValues: PaddingValues,
    modifier: Modifier = Modifier,
) {
    Box(
        modifier = modifier.padding(paddingValues).fillMaxSize(),
        contentAlignment = Alignment.TopCenter,
    ) {
        Column(
            modifier = Modifier.padding(16.dp).width(FirefoxTheme.layout.size.containerMaxWidth),
            horizontalAlignment = Alignment.Start,
            verticalArrangement = Arrangement.spacedBy(16.dp),
        ) {
            Text(
                text =
                    String.format(
                        stringResource(R.string.preferences_passwords_saved_logins_description_empty_text_2),
                        stringResource(R.string.app_name),
                    ),
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                style = FirefoxTheme.typography.body2,
            )

            LinkText(
                text = stringResource(R.string.preferences_passwords_saved_logins_description_empty_learn_more_link_2),
                linkTextStates =
                    listOf(
                        LinkTextState(
                            text =
                                stringResource(
                                    R.string.preferences_passwords_saved_logins_description_empty_learn_more_link_2
                                ),
                            url = "",
                            onClick = { dispatcher(LearnMoreAboutSync) },
                        )
                    ),
                linkTextDecoration = TextDecoration.Underline,
            )

            AddPasswordItem(onAddPasswordClicked = { dispatcher(AddLoginAction.InitAdd) })
        }
    }
}

@Composable
@Suppress("LongMethod", "CognitiveComplexMethod")
private fun LoginsListTopBar(
    store: LoginsStore,
    text: String,
) {
    var showMenu by remember { mutableStateOf(false) }
    var searchActive by remember { mutableStateOf(false) }

    TopAppBar(
        windowInsets =
            WindowInsets(
                top = 0.dp,
                bottom = 0.dp,
            ),
        title = {
            if (!searchActive) {
                Text(
                    text = stringResource(R.string.preferences_passwords_saved_logins_2),
                    style = FirefoxTheme.typography.headline5,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
            } else {
                SearchBar(text, store)
            }
        },
        navigationIcon = {
            IconButton(
                onClick = {
                    if (!searchActive) {
                        store.dispatch(LoginsListBackClicked)
                    } else {
                        searchActive = false
                    }
                },
                contentDescription = stringResource(R.string.logins_navigate_back_button_content_description),
            ) {
                Icon(
                    painter = painterResource(iconsR.drawable.mozac_ic_back_24),
                    contentDescription = null,
                )
            }
        },
        actions = {
            if (searchActive) return@TopAppBar

            IconButton(
                onClick = { searchActive = true },
                contentDescription = stringResource(R.string.preferences_passwords_saved_logins_search_2),
            ) {
                Icon(
                    painter = painterResource(iconsR.drawable.mozac_ic_search_24),
                    contentDescription = null,
                )
            }

            if (!store.state.isListSectionsEnabled) {
                Box {
                    IconButton(
                        onClick = {
                            showMenu = true
                        },
                        contentDescription =
                            stringResource(R.string.saved_logins_menu_dropdown_chevron_icon_content_description_2),
                    ) {
                        Icon(
                            painter = painterResource(iconsR.drawable.mozac_ic_sort_24),
                            contentDescription = null,
                        )
                    }

                    LoginListSortMenu(
                        showMenu = showMenu,
                        onDismissRequest = {
                            showMenu = false
                        },
                        store = store,
                    )
                }
            }

            if (store.state.showPasswordsImport) {
                Box {
                    IconButton(
                        onClick = { store.dispatch(ImportPasswordsOverflowMenuClicked) },
                        contentDescription = stringResource(R.string.passwords_import_menu_button),
                    ) {
                        Icon(
                            painter = painterResource(iconsR.drawable.mozac_ic_more_vertical_round_24),
                            contentDescription = null,
                            tint = MaterialTheme.colorScheme.onSurface,
                        )
                    }

                    ImportPasswordsOverflowMenu(store)
                }
            }
        },
    )
}

@Composable
private fun SearchBar(
    text: String,
    store: LoginsStore,
    keyboardOptions: KeyboardOptions = KeyboardOptions.Default,
    keyboardActions: KeyboardActions = KeyboardActions.Default,
) {
    val focusRequester = remember { FocusRequester() }
    SideEffect {
        focusRequester.requestFocus()
    }

    TextField(
        value = text,
        placeholder = stringResource(R.string.preferences_passwords_saved_logins_search_2),
        onValueChange = {
            store.dispatch(SearchLogins(searchText = it, loginItems = store.state.loginItems))
        },
        errorText = "",
        modifier =
            Modifier.semantics {
                    testTag = LoginsTestingTags.SAVED_LOGINS_PASSWORD_SEARCH_FIELD
                }
                .fillMaxWidth()
                .focusRequester(focusRequester),
        trailingIcon = {
            if (text.isNotBlank()) {
                IconButton(
                    onClick = {
                        store.dispatch(
                            SearchLogins(
                                searchText = "",
                                loginItems = store.state.loginItems,
                            )
                        )
                    },
                    contentDescription =
                        stringResource(R.string.saved_logins_clear_search_text_button_content_description),
                ) {
                    Icon(
                        painter = painterResource(iconsR.drawable.mozac_ic_cross_24),
                        contentDescription = null,
                    )
                }
            }
        },
        keyboardOptions = keyboardOptions,
        keyboardActions = keyboardActions,
    )
}

@Composable
private fun LoginListSortMenu(
    showMenu: Boolean,
    onDismissRequest: () -> Unit,
    store: LoginsStore,
) {
    val sortOrder by remember {
        store.stateFlow.map { store.state.sortOrder }
    }
        .collectAsState(store.state.sortOrder)
    DropdownMenu(
        menuItems =
            listOf(
                MenuItem.CheckableItem(
                    text = Text.Resource(R.string.saved_logins_sort_strategy_alphabetically),
                    onClick = { store.dispatch(LoginsListSortMenuAction.OrderByNameClicked) },
                    isChecked = sortOrder == LoginsSortOrder.Alphabetical,
                ),
                MenuItem.CheckableItem(
                    text = Text.Resource(R.string.saved_logins_sort_strategy_last_used),
                    onClick = { store.dispatch(LoginsListSortMenuAction.OrderByLastUsedClicked) },
                    isChecked = sortOrder == LoginsSortOrder.LastUsed,
                ),
            ),
        expanded = showMenu,
        onDismissRequest = onDismissRequest,
    )
}

private val loginsSortOrderOptions =
    listOf(
        LoginsSortOrder.Alphabetical,
        LoginsSortOrder.LastUsed,
        LoginsSortOrder.RecentlyAdded,
        LoginsSortOrder.MostUsed,
    )

private val LoginsSortOrder.labelRes: Int
    get() =
        when (this) {
            LoginsSortOrder.Alphabetical -> R.string.saved_logins_sort_strategy_alphabetically
            LoginsSortOrder.LastUsed -> R.string.saved_logins_sort_strategy_last_used
            LoginsSortOrder.RecentlyAdded -> R.string.saved_logins_sort_strategy_recently_added
            LoginsSortOrder.MostUsed -> R.string.saved_logins_sort_strategy_most_used
        }

private val LoginsSortOrder.sortAction: LoginsListSortMenuAction
    get() =
        when (this) {
            LoginsSortOrder.Alphabetical -> LoginsListSortMenuAction.OrderByNameClicked
            LoginsSortOrder.LastUsed -> LoginsListSortMenuAction.OrderByLastUsedClicked
            LoginsSortOrder.RecentlyAdded -> LoginsListSortMenuAction.OrderByRecentlyAddedClicked
            LoginsSortOrder.MostUsed -> LoginsListSortMenuAction.OrderByMostUsedClicked
        }

@Composable
private fun LoginsSectionHeader.text(): String =
    when (this) {
        is LoginsSectionHeader.Letter -> letter
        is LoginsSectionHeader.TimePeriod -> stringResource(period.stringRes)
    }

/**
 * A horizontally scrollable row of chips where exactly one option is selected at a time.
 *
 * @param options The options to display, in order.
 * @param selectedOption The option that is currently selected.
 * @param label Provides the text displayed for an option.
 * @param modifier [Modifier] to be applied to the row.
 * @param contentPadding Padding around the chips, inside the scrollable area.
 * @param onOptionSelected Invoked when an option is clicked.
 */
@Composable
private fun <T> SingleSelectChipRow(
    options: List<T>,
    selectedOption: T,
    label: @Composable (T) -> String,
    modifier: Modifier = Modifier,
    contentPadding: PaddingValues =
        PaddingValues(
            horizontal = FirefoxTheme.layout.space.static200,
            vertical = FirefoxTheme.layout.space.static100,
        ),
    onOptionSelected: (T) -> Unit,
) {
    LazyRow(
        modifier = modifier.selectableGroup(),
        contentPadding = contentPadding,
        horizontalArrangement = Arrangement.spacedBy(FirefoxTheme.layout.space.static100),
    ) {
        items(options) { option ->
            val selected = option == selectedOption
            SelectableChip(
                text = label(option),
                selected = selected,
                modifier = Modifier.semantics { role = Role.RadioButton },
                onClick = { onOptionSelected(option) },
            )
        }
    }
}

/**
 * A header labelling a section of a list. It has an opaque background so it can be used as a sticky header.
 *
 * @param text The header text.
 * @param modifier [Modifier] to be applied to the header.
 * @param backgroundColor The color behind the header text.
 */
@Composable
private fun ListSectionHeader(
    text: String,
    modifier: Modifier = Modifier,
    backgroundColor: Color = MaterialTheme.colorScheme.surface,
) {
    Text(
        text = text,
        modifier =
            modifier
                .fillMaxWidth()
                .background(backgroundColor)
                .padding(
                    horizontal = FirefoxTheme.layout.space.static200,
                    vertical = FirefoxTheme.layout.space.static100,
                )
                .semantics { heading() },
        color = MaterialTheme.colorScheme.primary,
        style = FirefoxTheme.typography.headline8,
    )
}

@Composable
private fun ImportPasswordsOverflowMenu(store: LoginsStore) {
    val showMenu by remember {
        store.stateFlow.map { store.state.importPasswordsMenuShown }
    }
        .collectAsState(initial = store.state.importPasswordsMenuShown)

    val menuItems =
        listOf(
            MenuItem.TextItem(
                text = Text.Resource(R.string.passwords_import_menu_button),
                onClick = { store.dispatch(ImportAction.ImportFileClicked) },
            )
        )

    DropdownMenu(
        menuItems = menuItems,
        expanded = showMenu,
        onDismissRequest = { store.dispatch(ImportPasswordsOverflowMenuDismissed) },
    )
}

private const val LOGINS_LIST_SIZE = 15
private const val PREVIEW_DAY_IN_MILLIS = 24 * 60 * 60 * 1000L
private val PREVIEW_SITES = listOf("amazon", "bank", "github", "mozilla", "reddit")

private fun previewLoginItems(now: Long = System.currentTimeMillis()) =
    List(LOGINS_LIST_SIZE) {
        LoginItem(
            guid = "$it",
            url = "https://www.${PREVIEW_SITES[it % PREVIEW_SITES.size]}$it.com",
            username = "username $it",
            password = "password $it",
            timeLastUsed = now - it * PREVIEW_DAY_IN_MILLIS * it,
            timeCreated = now - it * PREVIEW_DAY_IN_MILLIS * 2,
            timesUsed = (LOGINS_LIST_SIZE - it).toLong(),
        )
    }

private fun createStore(isListSectionsEnabled: Boolean = false) =
    LoginsStore(
        initialState =
            LoginsState.default.copy(
                loginItems = previewLoginItems().sortedWith(loginsByDisplayHostComparator),
                searchText = "",
                isListSectionsEnabled = isListSectionsEnabled,
            )
    )

@FlexibleWindowPreview
@Composable
private fun LoginsListScreenPreview(@PreviewParameter(PreviewThemeProvider::class) theme: Theme) {
    FirefoxTheme(theme) {
        LoginsList(store = createStore())
    }
}

@FlexibleWindowPreview
@Composable
private fun SectionedLoginsListScreenPreview(@PreviewParameter(PreviewThemeProvider::class) theme: Theme) {
    FirefoxTheme(theme) {
        LoginsList(store = createStore(isListSectionsEnabled = true))
    }
}

@PreviewLightDark
@Composable
private fun SingleSelectChipRowPreview() {
    FirefoxTheme {
        Surface {
            SingleSelectChipRow(
                options = listOf("One", "Two", "Three"),
                selectedOption = "Two",
                label = { it },
                onOptionSelected = {},
            )
        }
    }
}

@PreviewLightDark
@Composable
private fun ListSectionHeaderPreview() {
    FirefoxTheme {
        Surface {
            ListSectionHeader(text = "A")
        }
    }
}

@FlexibleWindowPreview
@Composable
private fun EmptyLoginsListScreenPreview(@PreviewParameter(PreviewThemeProvider::class) theme: Theme) {
    FirefoxTheme(theme) {
        LoginsList(store = LoginsStore())
    }
}
