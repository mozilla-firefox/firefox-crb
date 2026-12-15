/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

package mozilla.components.concept.settings

/** HTTPS-Only mode: Connections will be upgraded to HTTPS. */
enum class HttpsOnlyMode {
    /** HTTPS-Only Mode disabled: Allow all insecure connections. */
    DISABLED,

    /**
     * HTTPS-Only Mode enabled only in private tabs: Allow insecure connections in normal browsing, but only HTTPS in
     * private browsing.
     */
    ENABLED_PRIVATE_ONLY,

    /** HTTPS-Only Mode enabled: Only allow HTTPS connections. */
    ENABLED,
}
