/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

package org.mozilla.fenix.components

import android.content.Context
import mozilla.components.concept.base.crash.CrashReporting
import mozilla.components.service.merino.sports.MerinoMatchesStorage
import mozilla.components.service.merino.sports.MerinoSportsProvider
import mozilla.components.service.merino.sports.MerinoSportsUpdater
import mozilla.components.service.merino.sports.MerinoSportsUseCases
import mozilla.components.service.merino.sports.dataStore
import org.mozilla.fenix.home.sports.HostOverridingWrexhamClient
import org.mozilla.fenix.utils.Settings

/**
 * Provides access to sports related components.
 *
 * @param context The application [Context].
 * @param crashReporter [CrashReporting] used for recording caught exceptions.
 * @param settings [Settings] used to read the debug mock server host.
 */
class Sports(
    private val context: Context,
    private val crashReporter: CrashReporting,
    private val settings: Settings,
) {

    val merinoSportsProvider by lazy {
        MerinoSportsProvider(
            client = lazy { HostOverridingWrexhamClient(hostProvider = { settings.wrexhamMockServerHost }) },
            crashReporter = crashReporter,
        )
    }

    val merinoMatchesStorage by lazy { MerinoMatchesStorage.dataStore(context) }

    val merinoSportsUpdater by lazy { MerinoSportsUpdater(context = context) }

    val merinoSportsUseCases by lazy { MerinoSportsUseCases() }
}
