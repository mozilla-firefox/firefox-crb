/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

import {
  MAX_TOPIC_LENGTH,
  RESEARCH_STATUS,
  RESEARCH_STEP_CODES,
  cleanString,
  normalizeTabs,
} from "moz-src:///browser/components/aiwindow/models/agents/Research.sys.mjs";
import { isAllowedURLProtocol } from "moz-src:///browser/components/aiwindow/models/SecurityProperties.sys.mjs";
import { XPCOMUtils } from "resource://gre/modules/XPCOMUtils.sys.mjs";

const lazy = XPCOMUtils.declareLazy({
  AsyncShutdown: "resource://gre/modules/AsyncShutdown.sys.mjs",
  IndexedDB: "resource://gre/modules/IndexedDB.sys.mjs",
  log: () =>
    console.createInstance({
      logModule: "ResearchStore",
      maxLogLevelPref: "browser.smartwindow.researchStore.logLevel",
    }),
});

const CURRENT_SCHEMA_VERSION = 1;
const DB_NAME = "research-store";
const REPORT_STORE_NAME = "reports";
const STARTED_AT_INDEX = "startedAt";
const PREF_BRANCH = "browser.smartwindow.researchStore";

export const MAX_PROGRESS_LOG_ENTRIES = 100;
export const MAX_STORED_SOURCES = 100;
const MAX_STORED_ANSWERS = 10;
const MAX_PLAIN_VALUE_DEPTH = 2;
const MAX_PLAIN_ENTRIES = 20;

const VALID_STATUSES = new Set(Object.values(RESEARCH_STATUS));
const VALID_STEP_CODES = new Set(Object.values(RESEARCH_STEP_CODES));
const ANSWER_STRING_KEYS = [
  "question",
  "answer",
  "questionId",
  "optionId",
  "text",
  "freeformText",
];
const ANSWER_INDEX_KEYS = ["questionIndex", "stepIndex"];

// Field validators. Each returns the cleaned value or throws.

function invalidField(field) {
  return new Error(`Research report ${field} is invalid.`);
}

/**
 * Whether a value is an ordinary object, as opposed to an array, null, or a
 * built-in such as a Date or AbortController. Checked by tag rather than
 * prototype so objects created in another global, such as a test scope, still
 * count.
 *
 * @param {any} value
 * @returns {boolean}
 */
function isPlainObject(value) {
  return Object.prototype.toString.call(value) === "[object Object]";
}

function stringField(value, field, allowEmpty = false) {
  if (typeof value !== "string" || (!allowEmpty && !value.trim())) {
    throw invalidField(field);
  }
  return value.trim();
}

function nonNegativeIntField(value, field, nullable = false) {
  if (nullable && value == null) {
    return null;
  }
  if (!Number.isInteger(value) || value < 0) {
    throw invalidField(field);
  }
  return value;
}

// Structured-clone-safe copies of free-form progress data.

/**
 * Keeps only primitives, arrays, and plain objects, so live objects such as
 * functions never reach IndexedDB.
 *
 * @param {any} value
 * @param {number} [depth]
 * @returns {any} The sanitized value, or undefined to drop it.
 */
function sanitizePlainValue(value, depth = 0) {
  if (depth > MAX_PLAIN_VALUE_DEPTH) {
    return undefined;
  }
  if (
    value === null ||
    typeof value === "string" ||
    typeof value === "boolean" ||
    (typeof value === "number" && Number.isFinite(value))
  ) {
    return value;
  }
  if (Array.isArray(value)) {
    return sanitizePlainArray(value, depth);
  }
  if (isPlainObject(value)) {
    return sanitizePlainObject(value, depth);
  }
  return undefined;
}

function sanitizePlainArray(array, depth) {
  return array
    .slice(0, MAX_PLAIN_ENTRIES)
    .map(item => sanitizePlainValue(item, depth + 1))
    .filter(item => item !== undefined);
}

