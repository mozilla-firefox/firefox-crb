/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

package org.mozilla.focus.settings.advanced

import mozilla.components.support.test.robolectric.testContext
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.mozilla.focus.TestFocusApplication
import org.mozilla.focus.ext.settings
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(application = TestFocusApplication::class)
class SecretSettingsStateHolderTest {

    private val settings = testContext.settings
    private val remoteSettingsSyncChanges = mutableListOf<Boolean>()
    private var quitCount = 0

    private fun createStateHolder() =
        SecretSettingsStateHolder(
            settings = settings,
            setRemoteSettingsSync = { remoteSettingsSyncChanges.add(it) },
            quitApp = { quitCount++ },
        )

    @Test
    fun `WHEN the stored options change THEN refresh shows them`() {
        val stateHolder = createStateHolder()

        settings.useSearchConfigV3 = !stateHolder.state.useSearchConfigV3
        stateHolder.refresh()

        assertEquals(settings.useSearchConfigV3, stateHolder.state.useSearchConfigV3)
    }

    @Test
    fun `WHEN the Nimbus preview changes THEN it is saved and the app quits`() {
        val stateHolder = createStateHolder()

        stateHolder.onNimbusPreviewChange(true)

        assertTrue(settings.shouldUseNimbusPreview)
        assertTrue(stateHolder.state.useNimbusPreview)
        assertEquals(1, quitCount)
    }

    @Test
    fun `WHEN the remote search configuration changes THEN it is saved and the sync follows it`() {
        val stateHolder = createStateHolder()

        stateHolder.onRemoteSearchConfigurationChange(true)
        stateHolder.onRemoteSearchConfigurationChange(false)

        assertFalse(settings.useRemoteSearchConfiguration)
        assertFalse(stateHolder.state.useRemoteSearchConfiguration)
        assertEquals(listOf(true, false), remoteSettingsSyncChanges)
        assertEquals(0, quitCount)
    }

    @Test
    fun `WHEN the production server and search configuration v3 change THEN they are saved`() {
        val stateHolder = createStateHolder()

        stateHolder.onRemoteServerProdChange(true)
        stateHolder.onSearchConfigV3Change(true)

        assertTrue(settings.useProductionRemoteSettingsServer)
        assertTrue(settings.useSearchConfigV3)
        assertTrue(stateHolder.state.useProductionRemoteSettingsServer)
        assertTrue(stateHolder.state.useSearchConfigV3)
    }
}
