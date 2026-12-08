/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

package org.mozilla.fenix.nimbus.view

import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.ListItemDefaults
import androidx.compose.material3.Surface
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.tooling.preview.PreviewLightDark
import mozilla.components.ui.icons.R as iconsR
import org.mozilla.experiments.nimbus.Branch
import org.mozilla.fenix.compose.list.IconListItem
import org.mozilla.fenix.theme.FirefoxTheme

internal const val NIMBUS_BRANCH_ITEM_TEST_TAG = "nimbus.branch.item"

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
            val isSelected = branch.slug == selectedBranch

            IconListItem(
                label = branch.slug,
                modifier =
                    Modifier.testTag(NIMBUS_BRANCH_ITEM_TEST_TAG).semantics(mergeDescendants = true) {
                        selected = isSelected
                    },
                description = branch.slug,
                onClick = { onBranchClick(branch) },
                beforeIconPainter = painterResource(iconsR.drawable.mozac_ic_checkmark_24),
                beforeIconTint = if (isSelected) ListItemDefaults.colors().leadingContentColor else Color.Transparent,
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