function sanitizePlainObject(object, depth) {
  const cleaned = {};
  for (const [key, entry] of Object.entries(object).slice(
    0,
    MAX_PLAIN_ENTRIES
  )) {
    const value = sanitizePlainValue(entry, depth + 1);
    if (value !== undefined) {
      cleaned[key] = value;
    }
  }
  return cleaned;
}

// List entries. An invalid entry is dropped rather than rejecting the report.

/**
 * Sanitizes each entry of a list, dropping entries that fail.
 *
 * @param {any} list
 * @param {Function} sanitizeEntry - Throws for an invalid entry.
 * @param {string} field - Field name for log messages.
 * @returns {Array}
 */
function sanitizeList(list, sanitizeEntry, field) {
  if (!Array.isArray(list)) {
    lazy.log.warn(`Discarding invalid research ${field}.`);
    return [];
  }
  const result = [];
  for (const entry of list) {
    try {
      result.push(sanitizeEntry(entry));
    } catch (error) {
      lazy.log.warn(`Discarding invalid research ${field} entry: ${error}`);
    }
  }
  return result;
}

function sanitizeSource(source) {
  if (!isPlainObject(source)) {
    throw invalidField("source");
  }
  const url = stringField(source.url, "source URL");
  if (!isAllowedURLProtocol(url)) {
    throw invalidField("source URL");
  }
  const entry = {
    id: stringField(source.id, "source ID"),
    url,
    title: stringField(source.title ?? url, "source title", true) || url,
    extracted: Boolean(source.extracted),
  };
  if (Number.isInteger(source.seenCount) && source.seenCount >= 1) {
    entry.seenCount = source.seenCount;
  }
  return entry;
}

/**
 * Caps the stored sources, always keeping the extracted ones, which are the
 * sources the Tasks page lists, and filling the rest in their original order.
 *
 * @param {object[]} sources
 * @returns {object[]}
 */
function capSourcesKeepingExtracted(sources) {
  const extractedCount = sources.filter(source => source.extracted).length;
  let room = MAX_STORED_SOURCES - extractedCount;
  return sources.filter(source => {
    if (source.extracted) {
      return true;
    }
    if (room > 0) {
      room -= 1;
      return true;
    }
    return false;
  });
}

function sanitizeProgressEntry(entry) {
  if (!isPlainObject(entry)) {
    throw invalidField("progress entry");
  }
  if (!VALID_STEP_CODES.has(entry.code)) {
    throw invalidField("progress step code");
  }
  const normalized = {
    code: entry.code,
    timestamp: nonNegativeIntField(entry.timestamp, "progress timestamp"),
  };
  if (entry.data !== undefined) {
    if (!isPlainObject(entry.data)) {
      throw invalidField("progress data");
    }
    normalized.data = sanitizePlainValue(entry.data);
  }
  return normalized;
}

function sanitizeAppliedMemory(memory) {
  return stringField(memory, "applied memory");
}

/**
 * Accepts the answer shapes ResearchAgent takes: a plain string, or an object
 * from the clarifying card or scoping contract.
 *
 * @param {string|object} item
 * @returns {string|object}
 */
function sanitizeAnswer(item) {
  if (typeof item === "string") {
    return stringField(item, "answer");
  }
  if (!isPlainObject(item)) {
    throw invalidField("answer");
  }
  return sanitizeAnswerObject(item);
}

function sanitizeAnswerObject(item) {
  const cleaned = {};
  for (const key of ANSWER_STRING_KEYS) {
    if (item[key] === null) {
      cleaned[key] = null;
    } else if (typeof item[key] === "string") {
      cleaned[key] = item[key].trim();
    }
  }
  for (const key of ANSWER_INDEX_KEYS) {
    if (Number.isInteger(item[key]) && item[key] >= 0) {
      cleaned[key] = item[key];
    }
  }
  if (typeof item.skipped === "boolean") {
    cleaned.skipped = item.skipped;
  }
  if (!Object.keys(cleaned).length) {
    throw invalidField("answer");
  }
  return cleaned;
}

// Report records.

