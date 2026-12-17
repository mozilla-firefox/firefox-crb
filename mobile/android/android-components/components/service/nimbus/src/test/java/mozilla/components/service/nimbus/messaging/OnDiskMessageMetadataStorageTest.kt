/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

@file:OptIn(ExperimentalAndroidComponentsApi::class)

package mozilla.components.service.nimbus.messaging

import androidx.test.ext.junit.runners.AndroidJUnit4
import java.io.File
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.async
import kotlinx.coroutines.test.runTest
import kotlinx.coroutines.yield
import mozilla.components.ExperimentalAndroidComponentsApi
import mozilla.components.service.nimbus.GleanMetrics.Messaging as GleanMessaging
import mozilla.components.support.test.mock
import mozilla.components.support.test.robolectric.testContext
import mozilla.telemetry.glean.testing.GleanTestRule
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.mockito.ArgumentMatchers.anyLong
import org.mockito.ArgumentMatchers.anyString
import org.mockito.Mockito.doReturn
import org.mockito.Mockito.never
import org.mockito.Mockito.spy
import org.mockito.Mockito.verify
import org.mockito.Mockito.`when`
import org.mozilla.experiments.nimbus.NimbusEventStore
import org.mozilla.experiments.nimbus.internal.NimbusException

@RunWith(AndroidJUnit4::class)
class OnDiskMessageMetadataStorageTest {
    @get:Rule val gleanTestRule = GleanTestRule(testContext)

    private lateinit var storage: OnDiskMessageMetadataStorage
    private val events: NimbusEventStore = mock()

    @Before
    fun setup() {
        storage = OnDiskMessageMetadataStorage(testContext)
        `when`(events.recordEventOrThrow(anyLong(), anyString())).thenReturn(CompletableDeferred(Unit))
    }

    @Test
    fun `GIVEN metadata is not loaded from disk WHEN calling getMetadata THEN load it`() = runTest {
        val spiedStorage = spy(storage)

        `when`(spiedStorage.readFromDisk()).thenReturn(emptyMap())

        spiedStorage.getMetadata()

        verify(spiedStorage).readFromDisk()
    }

    @Test
    fun `GIVEN metadata is loaded from disk WHEN calling getMetadata THEN do not load it from disk`() = runTest {
        val spiedStorage = spy(storage)

        spiedStorage.metadataMap = hashMapOf("" to Message.Metadata("id"))

        spiedStorage.getMetadata()

        verify(spiedStorage, never()).readFromDisk()
    }

    @Test
    fun `WHEN calling addMetadata THEN add in memory and disk`() = runTest {
        val spiedStorage = spy(storage)

        assertTrue(spiedStorage.metadataMap.isEmpty())

        `when`(spiedStorage.writeToDisk()).thenReturn(true)

        spiedStorage.addMetadata(Message.Metadata("id"))

        assertFalse(spiedStorage.metadataMap.isEmpty())
        verify(spiedStorage).writeToDisk()
    }

    @Test
    fun `WHEN calling updateMetadata THEN delegate to addMetadata`() = runTest {
        val spiedStorage = spy(storage)
        val metadata = Message.Metadata("id")
        `when`(spiedStorage.writeToDisk()).thenReturn(true)

        spiedStorage.updateMetadata(metadata)

        verify(spiedStorage).addMetadata(metadata)
    }

    @Test
    fun `WHEN calling toJson THEN return an string json representation`() {
        val metadata =
            Message.Metadata(
                id = "id",
                displayCount = 1,
                lastTimeShown = 0L,
                latestBootIdentifier = "9",
            )

        val expected = """{"id":"id","displayCount":1,"lastTimeShown":0,"latestBootIdentifier":"9"}"""

        assertEquals(expected, metadata.toJson())
    }

