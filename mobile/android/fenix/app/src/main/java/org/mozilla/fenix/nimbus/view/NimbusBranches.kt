/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

package org.mozilla.fenix.nimbus.view

import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.Surface
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.tooling.preview.PreviewLightDark
import org.mozilla.experiments.nimbus.Branch
import org.mozilla.fenix.compose.list.RadioButtonListItem
import org.mozilla.fenix.theme.FirefoxTheme

/**
 * List of the branches of a Nimbus experiment.
 *
 * @param branches List of [Branch]es to display.
 * @param selectedBranch The slug of the [Branch] the user is enrolled in, or an empty string if none.
 * @param onBranchClick Invoked when the user clicks on a [Branch].
 */
@Composable
fun NimbusBranches(
    branches: List<Branch>,
    selectedBranch: String,
    onBranchClick: (Branch) -> Unit,
) {
    LazyColumn(modifier = Modifier.fillMaxSize()) {
        items(branches) { branch ->
            RadioButtonListItem(
                label = branch.slug,
                selected = branch.slug == selectedBranch,
                onClick = { onBranchClick(branch) },
            )
        }
    }
}

@Composable
@PreviewLightDark
private fun NimbusBranchesPreview() {
    FirefoxTheme {
        Surface {
            NimbusBranches(
                branches = listOf(Branch(slug = "control", ratio = 1), Branch(slug = "treatment", ratio = 1)),
                selectedBranch = "treatment",
                onBranchClick = {},
            )
        }
    }
}
