/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

package org.mozilla.fenix.home.sports

import android.os.SystemClock
import java.time.ZoneId
import java.util.Locale
import kotlin.coroutines.cancellation.CancellationException
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.catch
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.filterNotNull
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.launch
import mozilla.components.lib.state.Middleware
import mozilla.components.lib.state.Store
import mozilla.components.service.merino.sports.MerinoMatchesStorage
import mozilla.components.service.merino.sports.MerinoSportsUpdater
import mozilla.components.service.merino.sports.MerinoSportsUseCases
import mozilla.components.support.base.log.logger.Logger
import mozilla.components.support.utils.RunWhenReadyQueue
import org.mozilla.fenix.components.appstate.AppAction
import org.mozilla.fenix.components.appstate.AppAction.SportsWidgetAction
import org.mozilla.fenix.components.appstate.AppState

private const val MILLIS_PER_SECOND = 1000L

/**
 * [Middleware] that keeps the sports widget matches up to date while the widget is enabled and visible: it refreshes
 * the matches in the background so that the stored matches are up to date whenever the homepage is shown, and polls
 * them while a match is live and the homepage is in the foreground.
 *
 * @param merinoSportsUpdater [MerinoSportsUpdater] used to schedule the background refresh of the matches.
 * @param merinoMatchesStorage [MerinoMatchesStorage] holding the latest fetched matches.
 * @param merinoSportsUseCases [MerinoSportsUseCases] used to refresh the matches.
 * @param isOnline Whether the device has internet connection.
 * @param fetchMinIntervalSeconds Minimum gap between attempted fetches, throttling in-session refreshes (refresh-button
 *   spam, Home/onResume thrash).
 * @param livePollIntervalSeconds Interval between fetches while a match is live and the homepage is in the foreground.
 * @param is24HourFormat Returns whether the device uses the 24-hour clock to display the match time.
 * @param visualCompletenessQueue [RunWhenReadyQueue] used to defer the work until the app is visually complete.
 * @param monotonicNowMs Returns the current time in milliseconds from a clock that never goes backwards. Only used to
 *   measure intervals.
 * @param zoneId Returns the [ZoneId] used to display the match date and time.
 * @param locale Returns the [Locale] used to format the match date and time.
 * @param coroutineScope [CoroutineScope] used to schedule the background refresh and read the stored matches. It must
 *   run one task at a time so that the changes are applied in the order they happen. The matches are fetched in this
 *   scope but on [fetchDispatcher].
 * @param fetchDispatcher [CoroutineDispatcher] the matches are fetched on, so that the blocking network request does
 *   not hold up the work of [coroutineScope].
 */