/**
 * Keeps only the plain-data retry inputs of a report, dropping live objects
 * such as the starting Conversation.
 *
 * @param {?object} runInput - Run inputs captured at startReport.
 * @param {string} fallbackTopic - Report topic if runInput.topic is absent.
 * @returns {?{topic: string, tabs: Array, answers: Array, context: string}}
 */
function sanitizeRunInput(runInput, fallbackTopic) {
  if (!isPlainObject(runInput)) {
    return null;
  }
  const answers = Array.isArray(runInput.answers)
    ? runInput.answers.slice(0, MAX_STORED_ANSWERS)
    : [];
  return {
    topic:
      cleanString(runInput.topic).slice(0, MAX_TOPIC_LENGTH) || fallbackTopic,
    tabs: normalizeTabs(runInput.tabs),
    answers: sanitizeList(answers, sanitizeAnswer, "answer"),
    context: cleanString(runInput.context),
  };
}

/**
 * Throws if a field that decides how the report is shown is invalid.
 *
 * @param {object} report
 */
function assertValidReportState(report) {
  if (!VALID_STATUSES.has(report.status)) {
    throw invalidField("status");
  }
  if (!VALID_STEP_CODES.has(report.phase)) {
    throw invalidField("phase");
  }
  if (typeof report.dismissed !== "boolean") {
    throw invalidField("dismissed state");
  }
  if (report.error != null && typeof report.error !== "string") {
    throw invalidField("error");
  }
}

function sanitizeTiming(report) {
  return {
    startedAt: nonNegativeIntField(report.startedAt, "startedAt"),
    finishedAt: nonNegativeIntField(
      report.finishedAt ?? null,
      "finishedAt",
      true
    ),
    durationMs: nonNegativeIntField(report.durationMs ?? 0, "durationMs"),
  };
}

/**
 * Sanitizes the display text shown for a report.
 *
 * @param {object} report
 * @param {string} topic - The report's sanitized topic.
 * @returns {object}
 */
function sanitizeTitles(report, topic) {
  return {
    shortTitle: stringField(report.shortTitle ?? "", "shortTitle", true),
    reportTitle: stringField(report.reportTitle ?? "", "reportTitle", true),
    question: stringField(report.question ?? topic, "question", true),
  };
}

/**
 * Sanitizes what a run gathered: its sources and progress.
 *
 * @param {object} report
 * @returns {object}
 */
function sanitizeResults(report) {
  return {
    sources: capSourcesKeepingExtracted(
      sanitizeList(report.sources ?? [], sanitizeSource, "source")
    ),
    pagesRead: nonNegativeIntField(report.pagesRead ?? 0, "pagesRead"),
    progressLog: sanitizeList(
      report.progressLog ?? [],
      sanitizeProgressEntry,
      "progress"
    ).slice(-MAX_PROGRESS_LOG_ENTRIES),
  };
}

/**
 * Sanitizes the references to the Smart Page a finished report was saved to.
 * They are empty until the report is ready.
 *
 * @param {object} report
 * @returns {object}
 */
function sanitizeSmartPage(report) {
  return {
    slug: stringField(report.slug ?? "", "slug", true),
    convId: stringField(report.convId ?? "", "convId", true),
    reportUrl: stringField(report.reportUrl ?? "", "reportUrl", true),
  };
}

/**
 * Validates a report for storage. Invalid top-level fields reject the whole
 * record, while invalid entries in its lists are dropped.
 *
 * Saving and loading share this policy. A rejected save is logged by
 * ResearchAgent and the report stays in memory; a rejected stored record is
 * skipped on load. Dropping a bad list entry rather than the report keeps one
 * bad source from stopping every later save of that report.
 *
 * @param {object} report
 * @returns {object}
 */
