/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

@file:OptIn(ExperimentalAndroidComponentsApi::class)

package mozilla.components.service.nimbus.messaging

import android.content.Context
import android.util.AtomicFile
import androidx.annotation.VisibleForTesting
import java.io.File
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import mozilla.components.ExperimentalAndroidComponentsApi
import mozilla.components.service.nimbus.GleanMetrics.Messaging
import mozilla.components.support.base.log.logger.Logger
import mozilla.components.support.ktx.util.readAndDeserialize
import mozilla.components.support.ktx.util.writeString
import org.json.JSONArray
import org.json.JSONObject
import org.json.JSONTokener
import org.mozilla.experiments.nimbus.NimbusEventStore
import org.mozilla.experiments.nimbus.internal.NimbusException

internal const val FILE_NAME = "nimbus_messages_metadata.json"

private const val VERSION_KEY = "version"
private const val MESSAGES_KEY = "messages"

/** The version attributed to the legacy, non-versioned JSON array file. */
private const val LEGACY_ARRAY_VERSION = 1

/**
 * The version of the metadata file written by [OnDiskMessageMetadataStorage]:
 * - 1: a JSON array of metadata objects, which may have the legacy `pressed` and `dismissed` flags.
 * - 2: a JSON object with the version under `version` and the array of metadata objects under `messages`.
 */
@VisibleForTesting internal const val CURRENT_VERSION = 2

/** A storage that persists [Message.Metadata] into disk. */
@ExperimentalAndroidComponentsApi
class OnDiskMessageMetadataStorage(private val context: Context) : MessageMetadataStorage {
    private val logger = Logger("OnDiskMessageMetadataStorage")
    private val diskCacheLock = Any()

    /**
     * Held by [maybeMigrateMessageMetadataStorage] until the migration completes, so that the metadata is only read or
     * written after it attempts to migrate.
     */
    private val migrationLock = Mutex()

    @VisibleForTesting internal var metadataMap: MutableMap<String, Message.Metadata> = hashMapOf()

    /**
     * Whether a legacy file still needs to be migrated. Suppresses normal disk writes while true. Guarded by
     * [migrationLock].
     */
    private var migrationPending = false

    override suspend fun getMetadata(): Map<String, Message.Metadata> = migrationLock.withLock {
        if (metadataMap.isEmpty()) {
            metadataMap = readFromDisk().toMutableMap()
        }
        metadataMap
    }

    override suspend fun addMetadata(metadata: Message.Metadata): Message.Metadata = migrationLock.withLock {
        // Kept in memory even if not written, so display limits apply for the rest of the session.
        metadataMap[metadata.id] = metadata
        // After a failed migration, the file still has the legacy flags of messages whose blocked event wasn't
        // recorded. Writing would replace it with the current version, without the flags, so the next startup wouldn't
        // retry the migration and those messages would never be blocked.
        if (!migrationPending) writeToDisk()
        metadata
    }

    override suspend fun updateMetadata(metadata: Message.Metadata) {
        addMetadata(metadata)
    }

    /**
     * Migrates the metadata file to [CURRENT_VERSION] in the background, if it is of an older version. Call this once
     * per process at startup, using a scope that lives as long as the process, before anything else uses this storage.
     * Metadata access waits for the migration attempt to finish.
     *
     * The file is migrated one version at a time and written once it reaches [CURRENT_VERSION]. If a migration step or
     * the file write fails, the file is left unchanged and migration is retried at the next startup. Until then,
     * metadata changes are kept in memory and are lost when the process ends.
     *
     * If a migration step fails, previously blocked messages whose blocked event was not recorded may be shown until a
     * later startup completes the migration.
     */
    fun maybeMigrateMessageMetadataStorage(scope: CoroutineScope, events: NimbusEventStore): Job =
        // Acquire the free lock before returning, so startup can continue while metadata access waits for the migration
        // attempt to finish.
        scope.launch(start = CoroutineStart.UNDISPATCHED) {
            migrationLock.withLock {
                // There is nothing to migrate without a readable file.
                var json = withContext(Dispatchers.IO) { readJsonToMigrate() } ?: return@withLock

                val version = json.optInt(VERSION_KEY, CURRENT_VERSION)
                // There is nothing to migrate if the file is already at the current version, or at a newer one after a
                // downgrade.
                if (version >= CURRENT_VERSION) return@withLock

                // Only cleared once the file is written, so that it stays set if anything fails or throws.
                migrationPending = true

                // Applies each step to the JSON in turn, and returns the version of the first step that fails, if any,
                // so that the file isn't written and the migration is attempted again next time.
                val failedVersion =
                    (version until CURRENT_VERSION).firstOrNull { stepVersion ->
                        migrateFromVersion(stepVersion, json, events)?.also { json = it } == null
                    }

                // Write the file once all migration steps have succeeded.
                val written = failedVersion == null && writeMigratedFile(json)

                Messaging.metadataMigrated.record(
                    Messaging.MetadataMigratedExtra(
                        fromVersion = version,
                        toVersion = failedVersion ?: CURRENT_VERSION,
                        success = written,
                    )
                )
            }
        }

