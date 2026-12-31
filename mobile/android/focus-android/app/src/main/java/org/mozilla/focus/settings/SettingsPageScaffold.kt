/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

package org.mozilla.focus.settings

import androidx.annotation.ColorRes
import androidx.annotation.DrawableRes
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.systemBarsPadding
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButtonDefaults
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.TopAppBarDefaults
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.colorResource
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.paneTitle
import androidx.compose.ui.semantics.semantics
import mozilla.components.compose.base.button.IconButton
import mozilla.components.ui.icons.R as iconsR
import org.mozilla.focus.R
import org.mozilla.focus.ui.theme.FocusTheme
import org.mozilla.focus.ui.theme.focusColors

internal const val MENU_ITEM_DISABLED_ALPHA = 130f / 255f

/**
 * Shows a settings page below a top app bar with its [title], the up button and the actions the page declares with
 * [PageTopBarActions].
 *
 * @param title The title of the page, also announced by accessibility services when the page is shown.
 * @param onNavigateUp Invoked when the up button is clicked.
 * @param backgroundColorResource The background color of the page.
 * @param content The page.
 */
@Composable
internal fun SettingsPageScaffold(
    title: String,
    onNavigateUp: () -> Unit,
    @ColorRes backgroundColorResource: Int = R.color.settings_background,
    content: @Composable () -> Unit,
) {
    val pageActions = remember { mutableStateOf<(@Composable RowScope.() -> Unit)?>(null) }
    FocusTheme {
        Scaffold(
            modifier = Modifier.systemBarsPadding(),
            topBar = {
                FocusTopAppBar(
                    title = title,
                    onNavigateUpClick = onNavigateUp,
                    actions = { pageActions.value?.invoke(this) },
                )
            },
        ) { paddingValues ->
            Column(
                modifier =
                    Modifier.background(colorResource(id = backgroundColorResource)).padding(paddingValues).semantics {
                        paneTitle = title
                    }
            ) {
                CompositionLocalProvider(LocalPageTopBarActions provides pageActions) { content() }
            }
        }
    }
}

/**
 * Icon action of the top app bar. Disabled icons are semi-transparent like legacy menu items.
 *
 * @param iconRes The icon to show.
 * @param contentDescription Text used by accessibility services to describe the action.
 * @param onClick Invoked when the action is clicked.
 * @param modifier Optional [Modifier] to be applied to the action.
 * @param enabled Whether the action can be clicked.
 */
@Composable
fun TopBarIconAction(
    @DrawableRes iconRes: Int,
    contentDescription: String,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    enabled: Boolean = true,
) {
    IconButton(
        onClick = onClick,
        contentDescription = contentDescription,
        modifier = modifier,
        colors =
            IconButtonDefaults.iconButtonColors(
                contentColor = focusColors.toolbarColor,
                disabledContentColor = focusColors.toolbarColor.copy(alpha = MENU_ITEM_DISABLED_ALPHA),
            ),
        enabled = enabled,
    ) {
        Icon(
            painter = painterResource(id = iconRes),
            contentDescription = null,
        )
    }
}

@Composable
private fun FocusTopAppBar(
    title: String,
    modifier: Modifier = Modifier,
    onNavigateUpClick: () -> Unit,
    actions: @Composable RowScope.() -> Unit = {},
) {
    TopAppBar(
        title = {
            Text(text = title)
        },
        modifier = modifier,
        navigationIcon = {
            IconButton(
                onClick = onNavigateUpClick,
                contentDescription = stringResource(R.string.go_back),
            ) {
                Icon(
                    painter = painterResource(id = iconsR.drawable.mozac_ic_back_24),
                    contentDescription = null,
                )
            }
        },
        actions = actions,
        colors =
            TopAppBarDefaults.topAppBarColors(
                containerColor = colorResource(R.color.settings_background),
                scrolledContainerColor = colorResource(R.color.settings_background),
                navigationIconContentColor = focusColors.toolbarColor,
                titleContentColor = focusColors.toolbarColor,
                actionIconContentColor = focusColors.toolbarColor,
            ),
    )
}
