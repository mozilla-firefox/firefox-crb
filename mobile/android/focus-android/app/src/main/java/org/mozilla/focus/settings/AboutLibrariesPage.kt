/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

package org.mozilla.focus.settings

import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.testTagsAsResourceId
import mozilla.components.support.license.LibrariesList
import mozilla.components.support.license.LicenseData
import org.mozilla.focus.R

/** Settings page listing the software licenses used within the app, showing a license's content when clicked. */
@Composable
fun AboutLibrariesPage() {
    LibrariesList(
        licenseData =
            LicenseData(
                licenses = R.raw.third_party_licenses,
                metadata = R.raw.third_party_license_metadata,
            ),
        modifier = Modifier.testTag(AboutLibrariesTestTags.LIST).semantics { testTagsAsResourceId = true },
    )
}

internal object AboutLibrariesTestTags {
    const val LIST = "about.libraries.list"
}
