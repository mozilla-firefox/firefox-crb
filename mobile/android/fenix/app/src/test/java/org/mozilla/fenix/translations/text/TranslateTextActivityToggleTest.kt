/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

package org.mozilla.fenix.translations.text

import android.content.ComponentName
import android.content.pm.PackageManager
import androidx.test.ext.junit.runners.AndroidJUnit4
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import mozilla.components.browser.state.action.TranslationsAction
import mozilla.components.browser.state.state.BrowserState
import mozilla.components.browser.state.state.TranslationsBrowserState
import mozilla.components.browser.state.store.BrowserStore
import mozilla.components.support.test.robolectric.testContext
import org.junit.Assert.assertEquals
import org.junit.Test
import org.junit.runner.RunWith
import org.mozilla.fenix.components.metrics.fake.FakeLifecycleOwner
import org.mozilla.fenix.translations.TranslationsEnabledSettings

@OptIn(ExperimentalCoroutinesApi::class)
@RunWith(AndroidJUnit4::class)
class TranslateTextActivityToggleTest {

    private val lifecycleOwner = FakeLifecycleOwner()
    private val component = ComponentName(testContext, TranslateTextActivity::class.java)

    private fun componentState() = testContext.packageManager.getComponentEnabledSetting(component)

    private fun TestScope.startToggle(
        browserStore: BrowserStore,
        settings: TranslationsEnabledSettings = TranslationsEnabledSettings.inMemory(isEnabledInitial = true),
        isFeatureEnabled: Boolean = true,
        recordExposure: () -> Unit = {},
    ) {
        TranslateTextActivityToggle(
                testContext,
                browserStore,
                settings,
                backgroundScope,
                isFeatureEnabled,
                recordExposure,
            )
            .onCreate(lifecycleOwner)
        runCurrent()
    }

    @Test
    fun `WHEN the engine is supported and translations are enabled THEN the activity is enabled`() = runTest {
        startToggle(BrowserStore(BrowserState(translationEngine = TranslationsBrowserState(isEngineSupported = true))))

        assertEquals(PackageManager.COMPONENT_ENABLED_STATE_ENABLED, componentState())
    }

    @Test
    fun `WHEN the engine is not supported THEN the activity is disabled`() = runTest {
        startToggle(BrowserStore(BrowserState(translationEngine = TranslationsBrowserState(isEngineSupported = false))))

        assertEquals(PackageManager.COMPONENT_ENABLED_STATE_DISABLED, componentState())
    }

    @Test
    fun `WHEN the feature is off THEN the activity is disabled`() = runTest {
        startToggle(
            BrowserStore(BrowserState(translationEngine = TranslationsBrowserState(isEngineSupported = true))),
            isFeatureEnabled = false,
        )

        assertEquals(PackageManager.COMPONENT_ENABLED_STATE_DISABLED, componentState())
    }

    @Test
    fun `WHEN translations get disabled THEN the activity is disabled`() = runTest {
        val settings = TranslationsEnabledSettings.inMemory(isEnabledInitial = true)
        startToggle(
            BrowserStore(BrowserState(translationEngine = TranslationsBrowserState(isEngineSupported = true))),
            settings = settings,
        )
        assertEquals(PackageManager.COMPONENT_ENABLED_STATE_ENABLED, componentState())

        settings.setEnabled(false)
        runCurrent()

        assertEquals(PackageManager.COMPONENT_ENABLED_STATE_DISABLED, componentState())
    }

    @Test
    fun `WHEN engine support becomes known THEN the activity is enabled`() = runTest {
        val browserStore = BrowserStore(BrowserState())
        startToggle(browserStore)
        assertEquals(PackageManager.COMPONENT_ENABLED_STATE_DEFAULT, componentState())

        browserStore.dispatch(TranslationsAction.SetEngineSupportedAction(isEngineSupported = true))
        runCurrent()

        assertEquals(PackageManager.COMPONENT_ENABLED_STATE_ENABLED, componentState())
    }

    @Test
    fun `WHEN the feature could be offered THEN the exposure is recorded even if the feature is off`() = runTest {
        var exposures = 0
        startToggle(
            BrowserStore(BrowserState(translationEngine = TranslationsBrowserState(isEngineSupported = true))),
            isFeatureEnabled = false,
            recordExposure = { exposures++ },
        )

        assertEquals(1, exposures)
    }

    @Test
    fun `WHEN the engine is not supported THEN the exposure is not recorded`() = runTest {
        var exposures = 0
        startToggle(
            BrowserStore(BrowserState(translationEngine = TranslationsBrowserState(isEngineSupported = false))),
            recordExposure = { exposures++ },
        )

        assertEquals(0, exposures)
    }
}
