/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

package org.mozilla.fenix.components

import android.content.Context
import mozilla.appservices.merino.WrexhamClient
import mozilla.appservices.merino.WrexhamConfig
import mozilla.components.concept.base.crash.CrashReporting
import mozilla.components.service.merino.sports.GlobalMerinoSportsDependencyProvider
import mozilla.components.service.merino.sports.MerinoMatchesStorage
import mozilla.components.service.merino.sports.MerinoSportsProvider
import mozilla.components.service.merino.sports.MerinoSportsUpdater
import mozilla.components.service.merino.sports.MerinoSportsUseCases
import mozilla.components.service.merino.sports.dataStore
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

    val merinoSportsProvider by lazy { createMerinoSportsProvider() }

    val merinoMatchesStorage by lazy { MerinoMatchesStorage.dataStore(context) }

    val merinoSportsUpdater by lazy { MerinoSportsUpdater(context = context) }

    val merinoSportsUseCases by lazy { MerinoSportsUseCases() }

    /**
     * Makes the matches be fetched from the current mock server host, so that a change to it applies without
     * restarting the app.
     */
    fun applyMockServerHost() {
        GlobalMerinoSportsDependencyProvider.initialize(
            provider = lazy { createMerinoSportsProvider() },
            storage = lazy { merinoMatchesStorage },
            useCases = lazy { merinoSportsUseCases },
        )
    }

    private fun createMerinoSportsProvider() =
        MerinoSportsProvider(
            client = lazy {
                WrexhamClient(WrexhamConfig(baseHost = settings.wrexhamMockServerHost.ifBlank { null }))
            },
            crashReporter = crashReporter,
        )
}
