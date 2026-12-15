/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

package mozilla.components.concept.settings

/** DoH Settings Mode */
enum class DohSettingsMode {
    /** DoH setting is set to "Default", corresponds to TRR_MODE_OFF (0) from GeckoView. */
    DEFAULT,

    /** DoH setting is set to "Increased", corresponds to TRR_MODE_FIRST (2) from GeckoView. */
    INCREASED,

    /** DoH setting is set to "Max", corresponds to TRR_MODE_ONLY (3) from GeckoView. */
    MAX,

    /** DoH is disabled, corresponds to TRR_MODE_DISABLED (5) from GeckoView. */
    OFF,
}
