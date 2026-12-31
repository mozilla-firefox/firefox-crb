/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

package org.mozilla.focus.settings

import mozilla.components.browser.state.state.SessionState
import org.mozilla.focus.Components
import org.mozilla.focus.state.AppAction

/** Opens [url] in a new private tab, as the links of the settings pages do, and shows that tab. */
internal fun Components.openInPrivateTab(url: String) {
    val tabId =
        tabsUseCases.addTab(
            url = url,
            source = SessionState.Source.Internal.Menu,
            selectTab = true,
            private = true,
        )
    appStore.dispatch(AppAction.OpenTab(tabId))
}
