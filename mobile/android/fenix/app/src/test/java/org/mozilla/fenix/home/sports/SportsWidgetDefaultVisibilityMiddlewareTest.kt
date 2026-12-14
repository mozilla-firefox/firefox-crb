/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

package org.mozilla.fenix.home.sports

import androidx.test.ext.junit.runners.AndroidJUnit4
import mozilla.components.support.test.middleware.CaptureActionsMiddleware
import mozilla.components.support.test.robolectric.testContext
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.mozilla.fenix.components.AppStore
import org.mozilla.fenix.components.appstate.AppAction
import org.mozilla.fenix.components.appstate.AppAction.SportsWidgetAction
import org.mozilla.fenix.components.appstate.AppState
import org.mozilla.fenix.components.appstate.sports.SportsWidgetState
import org.mozilla.fenix.utils.Settings
import org.mozilla.fenix.wallpapers.Wallpaper

@RunWith(AndroidJUnit4::class)
class SportsWidgetDefaultVisibilityMiddlewareTest {

    private val wrexhamWallpaper = Wallpaper.Gradient.copy(name = WREXHAM_HOME_WALLPAPER_NAME)
    private val captureMiddleware = CaptureActionsMiddleware<AppState, AppAction>()

    private lateinit var settings: Settings

    @Before
    fun setUp() {
        settings = Settings(testContext)
    }

    @Test
    fun `GIVEN the user should not see the widget by default WHEN the user enters a sports widget default region THEN record the eligibility and show the widget`() {
        settings.isWrexhamWidgetDefaultOn = false
        val store = createStore()

        store.dispatch(SportsWidgetAction.RegionChanged(isInDefaultOnRegion = true))

        assertTrue(store.state.sportsWidgetState.isInDefaultOnRegion)
        assertTrue(store.state.sportsWidgetState.isVisible)
        assertTrue(settings.isWrexhamWidgetDefaultOn)
        assertTrue(settings.showHomepageWrexhamWidget)
    }

    @Test
    fun `GIVEN the user should not see the widget by default WHEN the Wrexham wallpaper is set THEN record the eligibility and show the widget`() {
        settings.isWrexhamWidgetDefaultOn = false
        val store = createStore()

        store.dispatch(AppAction.WallpaperAction.UpdateCurrentWallpaper(wrexhamWallpaper))

        assertTrue(store.state.sportsWidgetState.isWrexhamWallpaperSet)
        assertTrue(store.state.sportsWidgetState.isVisible)
        assertTrue(settings.isWrexhamWidgetDefaultOn)
        assertTrue(settings.showHomepageWrexhamWidget)
    }

    @Test
    fun `GIVEN the user is in a default-on region WHEN the app starts THEN record the eligibility and show the widget`() {
        settings.isWrexhamWidgetDefaultOn = true
        val store = createStore(isInDefaultOnRegion = true)

        store.dispatch(AppAction.AppLifecycleAction.StartAction)

        assertTrue(store.state.sportsWidgetState.isInDefaultOnRegion)
        assertTrue(store.state.sportsWidgetState.isVisible)
        assertTrue(settings.isWrexhamWidgetDefaultOn)
        assertTrue(settings.showHomepageWrexhamWidget)
    }

    @Test
    fun `GIVEN the Wrexham wallpaper is set WHEN the app starts THEN record the eligibility and show the widget`() {
        val store = createStore(initialState = SportsWidgetState(isWrexhamWallpaperSet = true))

        store.dispatch(AppAction.AppLifecycleAction.StartAction)

        assertTrue(store.state.sportsWidgetState.isWrexhamWallpaperSet)
        assertTrue(store.state.sportsWidgetState.isVisible)
        assertTrue(settings.isWrexhamWidgetDefaultOn)
        assertTrue(settings.showHomepageWrexhamWidget)
    }

    @Test
    fun `GIVEN the user has hidden the widget WHEN the user becomes eligible THEN keep the widget hidden`() {
        settings.showHomepageWrexhamWidget = false
        val store = createStore()

        store.dispatch(SportsWidgetAction.RegionChanged(isInDefaultOnRegion = true))

        assertTrue(store.state.sportsWidgetState.isInDefaultOnRegion)
        assertFalse(store.state.sportsWidgetState.isVisible)
        assertTrue(settings.isWrexhamWidgetDefaultOn)
        assertFalse(settings.showHomepageWrexhamWidget)
    }

    @Test
    fun `GIVEN the user is already in a default-on region WHEN the user is still in a default-on region THEN do not dispatch the visibility again`() {
        settings.isWrexhamWidgetDefaultOn = true
        val store = createStore(isInDefaultOnRegion = true)

        store.dispatch(AppAction.AppLifecycleAction.StartAction)
        store.dispatch(SportsWidgetAction.RegionChanged(isInDefaultOnRegion = true))
        store.dispatch(AppAction.WallpaperAction.UpdateCurrentWallpaper(wrexhamWallpaper))

        captureMiddleware.assertNotDispatched(SportsWidgetAction.VisibilityChanged::class)
    }

    @Test
    fun `GIVEN the user was in a default-on region and had the Wrexham wallpaper set WHEN the user leaves the region and unsets the Wrexham wallpaper THEN keep the widget shown`() {
        settings.isWrexhamWidgetDefaultOn = true
        val store =
            createStore(
                initialState =
                    SportsWidgetState(isVisible = true, isInDefaultOnRegion = true, isWrexhamWallpaperSet = true)
            )

        store.dispatch(SportsWidgetAction.RegionChanged(isInDefaultOnRegion = false))
        store.dispatch(AppAction.WallpaperAction.UpdateCurrentWallpaper(Wallpaper.Gradient))

        assertTrue(settings.isWrexhamWidgetDefaultOn)
        assertTrue(settings.showHomepageWrexhamWidget)
        assertFalse(store.state.sportsWidgetState.isInDefaultOnRegion)
        assertFalse(store.state.sportsWidgetState.isWrexhamWallpaperSet)
        assertTrue(store.state.sportsWidgetState.isVisible)
    }

    @Test
    fun `WHEN the user is not eligible THEN do not record the eligibility or show the widget`() {
        settings.isWrexhamWidgetDefaultOn = false
        val store = createStore()

        store.dispatch(AppAction.AppLifecycleAction.StartAction)
        store.dispatch(SportsWidgetAction.RegionChanged(isInDefaultOnRegion = false))
        store.dispatch(AppAction.WallpaperAction.UpdateCurrentWallpaper(Wallpaper.Gradient))

        assertFalse(settings.isWrexhamWidgetDefaultOn)
        assertFalse(settings.showHomepageWrexhamWidget)
        assertFalse(store.state.sportsWidgetState.isInDefaultOnRegion)
        assertFalse(store.state.sportsWidgetState.isWrexhamWallpaperSet)
        assertFalse(store.state.sportsWidgetState.isVisible)
    }

    private fun createStore(
        isInDefaultOnRegion: Boolean = false,
        initialState: SportsWidgetState =
            SportsWidgetState(
                isVisible = settings.showHomepageWrexhamWidget,
                hasDismissedOnboarding = settings.hasDismissedSportsWidgetOnboarding,
                isWrexhamWallpaperSet = settings.currentWallpaperName == WREXHAM_HOME_WALLPAPER_NAME,
                isInDefaultOnRegion = isInDefaultOnRegion,
            ),
    ) =
        AppStore(
            initialState = AppState(sportsWidgetState = initialState),
            middlewares =
                listOf(
                    captureMiddleware,
                    SportsWidgetDefaultVisibilityMiddleware(settings = settings),
                ),
        )
}