class SportsWidgetRefreshMiddleware(
    private val merinoSportsUpdater: Lazy<MerinoSportsUpdater>,
    private val merinoMatchesStorage: Lazy<MerinoMatchesStorage>,
    private val merinoSportsUseCases: Lazy<MerinoSportsUseCases>,
    private val isOnline: () -> Boolean,
    private val fetchMinIntervalSeconds: () -> Int,
    private val livePollIntervalSeconds: () -> Int,
    private val is24HourFormat: () -> Boolean,
    private val visualCompletenessQueue: RunWhenReadyQueue,
    private val monotonicNowMs: () -> Long = SystemClock::elapsedRealtime,
    private val zoneId: () -> ZoneId = { ZoneId.systemDefault() },
    private val locale: () -> Locale = { Locale.getDefault() },
    private val coroutineScope: CoroutineScope = CoroutineScope(Dispatchers.IO.limitedParallelism(1)),
    private val fetchDispatcher: CoroutineDispatcher = Dispatchers.IO,
) : Middleware<AppState, AppAction> {

    private val logger = Logger("SportsWidgetRefreshMiddleware")

    private var storedMatchesJob: Job? = null

    @Volatile private var fetchMatchesJob: Job? = null

    @Volatile private var lastFetchAttemptMs: Long? = null

    private var isHomepageInForeground = false

    private var livePollJob: Job? = null

    override fun invoke(
        store: Store<AppState, AppAction>,
        next: (AppAction) -> Unit,
        action: AppAction,
    ) {
        next(action)

        when (action) {
            is AppAction.AppLifecycleAction.StartAction ->
                visualCompletenessQueue.runIfReadyOrQueue { update(store, restartStoredMatches = true) }

            is SportsWidgetAction.FeatureEnabledChanged,
            is SportsWidgetAction.VisibilityChanged -> {
                update(store)
                updateLivePolling(store)
            }

            is SportsWidgetAction.MatchCardsUpdated -> updateLivePolling(store)

            is SportsWidgetAction.HomepageForegroundChanged ->
                updateLivePolling(store, homepageInForeground = action.isInForeground)

            is SportsWidgetAction.RefreshRequested,
            is SportsWidgetAction.FetchMatches -> fetchMatches(store)

            else -> Unit
        }
    }

    private fun update(store: Store<AppState, AppAction>, restartStoredMatches: Boolean = false) {
        val isActive = store.state.sportsWidgetState.let { it.isFeatureEnabled && it.isVisible }

        coroutineScope.launch {
            if (isActive) {
                observeStoredMatches(store, restart = restartStoredMatches)
                merinoSportsUpdater.value.startPeriodicWork()
            } else {
                storedMatchesJob?.cancel()
                storedMatchesJob = null
                merinoSportsUpdater.value.stopPeriodicWork()
            }
        }
    }

    /**
     * Starts polling the matches if the widget is enabled and visible, the homepage is in the foreground and a match is
     * live, and stops it otherwise.
     *
     * @param store [Store] the [SportsWidgetAction.FetchMatches] are dispatched to.
     * @param homepageInForeground Whether the homepage is in the foreground, or null if it has not changed.
     */
    private fun updateLivePolling(store: Store<AppState, AppAction>, homepageInForeground: Boolean? = null) {
        val hasLiveMatch =
            store.state.sportsWidgetState.let { state ->
                state.isFeatureEnabled &&
                    state.isVisible &&
                    state.matchCards.any { card -> card.matches.any { it.matchStatus.isLive() } }
            }

        coroutineScope.launch {
            homepageInForeground?.let { isHomepageInForeground = it }

            if (hasLiveMatch && isHomepageInForeground) {
                if (livePollJob?.isActive != true) {
                    livePollJob = coroutineScope.launch { pollLiveMatches(store) }
                }
            } else {
                livePollJob?.cancel()
                livePollJob = null
            }
        }
    }

    private suspend fun pollLiveMatches(store: Store<AppState, AppAction>) {
        while (true) {
            val intervalMs = livePollIntervalSeconds().coerceAtLeast(1) * MILLIS_PER_SECOND
            val untilNextFetchMs = lastFetchAttemptMs?.let { intervalMs - (monotonicNowMs() - it) }
            delay(untilNextFetchMs?.takeIf { it > 0 } ?: intervalMs)
            store.dispatch(SportsWidgetAction.FetchMatches)
        }
    }

    @Suppress("TooGenericExceptionCaught")
    private fun fetchMatches(store: Store<AppState, AppAction>) {
        val now = monotonicNowMs()

        when {
            !store.state.sportsWidgetState.let { it.isFeatureEnabled && it.isVisible } ||
                fetchMatchesJob?.isActive == true ||
                lastFetchAttemptMs?.let { now - it < fetchMinIntervalSeconds() * MILLIS_PER_SECOND } == true -> return

            !isOnline() -> {
                store.dispatch(SportsWidgetAction.ErrorStateChanged(SportCardErrorState.ConnectionInterrupted))
                return
            }

            else -> {
                lastFetchAttemptMs = now
                fetchMatchesJob =
                    coroutineScope.launch(fetchDispatcher) {
                        try {
                            if (merinoSportsUseCases.value.refreshMatches()) {
                                store.dispatch(SportsWidgetAction.ErrorStateChanged(null))
                            } else {
                                store.dispatch(SportsWidgetAction.ErrorStateChanged(SportCardErrorState.LoadFailed))
                            }
                        } catch (e: CancellationException) {
                            store.dispatch(SportsWidgetAction.ErrorStateChanged(SportCardErrorState.LoadFailed))
                            throw e
                        } catch (e: Exception) {
                            store.dispatch(SportsWidgetAction.ErrorStateChanged(SportCardErrorState.LoadFailed))
                            logger.error("Failed to fetch the matches", e)
                        }
                    }
            }
        }
    }

    /**
     * Observes the stored matches and dispatches them as the [MatchCard]s displayed in the sports widget.
     *
     * The stored matches are formatted again every time the app comes to the foreground, so that a change to the time
     * zone, locale or clock setting is shown.
     *
     * @param store [Store] the match cards are dispatched to.
     * @param restart Whether to restart the observation if it is already running, so that the stored matches are
     *   formatted again.
     */
    private fun observeStoredMatches(store: Store<AppState, AppAction>, restart: Boolean) {
        if (storedMatchesJob?.isActive == true && !restart) return

        storedMatchesJob?.cancel()
        storedMatchesJob = coroutineScope.launch {
            merinoMatchesStorage.value.matches
                .filterNotNull()
                .map { matches ->
                    matches.toMatchCards(zoneId = zoneId(), locale = locale(), is24HourFormat = is24HourFormat())
                }
                .distinctUntilChanged()
                .catch { e -> logger.error("Failed to read the stored matches", e) }
                .collect { matchCards -> store.dispatch(SportsWidgetAction.MatchCardsUpdated(matchCards)) }
        }
    }
}
