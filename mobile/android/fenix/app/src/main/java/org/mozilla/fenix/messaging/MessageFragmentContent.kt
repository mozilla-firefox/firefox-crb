/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

package org.mozilla.fenix.messaging

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import mozilla.components.compose.base.button.FilledButton
import mozilla.components.service.nimbus.messaging.HomescreenCardContent
import org.mozilla.fenix.theme.FirefoxTheme

/**
 * The content of a fragment that shows a message: the title, the text, and a primary button.
 *
 * @param content The content of the message to show.
 * @param onPrimaryButtonClicked Executes when the primary button is clicked.
 * @param modifier The [Modifier] of the content.
 */
@Composable
internal fun MessageFragmentContent(
    content: HomescreenCardContent,
    onPrimaryButtonClicked: () -> Unit,
    modifier: Modifier = Modifier,
) {
    Column(
        modifier = modifier.fillMaxWidth().padding(FirefoxTheme.layout.space.static200),
        verticalArrangement = Arrangement.spacedBy(FirefoxTheme.layout.space.static200),
    ) {
        content.title?.let { Text(text = it, style = FirefoxTheme.typography.headline6) }

        Text(text = content.text, style = FirefoxTheme.typography.body1)

        content.buttonLabel?.let {
            FilledButton(
                text = it,
                modifier = Modifier.fillMaxWidth(),
                onClick = onPrimaryButtonClicked,
            )
        }
    }
}
