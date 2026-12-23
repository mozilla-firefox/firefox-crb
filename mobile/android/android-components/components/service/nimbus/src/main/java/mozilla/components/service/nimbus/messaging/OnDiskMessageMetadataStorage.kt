/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

@file:OptIn(ExperimentalAndroidComponentsApi::class)

package mozilla.components.service.nimbus.messaging

import android.content.Context
import android.util.AtomicFile
import androidx.annotation.VisibleForTesting
import java.io.File
import java.io.IOException
import mozilla.components.ExperimentalAndroidComponentsApi
import mozilla.components.service.nimbus.GleanMetrics.Messaging
import mozilla.components.support.base.log.logger.Logger
import mozilla.components.support.ktx.util.readAndDeserialize
import mozilla.components.support.ktx.util.writeString
import org.json.JSONArray
import org.json.JSONException
import org.json.JSONObject
import org.mozilla.experiments.nimbus.NimbusEventStore
import org.mozilla.experiments.nimbus.internal.NimbusException

/** File name used before metadata versioning was introduced. */
internal const val LEGACY_FILE_NAME = "nimbus_messages_metadata.json"

/** File name for the current message metadata format. */
private const val FILE_NAME = "nimbus_messages_metadata.v2.json"

// JSON keys
private const val VERSION_KEY = "version"
private const val MESSAGES_KEY = "messages"

// Metadata versions
private const val LEGACY_VERSION = 1
private const val METADATA_FORMAT_VERSION = 2

/** A storage that persists [Message.Metadata] into disk. */
@ExperimentalAndroidComponentsApi
class OnDiskMessageMetadataStorage(private val context: Context) : MessageMetadataStorage {
    private val logger = Logger("OnDiskMessageMetadataStorage")
    private val diskCacheLock = Any()

    @VisibleForTesting internal var metadataMap: MutableMap<String, Message.Metadata> = hashMapOf()

    override suspend fun getMetadata(): Map<String, Message.Metadata> {
        if (metadataMap.isEmpty()) {
            metadataMap = readFromDisk().orEmpty().toMutableMap()
        }
        return metadataMap
    }

    override suspend fun addMetadata(metadata: Message.Metadata): Message.Metadata {
        metadataMap[metadata.id] = metadata
        writeToDisk()
        return metadata
    }

    override suspend fun updateMetadata(metadata: Message.Metadata) {
        addMetadata(metadata)
    }

    /**
     * Removes all the message metadata, in memory and on disk.
     *
     * This is for QA tooling and tests only.
     */
    fun clear() {
        synchronized(diskCacheLock) {
            metadataMap = hashMapOf()
            getFile().delete()
            getLegacyFile().delete()
        }
    }

    /**
     * Reads the current metadata file, falling back to the legacy file if absent.
     *
     * Returns an empty map if neither file exists, or null on read failure to prevent migration from overwriting
     * existing metadata with an empty map.
     */
    @VisibleForTesting
    internal fun readFromDisk(): Map<String, Message.Metadata>? =
        synchronized(diskCacheLock) {
            val file = getFile()
            val legacyFile = getLegacyFile()

            when {
                fileExists(FILE_NAME) -> file.readAndDeserialize { deserializeMetadata(it) }
                fileExists(LEGACY_FILE_NAME) -> legacyFile.readAndDeserialize { JSONArray(it).toMetadataMap() }
                else -> emptyMap()
            }
        }

    private fun deserializeMetadata(contents: String): Map<String, Message.Metadata>? =
        try {
            val json = JSONObject(contents)
            if (json.opt(VERSION_KEY) == METADATA_FORMAT_VERSION) {
                json.getJSONArray(MESSAGES_KEY).toMetadataMap()
            } else {
                logger.warn("Unsupported message metadata version")
                Messaging.metadataUnsupportedVersion.record()
                null
            }
        } catch (e: JSONException) {
            logger.warn("Malformed message metadata", e)
            Messaging.metadataUnreadable.record()
            null
        }

    /** Writes the metadata to the current file, and returns true if the file was written. */
    @VisibleForTesting
    internal fun writeToDisk() =
        synchronized(diskCacheLock) {
            val json =
                metadataMap.values.toList().fold("") { acc, next ->
                    if (acc.isEmpty()) {
                        next.toJson()
                    } else {
                        "$acc,${next.toJson()}"
                    }
                }
            getFile().writeString { """{"$VERSION_KEY":$METADATA_FORMAT_VERSION,"$MESSAGES_KEY":[$json]}""" }
        }