    @Test
    fun `WHEN calling toMetadata THEN return Metadata representation`() {
        val json =
            """{"id":"id","displayCount":1,"pressed":false,"dismissed":false,"lastTimeShown":0,"latestBootIdentifier":"9"}"""

        val jsonObject = JSONObject(json)

        val metadata =
            Message.Metadata(
                id = "id",
                displayCount = 1,
                lastTimeShown = 0L,
                latestBootIdentifier = "9",
            )

        assertEquals(metadata, jsonObject.toMetadata())
    }

    @Test
    fun `WHEN calling toMetadataMap THEN return map representation`() {
        val json =
            """[{"id":"id","displayCount":1,"pressed":false,"dismissed":false,"lastTimeShown":0,"latestBootIdentifier":"9"}]"""

        val jsonArray = JSONArray(json)

        val metadata =
            Message.Metadata(
                id = "id",
                displayCount = 1,
                lastTimeShown = 0L,
                latestBootIdentifier = "9",
            )

        assertEquals(metadata, jsonArray.toMetadataMap()[metadata.id])
    }

    @Test
    fun `WHEN metadata is written THEN it is written with the current version and read back`() = runTest {
        val metadata = Message.Metadata(id = "id", displayCount = 1, lastTimeShown = 0L, latestBootIdentifier = "9")

        storage.addMetadata(metadata)

        assertEquals(CURRENT_VERSION, JSONObject(file().readText()).getInt("version"))
        assertEquals(mapOf("id" to metadata), OnDiskMessageMetadataStorage(testContext).getMetadata())
    }

    @Test
    fun `GIVEN a file with a malformed message WHEN migrating THEN it is read as if there was none`() = runTest {
        file().writeText("[null]")

        storage.maybeMigrateMessageMetadataStorage(this, events).join()
        storage.addMetadata(Message.Metadata("id"))

        verify(events, never()).recordEventOrThrow(anyLong(), anyString())
        assertEquals(setOf("id"), OnDiskMessageMetadataStorage(testContext).getMetadata().keys)
        assertEquals(1, GleanMessaging.metadataUnreadable.testGetValue()!!.size)
    }

    @Test
    fun `GIVEN no file WHEN migrating THEN nothing is recorded`() = runTest {
        storage.maybeMigrateMessageMetadataStorage(this, events).join()

        assertNull(GleanMessaging.metadataUnreadable.testGetValue())
        assertNull(GleanMessaging.metadataMigrated.testGetValue())
    }

    @Test
    fun `GIVEN a version 1 file WHEN migrating THEN the legacy flags are recorded as blocked events and dropped`() =
        runTest {
            file().writeText(VERSION_1_JSON)

            storage.maybeMigrateMessageMetadataStorage(this, events).join()

            verify(events).recordEventOrThrow(1, "messaging.pressed.blocked")
            verify(events).recordEventOrThrow(1, "messaging.dismissed.blocked")
            verify(events, never()).recordEventOrThrow(1, "messaging.normal.blocked")
            val json = JSONObject(file().readText())
            assertEquals(CURRENT_VERSION, json.getInt("version"))
            assertFalse(json.toString().contains("pressed\":true") || json.toString().contains("dismissed\":true"))
            assertEquals(
                setOf("pressed", "dismissed", "normal"),
                OnDiskMessageMetadataStorage(testContext).getMetadata().keys,
            )
            assertMigrationRecorded(fromVersion = 1, toVersion = CURRENT_VERSION, success = true)
        }

    @Test
    fun `GIVEN a current version file WHEN migrating THEN nothing is recorded nor written`() = runTest {
        storage.addMetadata(Message.Metadata("id"))
        val json = file().readText()

        OnDiskMessageMetadataStorage(testContext).maybeMigrateMessageMetadataStorage(this, events).join()

        verify(events, never()).recordEventOrThrow(anyLong(), anyString())
        assertEquals(json, file().readText())
        assertNull(GleanMessaging.metadataMigrated.testGetValue())
    }

