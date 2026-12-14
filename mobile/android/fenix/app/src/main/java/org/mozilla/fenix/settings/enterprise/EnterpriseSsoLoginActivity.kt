/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

package org.mozilla.fenix.settings.enterprise

import mozilla.components.feature.enterprise.sso.EnterpriseSsoLoginActivity as BaseEnterpriseSsoLoginActivity
import org.mozilla.fenix.ext.components

/** Shows the enterprise console login pages for [EnterpriseSsoDebugActivity]. */
class EnterpriseSsoLoginActivity : BaseEnterpriseSsoLoginActivity() {
    override val engine
        get() = components.core.engine

    override val store
        get() = components.enterprise.store

    override val useCases
        get() = components.enterprise.useCases

    override val callbackFeature
        get() = components.enterprise.callbackFeature
}