function sanitizeResearchRecord(report) {
  if (!isPlainObject(report)) {
    throw invalidField("record");
  }
  assertValidReportState(report);
  const reportId = stringField(report.reportId ?? report.id, "ID");
  const topic = stringField(report.topic, "topic").slice(0, MAX_TOPIC_LENGTH);
  return {
    id: reportId,
    reportId,
    topic,
    status: report.status,
    phase: report.phase,
    dismissed: report.dismissed,
    error: report.error ?? null,
    ...sanitizeTiming(report),
    ...sanitizeTitles(report, topic),
    ...sanitizeResults(report),
    ...sanitizeSmartPage(report),
    appliedMemories: sanitizeList(
      report.appliedMemories ?? [],
      sanitizeAppliedMemory,
      "applied memory"
    ),
    runInput: sanitizeRunInput(report.runInput, topic),
  };
}

/**
 * Sanitizes records read from IndexedDB, skipping any that can't be used.
 *
 * @param {object[]} records
 * @returns {object[]}
 */
function sanitizeStoredRecords(records) {
  const reports = [];
  for (const record of records) {
    try {
      reports.push(sanitizeResearchRecord(record));
    } catch (error) {
      lazy.log.warn(`Skipping invalid stored research report: ${error}`);
    }
  }
  return reports;
}

function compareNewestFirst(first, second) {
  return (
    second.startedAt - first.startedAt ||
    first.reportId.localeCompare(second.reportId)
  );
}

// IndexedDB helpers.