    /**
     * Migrates the legacy file, if there is one.
     *
     * A `blocked` Nimbus event is recorded for each message of the legacy file with the `pressed` or `dismissed` flag,
     * then the metadata is written to the current file, and the legacy file is removed. If any of these fail, the
     * legacy file is kept, and the migration is attempted again at the next call. Recording `blocked` again is
     * harmless, as messages are blocked if it was recorded at least once.
     */
    suspend fun maybeMigrateLegacyFile(events: NimbusEventStore) {
        val legacyFile = getLegacyFile()
        if (!fileExists(LEGACY_FILE_NAME)) return

        val blockedIds =
            try {
                JSONArray(legacyFile.readFully().decodeToString()).toLegacyBlockedIds()
            } catch (e: JSONException) {
                logger.warn("Removing malformed legacy message metadata", e)
                Messaging.metadataUnreadable.record()
                legacyFile.delete()
                return
            } catch (e: IOException) {
                logger.warn("Unable to read legacy message metadata. Migration will retry on the next restore.", e)
                MigrationResult.READ_LEGACY_FAILED.record()
                return
            }

        migrateMetadata(events, blockedIds, legacyFile).record()
    }

    private enum class MigrationResult(val version: Int, val failureReason: String? = null) {
        READ_LEGACY_FAILED(LEGACY_VERSION, "read_legacy"),
        RECORD_EVENT_FAILED(LEGACY_VERSION, "record_event"),
        PARTIAL_EVENT_RECORDING_FAILED(LEGACY_VERSION, "partial_events"),
        READ_METADATA_FAILED(METADATA_FORMAT_VERSION, "read_metadata"),
        WRITE_FAILED(METADATA_FORMAT_VERSION, "write"),
        DELETE_FAILED(METADATA_FORMAT_VERSION, "delete"),
        SUCCESS(METADATA_FORMAT_VERSION);

        fun record() {
            Messaging.metadataMigrated.record(
                Messaging.MetadataMigratedExtra(
                    fromVersion = LEGACY_VERSION,
                    toVersion = version,
                    success = this == SUCCESS,
                    failureReason = failureReason,
                )
            )
        }
    }

    private suspend fun migrateMetadata(
        events: NimbusEventStore,
        blockedIds: Set<String>,
        legacyFile: AtomicFile,
    ): MigrationResult {
        val result = recordBlockedEvents(events, blockedIds)
        return if (result == MigrationResult.SUCCESS) replaceLegacyFile(legacyFile) else result
    }

    private suspend fun recordBlockedEvents(events: NimbusEventStore, blockedIds: Set<String>): MigrationResult {
        for ((index, id) in blockedIds.withIndex()) {
            val eventId = blockedEventId(id)
            try {
                events.recordEventOrThrow(eventId = eventId).await()
            } catch (e: NimbusException) {
                logger.error("Unable to migrate the legacy flags for $eventId", e)

                return if (index == 0) {
                    MigrationResult.RECORD_EVENT_FAILED
                } else {
                    MigrationResult.PARTIAL_EVENT_RECORDING_FAILED
                }
            }
        }
        return MigrationResult.SUCCESS
    }

    private fun replaceLegacyFile(legacyFile: AtomicFile): MigrationResult =
        synchronized(diskCacheLock) {
            if (metadataMap.isEmpty()) {
                metadataMap = readFromDisk()?.toMutableMap() ?: return MigrationResult.READ_METADATA_FAILED
            }

            if (!writeToDisk()) return MigrationResult.WRITE_FAILED

            legacyFile.delete()
            if (fileExists(LEGACY_FILE_NAME)) MigrationResult.DELETE_FAILED else MigrationResult.SUCCESS
        }

    private fun fileExists(name: String): Boolean = File(context.filesDir, name).exists()

    private fun getFile(): AtomicFile {
        return AtomicFile(File(context.filesDir, FILE_NAME))
    }

    private fun getLegacyFile(): AtomicFile {
        return AtomicFile(File(context.filesDir, LEGACY_FILE_NAME))
    }
}

internal fun JSONArray.toMetadataMap(): Map<String, Message.Metadata> {
    return (0 until length())
        .map { index ->
            getJSONObject(index).toMetadata()
        }
        .associateBy {
            it.id
        }
}

/** Returns the ids of the messages with the legacy `pressed` or `dismissed` flags. */
internal fun JSONArray.toLegacyBlockedIds(): Set<String> =
    (0 until length())
        .map { getJSONObject(it) }
        .filter { it.optBoolean("pressed") || it.optBoolean("dismissed") }
        .map { it.optString("id") }
        .toSet()

@Suppress("MaxLineLength") // To avoid adding any extra space to the string.
internal fun Message.Metadata.toJson(): String {
    return """{"id":"$id","displayCount":$displayCount,"lastTimeShown":$lastTimeShown,"latestBootIdentifier":"$latestBootIdentifier"}"""
}

internal fun JSONObject.toMetadata(): Message.Metadata {
    return Message.Metadata(
        id = optString("id"),
        displayCount = optInt("displayCount"),
        lastTimeShown = optLong("lastTimeShown"),
        latestBootIdentifier = optString("latestBootIdentifier"),
    )
}
