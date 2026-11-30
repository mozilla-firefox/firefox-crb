/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

package org.mozilla.fenix.shortcut

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.width
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.OutlinedTextFieldDefaults
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.testTagsAsResourceId
import androidx.compose.ui.unit.dp
import mozilla.components.compose.base.annotation.FlexibleWindowLightDarkPreview
import mozilla.components.compose.base.button.TextButton
import mozilla.components.compose.base.textfield.TextField
import org.mozilla.fenix.R
import org.mozilla.fenix.compose.Favicon
import org.mozilla.fenix.theme.FirefoxTheme

internal val CREATE_SHORTCUT_FAVICON_SIZE = 32.dp

/** Test tags for the [CreateShortcutDialog]. */
internal object CreateShortcutDialogTestTags {
    const val SHORTCUT_TEXT = "createShortcutDialog.shortcutText"
    const val ADD_BUTTON = "createShortcutDialog.addButton"
    const val CANCEL_BUTTON = "createShortcutDialog.cancelButton"
}

/**
 * Dialog for adding a shortcut to the current page on the device home screen.
 *
 * @param initialTitle The shortcut name the text field is pre-filled with.
 * @param favicon The favicon of the page, shown next to the text field.
 * @param onAddClick Invoked with the trimmed shortcut name when the add button is clicked.
 * @param onDismiss Invoked when the dialog is cancelled or dismissed.
 */
@Composable
internal fun CreateShortcutDialog(
    initialTitle: String,
    favicon: @Composable () -> Unit,
    onAddClick: (String) -> Unit,
    onDismiss: () -> Unit,
) {
    var shortcutName by rememberSaveable { mutableStateOf(initialTitle) }

    AlertDialog(
        onDismissRequest = onDismiss,
        modifier = Modifier.semantics { testTagsAsResourceId = true },
        title = {
            Text(
                text = stringResource(R.string.add_to_homescreen_title),
                style = FirefoxTheme.typography.headline5,
            )
        },
        text = {
            Row {
                Box(
                    modifier = Modifier.height(OutlinedTextFieldDefaults.MinHeight),
                    contentAlignment = Alignment.Center,
                ) {
                    favicon()
                }

                Spacer(modifier = Modifier.width(FirefoxTheme.layout.space.static100))

                TextField(
                    value = shortcutName,
                    onValueChange = { shortcutName = it },
                    placeholder = stringResource(R.string.add_to_homescreen_text_placeholder),
                    errorText = "",
                    modifier = Modifier.weight(1f).testTag(CreateShortcutDialogTestTags.SHORTCUT_TEXT),
                )
            }
        },
        confirmButton = {
            TextButton(
                text = stringResource(R.string.add_to_homescreen_add),
                onClick = { onAddClick(shortcutName.trim()) },
                modifier = Modifier.testTag(CreateShortcutDialogTestTags.ADD_BUTTON),
                enabled = shortcutName.isNotBlank(),
            )
        },
        dismissButton = {
            TextButton(
                text = stringResource(R.string.add_to_homescreen_cancel),
                onClick = onDismiss,
                modifier = Modifier.testTag(CreateShortcutDialogTestTags.CANCEL_BUTTON),
            )
        },
    )
}

@FlexibleWindowLightDarkPreview
@Composable
private fun CreateShortcutDialogPreview() {
    FirefoxTheme {
        CreateShortcutDialog(
            initialTitle = "Mozilla",
            favicon = { Favicon(url = "https://www.mozilla.org", size = CREATE_SHORTCUT_FAVICON_SIZE) },
            onAddClick = {},
            onDismiss = {},
        )
    }
}