function wrapRequest(request) {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function isNewerSchemaError(error) {
  return error?.name === "VersionError";
}

/**
 * Persists Research Agent report metadata and serializable retry inputs,
 * following MonitorStore's lifecycle and shutdown conventions.
 *
 * ResearchAgent keeps the live copy of each report in memory and reads this
 * store only once, at startup.
 */
class ResearchStoreImpl {
  #asyncShutdownBlocker;
  #db = null;
  #pendingWrites = new Set();
  #promiseDb = null;
  #promiseWrite = Promise.resolve();
  #shutdownClient;
  #shutdownBlockerAdded = false;
  #shuttingDown = false;

  /**
   * @param {object} [shutdownClient] - AsyncShutdown phase client.
   */
  constructor(shutdownClient = lazy.AsyncShutdown.profileBeforeChange) {
    this.#shutdownClient = shutdownClient;
    this.#asyncShutdownBlocker = async () => {
      this.#shuttingDown = true;
      try {
        await this.#promiseWrite;
        this.#closeDatabase();
      } finally {
        this.#shutdownBlockerAdded = false;
      }
    };
  }

  /**
   * Loads all stored reports, newest first, skipping invalid records. Writes
   * queued before this call are reflected in the result.
   *
   * @returns {Promise<object[]>}
   */
  async listReports() {
    this.#prepareForOperation();
    await this.#promiseWrite;
    const records = await this.#readAllRecords();
    return sanitizeStoredRecords(records).sort(compareNewestFirst);
  }

  /**
   * Adds or replaces a report. The record is snapshotted synchronously, so
   * later mutations of `report` do not affect the queued write.
   *
   * @param {object} report - Report record with an optional runInput.
   * @returns {Promise<void>}
   */
  async saveReport(report) {
    const record = sanitizeResearchRecord(report);
    return this.#queueWrite("saveReport", () =>
      this.#withWriteStore(store => store.put(record))
    );
  }

  /**
   * Removes a report. Writes queued before it still run first, so an earlier
   * save cannot bring the report back.
   *
   * @param {string} reportId
   * @returns {Promise<void>}
   */
  async deleteReport(reportId) {
    const id = stringField(reportId, "ID");
    return this.#queueWrite("deleteReport", () =>
      this.#withWriteStore(store => store.delete(id))
    );
  }

  /**
   * Closes and deletes the whole database once queued writes finish.
   *
   * @returns {Promise<void>}
   */
  async destroyDatabase() {
    return this.#queueWrite("destroyDatabase", async () => {
      await this.#closeDatabaseConnection();
      await this.#deleteDatabase();
      this.#promiseDb = null;
    });
  }

  /**
   * Closes the database connection once queued writes finish. The next
   * operation reopens it. Only tests call this, to simulate a restart; at
   * shutdown the blocker closes the database itself.
   *
   * @returns {Promise<void>}
   */
  async close() {
    if (this.#shuttingDown) {
      await this.#closeDatabaseConnection();
      return;
    }
    const closed = this.#queueWrite("close", () =>
      this.#closeDatabaseConnection()
    );
    const lastWrite = this.#promiseWrite;
    await closed;
    // Writes queued while closing reopen the database, so they still need
    // the shutdown blocker.
    if (this.#promiseWrite === lastWrite) {
      this.#removeShutdownBlocker();
    }
  }

  /**
   * Reads every raw record in the object store.
   *
   * @returns {Promise<object[]>}
   */
  async #readAllRecords() {
    const db = await this.#ensureDatabase();
    const transaction = db.transaction(REPORT_STORE_NAME, "readonly");
    const transactionComplete = transaction.promiseComplete();
    try {
      const records = await transaction.objectStore(REPORT_STORE_NAME).getAll();
      await transactionComplete;
      return records;
    } catch (error) {
      transactionComplete.catch(() => {});
      throw error;
    }
  }

  /**
   * Waits for a connection that is still opening, then closes it.
   */
  async #closeDatabaseConnection() {
    if (!this.#db && this.#promiseDb) {
      await this.#promiseDb.catch(() => {});
    }

    this.#closeDatabase();
    this.#promiseDb = null;
  }

  /**
   * Runs `callback` in a readwrite transaction, aborting it on failure.
   *
   * @param {function(object): Promise<any>} callback - Receives the store.
   */
  async #withWriteStore(callback) {
    const db = await this.#ensureDatabase();
    const transaction = db.transaction(REPORT_STORE_NAME, "readwrite");
    const transactionComplete = transaction.promiseComplete();
    try {
      await callback(transaction.objectStore(REPORT_STORE_NAME));
      await transactionComplete;
    } catch (error) {
      transactionComplete.catch(() => {});
      try {
        transaction.abort();
      } catch (_) {}
      throw error;
    }
  }

  /**
   * Runs `task` after every previously queued write, and tracks it for the
   * shutdown blocker. A failed task does not block later ones.
   *
   * @param {string} operation - Name reported in shutdown diagnostics.
   * @param {function(): Promise<any>} task
   * @returns {Promise<any>} Settles with the task's own result.
   */
  #queueWrite(operation, task) {
    this.#prepareForOperation();
    const pendingWrite = {
      operation,
      queuedAt: Date.now(),
      startedAt: null,
    };
    this.#pendingWrites.add(pendingWrite);
    const runTask = () => {
      pendingWrite.startedAt = Date.now();
      return task();
    };
    const promise = this.#promiseWrite.then(runTask, runTask);
    this.#promiseWrite = promise
      .finally(() => {
        this.#pendingWrites.delete(pendingWrite);
      })
      .catch(() => {});
    return promise;
  }

  /**
   * Rejects new work once shutdown has started, and otherwise makes sure the
   * shutdown blocker is registered.
   */
  #prepareForOperation() {
    if (this.#shuttingDown) {
      throw new Error("Research store is shutting down.");
    }
    this.#addShutdownBlocker();
  }

  /**
   * Opens the database, creating the object store on first use.
   *
   * @returns {Promise<IDBDatabase>}
   */
  async #openDatabase() {
    const database = await lazy.IndexedDB.open(
      DB_NAME,
      CURRENT_SCHEMA_VERSION,
      db => {
        if (!db.objectStoreNames.contains(REPORT_STORE_NAME)) {
          const store = db.createObjectStore(REPORT_STORE_NAME, {
            keyPath: "id",
          });
          store.createIndex(STARTED_AT_INDEX, "startedAt");
        }
      }
    );

    if (this.#shuttingDown && !this.#pendingWrites.size) {
      try {
        database.close();
      } catch (error) {
        lazy.log.warn(`Error closing database: ${error.message}`);
      }
      throw new Error("Research store is shutting down.");
    }

    this.#db = database;
    this.#db.onversionchange = () => {
      this.#closeDatabase();
      this.#promiseDb = null;
    };
    this.#db.onclose = () => {
      this.#db = null;
      this.#promiseDb = null;
    };
    return this.#db;
  }

  /**
   * Returns the open database, opening it at most once at a time. Deletes it
   * first if an earlier delete failed.
   *
   * @returns {Promise<IDBDatabase>}
   */
  async #ensureDatabase() {
    if (this.#promiseDb) {
      return this.#promiseDb;
    }

    this.#promiseDb = (async () => {
      if (this.#removeDatabaseOnStartup) {
        this.#closeDatabase();
        await this.#deleteDatabase();
      }

      try {
        return await this.#openDatabase();
      } catch (error) {
        if (isNewerSchemaError(error)) {
          throw new Error(
            `Research store schema version is newer than supported version ${CURRENT_SCHEMA_VERSION}.`
          );
        }
        lazy.log.warn(`Error opening database: ${error}`);
        throw error;
      }
    })().catch(error => {
      this.#closeDatabase();
      this.#promiseDb = null;
      throw error;
    });

    return this.#promiseDb;
  }

  /**
   * Deletes the database, remembering a failure so the next open retries.
   */
  async #deleteDatabase() {
    try {
      await wrapRequest(lazy.IndexedDB.deleteDatabase(DB_NAME));
      this.#removeDatabaseOnStartup = false;
    } catch (error) {
      this.#removeDatabaseOnStartup = true;
      throw error;
    }
  }

  /**
   * Closes the current connection, if any, without waiting.
   */
  #closeDatabase() {
    if (!this.#db) {
      return;
    }

    const db = this.#db;
    db.onversionchange = null;
    db.onclose = null;
    try {
      db.close();
    } catch (error) {
      lazy.log.warn(`Error closing database: ${error.message}`);
    }
    this.#db = null;
  }

  /**
   * Registers the blocker that holds shutdown until queued writes finish.
   */
  #addShutdownBlocker() {
    if (this.#shutdownBlockerAdded) {
      return;
    }

    this.#shutdownClient.addBlocker(
      "ResearchStore: Shutdown",
      this.#asyncShutdownBlocker,
      { fetchState: () => this.#shutdownState() }
    );
    this.#shutdownBlockerAdded = true;
  }

  /**
   * Diagnostics for a hung shutdown. Reports hold private browsing data, so
   * only operation names and timings are exposed.
   *
   * @returns {object}
   */
  #shutdownState() {
    return {
      databaseOpen: !!this.#db,
      shuttingDown: this.#shuttingDown,
      pendingWrites: Array.from(this.#pendingWrites, pendingWrite => ({
        operation: pendingWrite.operation,
        state: pendingWrite.startedAt === null ? "queued" : "active",
        pendingForMs: Date.now() - pendingWrite.queuedAt,
      })),
    };
  }

  /**
   * Unregisters the shutdown blocker.
   */
  #removeShutdownBlocker() {
    if (!this.#shutdownBlockerAdded) {
      return;
    }

    this.#shutdownClient.removeBlocker(this.#asyncShutdownBlocker);
    this.#shutdownBlockerAdded = false;
  }

  /**
   * Whether an earlier delete failed and must be retried before opening.
   *
   * @type {boolean}
   */
  get #removeDatabaseOnStartup() {
    return Services.prefs.getBoolPref(
      `${PREF_BRANCH}.removeDatabaseOnStartup`,
      false
    );
  }

  set #removeDatabaseOnStartup(value) {
    Services.prefs.setBoolPref(`${PREF_BRANCH}.removeDatabaseOnStartup`, value);
  }

  /** @type {string} Database name, for tests that open it directly. */
  get databaseName() {
    return DB_NAME;
  }

  /** @type {number} Database version, for tests that open it directly. */
  get databaseVersion() {
    return CURRENT_SCHEMA_VERSION;
  }

  /** @type {string} Object store name, for tests that open it directly. */
  get objectStoreName() {
    return REPORT_STORE_NAME;
  }
}

const ResearchStore = new ResearchStoreImpl();
export { ResearchStore, ResearchStoreImpl };
