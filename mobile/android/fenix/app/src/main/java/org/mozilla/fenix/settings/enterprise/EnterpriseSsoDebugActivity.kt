/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

package org.mozilla.fenix.settings.enterprise

import mozilla.components.feature.enterprise.sso.debug.EnterpriseSsoDebugActivity as BaseEnterpriseSsoDebugActivity
import org.mozilla.fenix.ext.components

/** The enterprise SSO debug screen. Secret Settings opens it. */
class EnterpriseSsoDebugActivity : BaseEnterpriseSsoDebugActivity() {
    override val store
        get() = components.enterprise.store

    override val useCases
        get() = components.enterprise.useCases

    override val actionLogSink
        get() = components.enterprise.actionLogSink

    override val loginActivity = EnterpriseSsoLoginActivity::class.java
}