    @Test
    fun `GIVEN a blocked event can't be recorded WHEN migrating THEN the file is left unchanged`() = runTest {
        file().writeText(VERSION_1_JSON)
        `when`(events.recordEventOrThrow(anyLong(), anyString())).thenAnswer {
            throw NimbusException.DatabaseNotReady("")
        }

        storage.maybeMigrateMessageMetadataStorage(this, events).join()

        assertEquals(VERSION_1_JSON, file().readText())
        assertMigrationRecorded(fromVersion = 1, toVersion = 1, success = false)
    }

    @Test
    fun `GIVEN a migration failed WHEN metadata is added THEN it is kept in memory but not written`() = runTest {
        file().writeText(VERSION_1_JSON)
        `when`(events.recordEventOrThrow(anyLong(), anyString())).thenAnswer {
            throw NimbusException.DatabaseNotReady("")
        }

        storage.maybeMigrateMessageMetadataStorage(this, events).join()
        storage.addMetadata(Message.Metadata(id = "normal", displayCount = 2))

        assertEquals(2, storage.getMetadata().getValue("normal").displayCount)
        assertEquals(VERSION_1_JSON, file().readText())
    }

    @Test
    fun `GIVEN a migration failed WHEN migrating at the next startup THEN the file is migrated`() = runTest {
        file().writeText(VERSION_1_JSON)
        `when`(events.recordEventOrThrow(anyLong(), anyString())).thenAnswer {
            throw NimbusException.DatabaseNotReady("")
        }
        storage.maybeMigrateMessageMetadataStorage(this, events).join()

        doReturn(CompletableDeferred(Unit)).`when`(events).recordEventOrThrow(anyLong(), anyString())
        OnDiskMessageMetadataStorage(testContext).maybeMigrateMessageMetadataStorage(this, events).join()

        verify(events).recordEventOrThrow(1, "messaging.dismissed.blocked")
        assertEquals(CURRENT_VERSION, JSONObject(file().readText()).getInt("version"))
    }

    @Test
    fun `GIVEN the migrated file can't be written WHEN migrating THEN the migration is recorded as failed`() = runTest {
        file().writeText(VERSION_1_JSON)
        val spiedStorage = spy(storage)
        doReturn(false).`when`(spiedStorage).writeToDisk()

        spiedStorage.maybeMigrateMessageMetadataStorage(this, events).join()
        spiedStorage.addMetadata(Message.Metadata(id = "normal", displayCount = 2))

        assertMigrationRecorded(fromVersion = 1, toVersion = CURRENT_VERSION, success = false)
        verify(spiedStorage).writeToDisk()
    }

    @Test
    fun `GIVEN a migration is in progress WHEN calling getMetadata THEN it waits for the migration`() = runTest {
        file().writeText(VERSION_1_JSON)
        val recorded = CompletableDeferred<Unit>()
        `when`(events.recordEventOrThrow(anyLong(), anyString())).thenReturn(recorded)

        val migration = storage.maybeMigrateMessageMetadataStorage(this, events)
        val metadata = async { storage.getMetadata() }
        yield()

        assertFalse(metadata.isCompleted)

        recorded.complete(Unit)
        migration.join()

        assertEquals(setOf("pressed", "dismissed", "normal"), metadata.await().keys)
        assertEquals(CURRENT_VERSION, JSONObject(file().readText()).getInt("version"))
    }

    private fun file() = File(testContext.filesDir, FILE_NAME)

    private fun assertMigrationRecorded(fromVersion: Int, toVersion: Int, success: Boolean) {
        val extra = GleanMessaging.metadataMigrated.testGetValue()!!.single().extra!!
        assertEquals(
            mapOf("from_version" to "$fromVersion", "to_version" to "$toVersion", "success" to "$success"),
            extra,
        )
    }

    private companion object {
        const val VERSION_1_JSON =
            """[{"id":"pressed","displayCount":1,"pressed":true,"dismissed":false,"lastTimeShown":0},""" +
                """{"id":"dismissed","displayCount":1,"pressed":false,"dismissed":true,"lastTimeShown":0},""" +
                """{"id":"normal","displayCount":1,"pressed":false,"dismissed":false,"lastTimeShown":0}]"""
    }
}
