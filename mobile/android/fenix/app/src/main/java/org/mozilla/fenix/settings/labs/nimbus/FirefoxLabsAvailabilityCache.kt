/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

package org.mozilla.fenix.settings.labs.nimbus

import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import mozilla.components.service.nimbus.NimbusApi
import mozilla.components.support.base.log.logger.Logger
import org.mozilla.experiments.nimbus.EnrolledExperiment
import org.mozilla.experiments.nimbus.NimbusInterface
import org.mozilla.fenix.utils.Settings

/**
 * Synchronously readable slugs of the Firefox Labs offered to the user, for Messaging System targeting. Persisted so
 * they are known on cold start before the first refresh completes.
 *
 * @param nimbusApi The [NimbusApi] used to query the available Firefox Labs and observe updates.
 * @param settings The [Settings] in which the slugs are persisted between sessions.
 * @param scope The [CoroutineScope] in which refreshes are performed.
 */
class FirefoxLabsAvailabilityCache(
    private val nimbusApi: NimbusApi,
    private val settings: Settings,
    private val scope: CoroutineScope = CoroutineScope(Dispatchers.IO),
) : NimbusInterface.Observer {

    private val logger = Logger("FirefoxLabsAvailabilityCache")
    private val lock = Any()
    private var lastRequestedRefresh = 0
    private var lastAppliedRefresh = 0

    @Volatile
    var availableSlugs: List<String> = settings.firefoxLabsAvailableSlugs.sorted()
        private set

    /** Registers as a Nimbus observer and performs an initial [refresh]. */
    fun start() {
        nimbusApi.register(this)
        refresh()
    }

    /** Asynchronously reloads [availableSlugs] from Nimbus, keeping the previous value on failure. */
    @Suppress("TooGenericExceptionCaught")
    fun refresh() {
        val refreshId = synchronized(lock) { ++lastRequestedRefresh }
        scope.launch {
            try {
                val slugs = nimbusApi.getAvailableFirefoxLabs().await().map { it.slug }.sorted()
                synchronized(lock) {
                    // Refreshes can complete out of order; don't let an older one overwrite a newer result.
                    if (refreshId > lastAppliedRefresh) {
                        lastAppliedRefresh = refreshId
                        availableSlugs = slugs
                        settings.firefoxLabsAvailableSlugs = slugs.toSet()
                    }
                }
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                logger.error("Failed to refresh the available Firefox Labs", e)
            }
        }
    }

    override fun onUpdatesApplied(updated: List<EnrolledExperiment>) {
        refresh()
    }
}
