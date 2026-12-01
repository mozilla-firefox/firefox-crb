/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

package mozilla.components.browser.icons.compose

import android.app.Application
import androidx.compose.runtime.Composable
import androidx.compose.ui.platform.LocalContext
import mozilla.components.browser.icons.BrowserIcons

/**
 * Abstraction for providing the [BrowserIcons] instance used by [Favicon] to load icons. The [Application]
 * of an app displaying a [Favicon] must implement this interface.
 */
interface BrowserIconsProvider {
    /** Returns the [BrowserIcons] instance used to load icons. */
    fun provideBrowserIcons(): BrowserIcons
}

/** Gets the [BrowserIconsProvider] implemented by the application. */
@Composable
internal fun getBrowserIconsProvider(): BrowserIconsProvider {
    val application = LocalContext.current.applicationContext
    return checkNotNull(application as? BrowserIconsProvider) {
        "${application.javaClass.name} must implement BrowserIconsProvider to display a Favicon"
    }
}
