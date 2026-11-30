/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

package org.mozilla.fenix.lifecycle

import androidx.appcompat.app.AppCompatDelegate.MODE_NIGHT_FOLLOW_SYSTEM
import androidx.appcompat.app.AppCompatDelegate.MODE_NIGHT_NO
import androidx.appcompat.app.AppCompatDelegate.MODE_NIGHT_YES
import kotlinx.coroutines.test.StandardTestDispatcher
import kotlinx.coroutines.test.runTest
import mozilla.components.support.test.robolectric.testContext
import org.junit.Assert.assertEquals
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.mozilla.fenix.components.AppStore
import org.mozilla.fenix.components.appstate.AppAction.PowerSavingModeAction
import org.mozilla.fenix.components.appstate.AppState
import org.mozilla.fenix.utils.Settings
import org.robolectric.RobolectricTestRunner

@RunWith(RobolectricTestRunner::class)
class PowerSavingModeThemeFeatureTest {

    private val testDispatcher = StandardTestDispatcher()

    private lateinit var settings: Settings

    private var nightMode = MODE_NIGHT_NO
    private var setNightModeCount = 0

    @Before
    fun setUp() {
        settings = Settings(testContext)
    }

    private fun feature(appStore: AppStore) =
        PowerSavingModeThemeFeature(
            appStore = appStore,
            settings = settings,
            getNightMode = { nightMode },
            setNightMode = {
                nightMode = it
                setNightModeCount++
            },
            mainDispatcher = testDispatcher,
        )

    @Test
    fun `GIVEN the light theme is selected WHEN Power Saving Mode turns on THEN a dark theme is forced`() =
        runTest(testDispatcher) {
            settings.shouldUseLightTheme = true
            val appStore = AppStore()
            feature(appStore).start()
            testDispatcher.scheduler.advanceUntilIdle()

            appStore.dispatch(PowerSavingModeAction.Changed(isActive = true))
            testDispatcher.scheduler.advanceUntilIdle()

            assertEquals(MODE_NIGHT_YES, nightMode)
            assertEquals(1, setNightModeCount)
        }

    @Test
    fun `GIVEN a dark theme is forced over the light theme WHEN Power Saving Mode turns off THEN the light theme is restored`() =
        runTest(testDispatcher) {
            settings.shouldUseLightTheme = true
            nightMode = MODE_NIGHT_YES
            val appStore = AppStore(AppState(isPowerSavingModeActive = true))
            feature(appStore).start()
            testDispatcher.scheduler.advanceUntilIdle()

            appStore.dispatch(PowerSavingModeAction.Changed(isActive = false))
            testDispatcher.scheduler.advanceUntilIdle()

            assertEquals(MODE_NIGHT_NO, nightMode)
        }

    @Test
    fun `GIVEN following the device theme is selected WHEN Power Saving Mode turns on and off THEN the device theme is followed again`() =
        runTest(testDispatcher) {
            settings.shouldFollowDeviceTheme = true
            nightMode = MODE_NIGHT_FOLLOW_SYSTEM
            val appStore = AppStore()
            feature(appStore).start()
            testDispatcher.scheduler.advanceUntilIdle()

            appStore.dispatch(PowerSavingModeAction.Changed(isActive = true))
            testDispatcher.scheduler.advanceUntilIdle()
            assertEquals(MODE_NIGHT_YES, nightMode)

            appStore.dispatch(PowerSavingModeAction.Changed(isActive = false))
            testDispatcher.scheduler.advanceUntilIdle()
            assertEquals(MODE_NIGHT_FOLLOW_SYSTEM, nightMode)
        }

    @Test
    fun `GIVEN the dark theme is selected WHEN Power Saving Mode turns on THEN nothing changes`() =
        runTest(testDispatcher) {
            settings.shouldUseDarkTheme = true
            nightMode = MODE_NIGHT_YES
            val appStore = AppStore()
            feature(appStore).start()
            testDispatcher.scheduler.advanceUntilIdle()

            appStore.dispatch(PowerSavingModeAction.Changed(isActive = true))
            testDispatcher.scheduler.advanceUntilIdle()

            assertEquals(0, setNightModeCount)
        }

    @Test
    fun `GIVEN the theme already matches Power Saving Mode WHEN the feature starts THEN nothing changes`() =
        runTest(testDispatcher) {
            settings.shouldUseLightTheme = true
            nightMode = MODE_NIGHT_YES
            val appStore = AppStore(AppState(isPowerSavingModeActive = true))

            feature(appStore).start()
            testDispatcher.scheduler.advanceUntilIdle()

            assertEquals(0, setNightModeCount)
        }

    @Test
    fun `GIVEN a theme was selected while Power Saving Mode was on WHEN it turns off THEN that theme is applied`() =
        runTest(testDispatcher) {
            settings.shouldUseLightTheme = true
            nightMode = MODE_NIGHT_YES
            val appStore = AppStore(AppState(isPowerSavingModeActive = true))
            feature(appStore).start()
            testDispatcher.scheduler.advanceUntilIdle()

            settings.shouldUseLightTheme = false
            settings.shouldFollowDeviceTheme = true
            appStore.dispatch(PowerSavingModeAction.Changed(isActive = false))
            testDispatcher.scheduler.advanceUntilIdle()

            assertEquals(MODE_NIGHT_FOLLOW_SYSTEM, nightMode)
        }

    @Test
    fun `GIVEN the feature is stopped WHEN Power Saving Mode turns on THEN the theme is not changed`() =
        runTest(testDispatcher) {
            settings.shouldUseLightTheme = true
            val appStore = AppStore()
            val feature = feature(appStore)
            feature.start()
            testDispatcher.scheduler.advanceUntilIdle()
            feature.stop()

            appStore.dispatch(PowerSavingModeAction.Changed(isActive = true))
            testDispatcher.scheduler.advanceUntilIdle()

            assertEquals(MODE_NIGHT_NO, nightMode)
        }
}
