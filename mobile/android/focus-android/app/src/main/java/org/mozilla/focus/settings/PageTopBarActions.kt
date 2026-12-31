/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

package org.mozilla.focus.settings

import androidx.compose.foundation.layout.RowScope
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.MutableState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.staticCompositionLocalOf

/** The actions of the shown page, which the screen hosting it shows at the end of its top app bar. */
internal val LocalPageTopBarActions =
    staticCompositionLocalOf<MutableState<(@Composable RowScope.() -> Unit)?>> {
        error("PageTopBarActions used outside a host that provides LocalPageTopBarActions")
    }

/**
 * Shows [actions] at the end of the top app bar of the screen hosting the page, while the page is shown. This lets the
 * actions use the state of the page.
 */
@Composable
fun PageTopBarActions(actions: @Composable RowScope.() -> Unit) {
    val hostActions = LocalPageTopBarActions.current
    val currentActions by rememberUpdatedState(actions)
    DisposableEffect(hostActions) {
        val registered: @Composable RowScope.() -> Unit = { currentActions() }
        hostActions.value = registered
        // Another page may have replaced these actions already, for example during a transition between pages.
        onDispose {
            if (hostActions.value === registered) {
                hostActions.value = null
            }
        }
    }
}