    /**
     * Writes the migrated [json], and returns true if the file was written. Must be called with [migrationLock] held.
     */
    private suspend fun writeMigratedFile(json: JSONObject): Boolean {
        metadataMap = json.messages().toMetadataMap().toMutableMap()
        return withContext(Dispatchers.IO) {
            val written = writeToDisk()
            // Cleared along with the write, so that it matches the file even if this is cancelled.
            migrationPending = !written
            written
        }
    }

    /**
     * Returns the given [json] of the given [version] migrated to the next version, or null if it can't be.
     *
     * Steps may be run again if a later step or the write fails, so they must be safe to repeat.
     */
    private suspend fun migrateFromVersion(version: Int, json: JSONObject, events: NimbusEventStore): JSONObject? =
        when (version) {
            // Records a `blocked` Nimbus event for each message with the legacy `pressed` or `dismissed` flag, which
            // are dropped when the file is written. If the migration is retried, the events are recorded again. That's
            // harmless, as messages are blocked if `blocked` was recorded at least once, however many times.
            1 -> json.takeIf { json.messages().toLegacyBlockedIds().all { recordBlockedEvent(events, it) } }
            // Only reached if CURRENT_VERSION is increased without adding the step from the previous version.
            else -> error("No migration from version $version")
        }

    private suspend fun recordBlockedEvent(events: NimbusEventStore, messageId: String): Boolean =
        try {
            events.recordEventOrThrow(eventId = blockedEventId(messageId)).await()
            true
        } catch (e: NimbusException) {
            logger.error("Unable to migrate the legacy flags of $messageId", e)
            false
        }

    @VisibleForTesting
    internal fun readFromDisk(): Map<String, Message.Metadata> {
        synchronized(diskCacheLock) {
            return readJson()?.messages()?.toMetadataMap() ?: emptyMap()
        }
    }

    /**
     * Reads the metadata JSON for migration. Returns null if the file is absent or unreadable. If the file exists but
     * is unreadable, logs a warning and records telemetry. Storage treats an unreadable file as empty and replaces it
     * on the next successful write.
     */
    private fun readJsonToMigrate(): JSONObject? {
        val json = readJson()
        if (json == null && getFile().baseFile.exists()) {
            logger.warn("Unable to read the message metadata file, which is read as empty")
            Messaging.metadataUnreadable.record()
        }
        return json
    }

    /**
     * Returns the [JSONObject] in the file, or null if there is none, or it is malformed. A version 1 file, a JSON
     * array, is returned as an object with the version under `version` and the array under `messages`, as later
     * versions are.
     */
    private fun readJson(): JSONObject? =
        synchronized(diskCacheLock) {
            getFile().readAndDeserialize {
                when (val json = JSONTokener(it).nextValue()) {
                    // The legacy array has no version, so it's given one, so that it's migrated like any other version.
                    is JSONArray -> JSONObject().put(VERSION_KEY, LEGACY_ARRAY_VERSION).put(MESSAGES_KEY, json)
                    else -> json as? JSONObject
                }
                // Throws for a malformed message, so that the file is read as if there was none.
                ?.also { json -> json.messages().toMetadataMap() }
            }
        }

    private fun JSONObject.messages(): JSONArray = optJSONArray(MESSAGES_KEY) ?: JSONArray()

    /** Returns true if the file was written. */
    @VisibleForTesting
    internal fun writeToDisk(): Boolean {
        synchronized(diskCacheLock) {
            val messages = metadataMap.values.joinToString(",") { it.toJson() }
            return getFile().writeString { """{"$VERSION_KEY":$CURRENT_VERSION,"$MESSAGES_KEY":[$messages]}""" }
        }
    }

    private fun getFile(): AtomicFile {
        return AtomicFile(File(context.filesDir, FILE_NAME))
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
