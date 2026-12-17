/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

package org.mozilla.fenix.settings.account

import kotlin.test.assertEquals
import kotlin.test.assertNull
import org.junit.Test
import org.mozilla.fenix.R

class SyncedDataSectionSummaryTest {

    @Test
    fun `GIVEN the new UI and an enabled engine THEN there is no summary`() {
        val summary =
            syncedDataSectionSummary(
                isNewUiEnabled = true,
                hasEngineStatus = true,
                isAnyEngineEnabled = true,
            )
        assertNull(summary)
    }

    @Test
    fun `GIVEN the new UI and no stored engine status THEN there is no summary`() {
        val summary =
            syncedDataSectionSummary(
                isNewUiEnabled = true,
                hasEngineStatus = false,
                isAnyEngineEnabled = false,
            )
        assertNull(summary)
    }

    @Test
    fun `GIVEN the new UI and every engine disabled THEN the no engine summary is returned`() {
        val summary =
            syncedDataSectionSummary(
                isNewUiEnabled = true,
                hasEngineStatus = true,
                isAnyEngineEnabled = false,
            )
        assertEquals(R.string.preferences_sync_category_no_engine_selected_summary, summary)
    }

    @Test
    fun `GIVEN the old UI and an enabled engine THEN the old summary is returned`() {
        val summary =
            syncedDataSectionSummary(
                isNewUiEnabled = false,
                hasEngineStatus = true,
                isAnyEngineEnabled = true,
            )
        assertEquals(R.string.preferences_sync_category_summary, summary)
    }

    @Test
    fun `GIVEN the old UI and no stored engine THEN the old summary is returned`() {
        val summary =
            syncedDataSectionSummary(
                isNewUiEnabled = false,
                hasEngineStatus = false,
                isAnyEngineEnabled = false,
            )
        assertEquals(R.string.preferences_sync_category_summary, summary)
    }

    @Test
    fun `GIVEN the old UI and every engine disabled THEN the no engine summary is returned`() {
        val summary =
            syncedDataSectionSummary(
                isNewUiEnabled = false,
                hasEngineStatus = true,
                isAnyEngineEnabled = false,
            )
        assertEquals(R.string.preferences_sync_category_no_engine_selected_summary, summary)
    }
}
