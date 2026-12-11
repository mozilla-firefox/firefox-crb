/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

package org.mozilla.fenix.home.sports

import androidx.test.ext.junit.runners.AndroidJUnit4
import kotlin.test.assertFalse
import kotlin.test.assertTrue
import kotlinx.coroutines.test.StandardTestDispatcher
import kotlinx.coroutines.test.runTest
import mozilla.components.browser.state.action.SearchAction
import mozilla.components.browser.state.search.RegionState
import mozilla.components.browser.state.state.BrowserState
import mozilla.components.browser.state.state.SearchState
import mozilla.components.browser.state.store.BrowserStore
import org.junit.Test
import org.junit.runner.RunWith
import org.mozilla.fenix.components.AppStore
import org.mozilla.fenix.components.appstate.AppState
import org.mozilla.fenix.components.appstate.sports.SportsWidgetState

@RunWith(AndroidJUnit4::class)
class SportsWidgetBindingTest {

    private val testDispatcher = StandardTestDispatcher()

    @Test
    fun `WHEN the user enters the onboarding region for the sports widget THEN set isInOnboardingRegion to true in the app store`() =
        runTest(testDispatcher) {
            val browserStore = createBrowserStore(currentRegion = "US")

            val appStore =
                AppStore(initialState = AppState(sportsWidgetState = SportsWidgetState(isInOnboardingRegion = false)))

            val feature =
                createBinding(
                    browserStore = browserStore,
                    appStore = appStore,
                )

            feature.start()
            testDispatcher.scheduler.advanceUntilIdle()

            assertFalse(appStore.state.sportsWidgetState.isInOnboardingRegion)

            browserStore.dispatch(
                SearchAction.SetRegionAction(
                    regionState =
                        RegionState(
                            home = "US",
                            current = "GB",
                        )
                )
            )
            testDispatcher.scheduler.advanceUntilIdle()

            assertTrue(appStore.state.sportsWidgetState.isInOnboardingRegion)

            feature.stop()
        }

    @Test
    fun `WHEN the user leaves the onboarding region for the sports widget THEN set isInOnboardingRegion to false in the app store`() =
        runTest(testDispatcher) {
            val browserStore = createBrowserStore(currentRegion = "GB")

            val appStore =
                AppStore(initialState = AppState(sportsWidgetState = SportsWidgetState(isInOnboardingRegion = true)))

            val feature =
                createBinding(
                    browserStore = browserStore,
                    appStore = appStore,
                )

            feature.start()
            testDispatcher.scheduler.advanceUntilIdle()

            assertTrue(appStore.state.sportsWidgetState.isInOnboardingRegion)

            browserStore.dispatch(
                SearchAction.SetRegionAction(
                    regionState =
                        RegionState(
                            home = "US",
                            current = "US",
                        )
                )
            )
            testDispatcher.scheduler.advanceUntilIdle()

            assertFalse(appStore.state.sportsWidgetState.isInOnboardingRegion)

            feature.stop()
        }

    @Test
    fun `WHEN the binding is stopped THEN region changes are ignored`() =
        runTest(testDispatcher) {
            val browserStore = createBrowserStore(currentRegion = "GB")

            val appStore =
                AppStore(initialState = AppState(sportsWidgetState = SportsWidgetState(isInOnboardingRegion = true)))

            val feature =
                createBinding(
                    browserStore = browserStore,
                    appStore = appStore,
                )

            feature.start()
            testDispatcher.scheduler.advanceUntilIdle()

            feature.stop()
            browserStore.dispatch(SearchAction.SetRegionAction(RegionState(home = "US", current = "US")))

            testDispatcher.scheduler.advanceUntilIdle()

            assertTrue(appStore.state.sportsWidgetState.isInOnboardingRegion)
        }

    private fun createBrowserStore(
        homeRegion: String = "US",
        currentRegion: String = "US",
    ) =
        BrowserStore(
            initialState =
                BrowserState(
                    search =
                        SearchState(
                            region =
                                RegionState(
                                    home = homeRegion,
                                    current = currentRegion,
                                )
                        )
                )
        )

    private fun createBinding(
        browserStore: BrowserStore,
        appStore: AppStore,
    ) =
        SportsWidgetBinding(
            browserStore = browserStore,
            appStore = appStore,
            mainDispatcher = testDispatcher,
        )
}
