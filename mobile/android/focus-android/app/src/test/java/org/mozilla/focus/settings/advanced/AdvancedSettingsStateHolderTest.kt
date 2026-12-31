/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

package org.mozilla.focus.settings.advanced

import mozilla.components.concept.engine.DefaultSettings
import mozilla.components.support.test.robolectric.testContext
import mozilla.telemetry.glean.testing.GleanTestRule
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.mozilla.focus.TestFocusApplication
import org.mozilla.focus.ext.components
import org.mozilla.focus.ext.settings
import org.mozilla.focus.state.AppAction
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(application = TestFocusApplication::class)
class AdvancedSettingsStateHolderTest {

    @get:Rule val gleanTestRule = GleanTestRule(testContext)

    private val engineSettings = DefaultSettings()
    private val leakCanaryChanges = mutableListOf<Boolean>()

    private fun createStateHolder() =
        AdvancedSettingsStateHolder(
            context = testContext,
            settings = testContext.settings,
            appStore = testContext.components.appStore,
            engineSettings = engineSettings,
            updateLeakCanaryState = { leakCanaryChanges.add(it) },
        )

    @Test
    fun `WHEN the secret settings are unlocked on another page THEN refresh shows their row`() {
        val stateHolder = createStateHolder()
        assertFalse(stateHolder.state.showSecretSettings)

        testContext.components.appStore.dispatch(AppAction.SecretSettingsStateChange(true))
        stateHolder.refresh()

        assertTrue(stateHolder.state.showSecretSettings)
    }

    @Test
    fun `WHEN remote debugging changes THEN it is saved and applied to the engine`() {
        val stateHolder = createStateHolder()

        stateHolder.onRemoteDebuggingChange(true)

        assertTrue(testContext.settings.shouldEnableRemoteDebugging())
        assertTrue(stateHolder.state.remoteDebuggingEnabled)
        assertTrue(engineSettings.remoteDebuggingEnabled)
    }

    @Test
    fun `WHEN opening links in other apps changes THEN it is saved`() {
        val stateHolder = createStateHolder()

        stateHolder.onOpenLinksInAppsChange(true)

        assertTrue(testContext.settings.openLinksInExternalApp)
        assertTrue(stateHolder.state.openLinksInExternalApp)
    }

    @Test
    fun `WHEN LeakCanary changes THEN it is saved and turned off`() {
        val stateHolder = createStateHolder()

        stateHolder.onLeakCanaryChange(false)

        assertFalse(stateHolder.state.leakCanaryEnabled)
        assertFalse(createStateHolder().state.leakCanaryEnabled)
        assertEquals(listOf(false), leakCanaryChanges)
    }
}
