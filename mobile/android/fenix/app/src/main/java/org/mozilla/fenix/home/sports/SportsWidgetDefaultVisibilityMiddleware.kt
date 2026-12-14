/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

package org.mozilla.fenix.home.sports

import mozilla.components.lib.state.Middleware
import mozilla.components.lib.state.Store
import org.mozilla.fenix.components.appstate.AppAction
import org.mozilla.fenix.components.appstate.AppAction.SportsWidgetAction
import org.mozilla.fenix.components.appstate.AppState
import org.mozilla.fenix.utils.Settings

/**
 * [Middleware] that records when the user becomes eligible for the sports widget to be on by default.
 *
 * @param settings [Settings] used to record the eligibility and read whether the widget should be shown.
 */
class SportsWidgetDefaultVisibilityMiddleware(private val settings: Settings) : Middleware<AppState, AppAction> {

    override fun invoke(
        store: Store<AppState, AppAction>,
        next: (AppAction) -> Unit,
        action: AppAction,
    ) {
        next(action)

        when (action) {
            is AppAction.AppLifecycleAction.StartAction,
            is SportsWidgetAction.RegionChanged,
            is AppAction.WallpaperAction.UpdateCurrentWallpaper -> updateEligibility(store)

            else -> Unit
        }
    }

    private fun updateEligibility(store: Store<AppState, AppAction>) {
        val state = store.state.sportsWidgetState

        if (state.shouldShowByDefault && !settings.isWrexhamWidgetDefaultOn) {
            settings.isWrexhamWidgetDefaultOn = true
            store.dispatch(SportsWidgetAction.VisibilityChanged(isVisible = settings.showHomepageWrexhamWidget))
        }
    }
}
