/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

@file:OptIn(ExperimentalAndroidComponentsApi::class)

package mozilla.components.service.nimbus.messaging

import androidx.test.ext.junit.runners.AndroidJUnit4
import java.io.File
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.launch
import kotlinx.coroutines.test.runTest
import mozilla.components.ExperimentalAndroidComponentsApi
import mozilla.components.service.nimbus.GleanMetrics.Messaging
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
    fun `GIVEN an update while recording events WHEN migration finishes THEN the update survives`() = runTest {
        legacyFile().writeText(VERSION_1_JSON)
        storage.getMetadata()
        val started = CompletableDeferred<Unit>()
        val pending = CompletableDeferred<Unit>()
        `when`(events.recordEventOrThrow(anyLong(), anyString())).thenAnswer {
            started.complete(Unit)
            pending
        }

        val migration = launch { storage.maybeMigrateLegacyFile(events) }
        started.await()
        storage.updateMetadata(Message.Metadata("normal", displayCount = 4))
        pending.complete(Unit)
        migration.join()

        val saved = OnDiskMessageMetadataStorage(testContext).getMetadata()
        assertEquals(4, saved.getValue("normal").displayCount)
        assertEquals(1, saved.getValue("pressed").displayCount)
        assertFalse(legacyFile().exists())
    }

    @Test
    fun `WHEN calling clear THEN remove all metadata in memory and on disk`() = runTest {
        storage.addMetadata(Message.Metadata("id"))
        assertEquals(setOf("id"), OnDiskMessageMetadataStorage(testContext).getMetadata().keys)

        storage.clear()

        assertEquals(emptyMap<String, Message.Metadata>(), OnDiskMessageMetadataStorage(testContext).getMetadata())
        assertEquals(emptyMap<String, Message.Metadata>(), storage.getMetadata())
    }

    @Test
    fun `WHEN calling updateMetadata THEN delegate to addMetadata`() = runTest {
        val spiedStorage = spy(storage)
        val metadata = Message.Metadata("id")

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
    fun `WHEN metadata is written THEN it is written with version 2 and read back`() = runTest {
        val metadata = Message.Metadata(id = "id", displayCount = 1, lastTimeShown = 0L, latestBootIdentifier = "9")

        storage.addMetadata(metadata)

        assertEquals(CURRENT_VERSION, JSONObject(file().readText()).getInt("version"))
        assertEquals(mapOf("id" to metadata), OnDiskMessageMetadataStorage(testContext).getMetadata())
    }

    @Test
    fun `GIVEN a version 2 file WHEN it is read and written THEN its format is unchanged`() = runTest {
        file().writeText(VERSION_2_JSON)
        val metadata = Message.Metadata(id = "id", displayCount = 1, lastTimeShown = 2L, latestBootIdentifier = "3")

        assertEquals(FORMAT_CHANGED, mapOf("id" to metadata), storage.getMetadata())
        storage.addMetadata(metadata)

        assertEquals(FORMAT_CHANGED, VERSION_2_JSON, file().readText())
    }

    @Test
    fun `GIVEN only a legacy file WHEN calling getMetadata THEN its metadata is read without writing a file`() =
        runTest {
            legacyFile().writeText(VERSION_1_JSON)

            assertEquals(setOf("pressed", "dismissed", "normal"), storage.getMetadata().keys)
            assertFalse(file().exists())
            assertEquals(VERSION_1_JSON, legacyFile().readText())
        }

    @Test
    fun `GIVEN a current file that can't be read WHEN calling getMetadata THEN it is read as empty`() = runTest {
        file().writeText("[]")

        assertEquals(emptyMap<String, Message.Metadata>(), storage.getMetadata())
        assertEquals(1, Messaging.metadataUnreadable.testGetValue()!!.size)
    }

    @Test
    fun `GIVEN a current file with an unsupported version WHEN calling getMetadata THEN it is read as empty`() =
        runTest {
            file().writeText("""{"version":99,"messages":[]}""")

            assertEquals(emptyMap<String, Message.Metadata>(), storage.getMetadata())
            assertEquals(1, Messaging.metadataUnsupportedVersion.testGetValue()!!.size)
            assertNull(Messaging.metadataUnreadable.testGetValue())
        }

    @Test
    fun `GIVEN a legacy file that can't be read WHEN migrating THEN it is kept`() = runTest {
        assertTrue(legacyFile().mkdir())

        storage.maybeMigrateLegacyFile(events)

        verify(events, never()).recordEventOrThrow(anyLong(), anyString())
        assertTrue(legacyFile().exists())
        assertFalse(file().exists())
        assertNull(Messaging.metadataUnreadable.testGetValue())
        assertMigrationRecorded(fromVersion = 1, toVersion = 1, failure = "read_legacy")
    }

    @Test
    fun `GIVEN a legacy file WHEN calling clear THEN it is removed`() = runTest {
        legacyFile().writeText(VERSION_1_JSON)

        storage.clear()

        assertFalse(legacyFile().exists())
        assertEquals(emptyMap<String, Message.Metadata>(), storage.getMetadata())
    }

    @Test
    fun `GIVEN a legacy file with a malformed message WHEN migrating THEN it is removed`() = runTest {
        legacyFile().writeText("[null]")

        storage.maybeMigrateLegacyFile(events)
        storage.addMetadata(Message.Metadata("id"))

        verify(events, never()).recordEventOrThrow(anyLong(), anyString())
        assertFalse(legacyFile().exists())
        assertEquals(setOf("id"), OnDiskMessageMetadataStorage(testContext).getMetadata().keys)
        assertEquals(1, Messaging.metadataUnreadable.testGetValue()!!.size)
        assertNull(Messaging.metadataMigrated.testGetValue())
    }

    @Test
    fun `GIVEN no file WHEN migrating THEN nothing is recorded`() = runTest {
        storage.maybeMigrateLegacyFile(events)

        verify(events, never()).recordEventOrThrow(anyLong(), anyString())
        assertFalse(file().exists())
        assertNull(Messaging.metadataUnreadable.testGetValue())
        assertNull(Messaging.metadataMigrated.testGetValue())
    }

    @Test
    fun `GIVEN a legacy file WHEN migrating THEN its flags are recorded as blocked events and it is removed`() =
        runTest {
            legacyFile().writeText(VERSION_1_JSON)

            storage.maybeMigrateLegacyFile(events)

            verify(events).recordEventOrThrow(1, "messaging.pressed.blocked")
            verify(events).recordEventOrThrow(1, "messaging.dismissed.blocked")
            verify(events, never()).recordEventOrThrow(1, "messaging.normal.blocked")
            assertFalse(legacyFile().exists())
            val json = file().readText()
            assertEquals(CURRENT_VERSION, JSONObject(json).getInt("version"))
            assertFalse(json.contains("\"pressed\":") || json.contains("\"dismissed\":"))
            assertEquals(
                setOf("pressed", "dismissed", "normal"),
                OnDiskMessageMetadataStorage(testContext).getMetadata().keys,
            )
            assertMigrationRecorded(fromVersion = 1, toVersion = CURRENT_VERSION)
        }

    @Test
    fun `GIVEN only a current file WHEN migrating THEN nothing is recorded nor written`() = runTest {
        storage.addMetadata(Message.Metadata("id"))
        val json = file().readText()

        OnDiskMessageMetadataStorage(testContext).maybeMigrateLegacyFile(events)

        verify(events, never()).recordEventOrThrow(anyLong(), anyString())
        assertEquals(json, file().readText())
        assertNull(Messaging.metadataMigrated.testGetValue())
    }

    @Test
    fun `GIVEN a legacy file WHEN metadata is written before migrating THEN the legacy file is kept`() = runTest {
        legacyFile().writeText(VERSION_1_JSON)

        storage.getMetadata()
        storage.addMetadata(Message.Metadata(id = "normal", displayCount = 2))

        assertEquals(VERSION_1_JSON, legacyFile().readText())
        assertEquals(CURRENT_VERSION, JSONObject(file().readText()).getInt("version"))

        OnDiskMessageMetadataStorage(testContext).maybeMigrateLegacyFile(events)

        verify(events).recordEventOrThrow(1, "messaging.pressed.blocked")
        verify(events).recordEventOrThrow(1, "messaging.dismissed.blocked")
        assertFalse(legacyFile().exists())
        val metadata = OnDiskMessageMetadataStorage(testContext).getMetadata()
        assertEquals(setOf("pressed", "dismissed", "normal"), metadata.keys)
        assertEquals(2, metadata.getValue("normal").displayCount)
    }

    @Test
    fun `GIVEN a blocked event can't be recorded WHEN migrating THEN the legacy file is kept`() = runTest {
        legacyFile().writeText(VERSION_1_JSON)
        `when`(events.recordEventOrThrow(anyLong(), anyString())).thenAnswer {
            throw NimbusException.DatabaseNotReady("")
        }

        storage.maybeMigrateLegacyFile(events)

        assertEquals(VERSION_1_JSON, legacyFile().readText())
        assertFalse(file().exists())
        assertMigrationRecorded(fromVersion = 1, toVersion = 1, failure = "record_event")
    }

    @Test
    fun `GIVEN a migration failed WHEN migrating again THEN the legacy file is migrated`() = runTest {
        legacyFile().writeText(VERSION_1_JSON)
        `when`(events.recordEventOrThrow(anyLong(), anyString())).thenAnswer {
            throw NimbusException.DatabaseNotReady("")
        }
        storage.maybeMigrateLegacyFile(events)

        doReturn(CompletableDeferred(Unit)).`when`(events).recordEventOrThrow(anyLong(), anyString())
        storage.maybeMigrateLegacyFile(events)

        verify(events).recordEventOrThrow(1, "messaging.dismissed.blocked")
        assertFalse(legacyFile().exists())
        assertEquals(CURRENT_VERSION, JSONObject(file().readText()).getInt("version"))
    }

    @Test
    fun `GIVEN the current file can't be written WHEN migrating THEN the legacy file is kept`() = runTest {
        legacyFile().writeText(VERSION_1_JSON)
        val spiedStorage = spy(storage)
        doReturn(false).`when`(spiedStorage).writeToDisk()

        spiedStorage.maybeMigrateLegacyFile(events)

        assertEquals(VERSION_1_JSON, legacyFile().readText())
        assertMigrationRecorded(fromVersion = 1, toVersion = CURRENT_VERSION, failure = "write")
    }

    @Test
    fun `GIVEN a later blocked event can't be recorded WHEN migrating THEN partial progress is reported`() = runTest {
        legacyFile().writeText(VERSION_1_JSON)
        `when`(events.recordEventOrThrow(anyLong(), anyString())).thenReturn(CompletableDeferred(Unit)).thenAnswer {
            throw NimbusException.DatabaseNotReady("")
        }

        storage.maybeMigrateLegacyFile(events)

        assertTrue(legacyFile().exists())
        assertMigrationRecorded(fromVersion = 1, toVersion = 1, failure = "partial_events")
    }

    @Test
    fun `GIVEN the current file can't be read WHEN migrating THEN both files are kept`() = runTest {
        legacyFile().writeText(VERSION_1_JSON)
        assertTrue(file().mkdir())
        assertTrue(storage.getMetadata().isEmpty())

        storage.maybeMigrateLegacyFile(events)

        assertTrue(file().isDirectory)
        assertEquals(VERSION_1_JSON, legacyFile().readText())
        assertMigrationRecorded(fromVersion = 1, toVersion = CURRENT_VERSION, failure = "read_metadata")

        assertTrue(file().delete())
        file().writeText(VERSION_2_JSON)
        storage.maybeMigrateLegacyFile(events)
        assertFalse(legacyFile().exists())
        assertEquals(setOf("id"), OnDiskMessageMetadataStorage(testContext).getMetadata().keys)
    }

    @Test
    fun `GIVEN the legacy file can't be deleted WHEN migrating THEN a deletion failure is reported`() = runTest {
        legacyFile().writeText(VERSION_1_JSON)
        storage.addMetadata(Message.Metadata("id"))
        `when`(events.recordEventOrThrow(anyLong(), anyString())).thenAnswer {
            if (legacyFile().isFile) {
                assertTrue(legacyFile().delete())
                assertTrue(legacyFile().mkdir())
                legacyFile().resolve("child").writeText("")
            }
            CompletableDeferred(Unit)
        }

        storage.maybeMigrateLegacyFile(events)

        assertTrue(legacyFile().exists())
        assertMigrationRecorded(fromVersion = 1, toVersion = CURRENT_VERSION, failure = "delete")
    }

    private fun file() = File(testContext.filesDir, "nimbus_messages_metadata.v2.json")

    private fun legacyFile() = File(testContext.filesDir, LEGACY_FILE_NAME)

    private fun assertMigrationRecorded(fromVersion: Int, toVersion: Int, failure: String? = null) {
        val expected =
            mutableMapOf(
                "from_version" to "$fromVersion",
                "to_version" to "$toVersion",
                "success" to (failure == null).toString(),
            )
        if (failure != null) expected["failure_reason"] = failure
        assertEquals(expected, Messaging.metadataMigrated.testGetValue()!!.single().extra)
    }

    private companion object {
        const val CURRENT_VERSION = 2

        const val VERSION_1_JSON =
            """[{"id":"pressed","displayCount":1,"pressed":true,"dismissed":false,"lastTimeShown":0},""" +
                """{"id":"dismissed","displayCount":1,"pressed":false,"dismissed":true,"lastTimeShown":0},""" +
                """{"id":"normal","displayCount":1,"pressed":false,"dismissed":false,"lastTimeShown":0}]"""
        const val VERSION_2_JSON =
            """{"version":2,"messages":[{"id":"id","displayCount":1,"lastTimeShown":2,"latestBootIdentifier":"3"}]}"""
        const val FORMAT_CHANGED = "The metadata format changed, see METADATA_FORMAT_VERSION"
    }
}
