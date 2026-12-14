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
const MAX_APPLIED_MEMORIES = 10;
const MAX_MEMORY_TEXT_LENGTH = 500;
const MAX_STORED_ANSWERS = 10;

const VALID_STATUSES = new Set(Object.values(RESEARCH_STATUS));
const VALID_STEP_CODES = new Set(Object.values(RESEARCH_STEP_CODES));

function invalidField(field) {
  return new Error(`Research report ${field} is invalid.`);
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

function sanitizePlainValue(value, depth = 0) {
  if (depth > 2) {
    return undefined;
  }
  if (
    value === null ||
    typeof value === "string" ||
    typeof value === "boolean"
  ) {
    return value;
  }
  if (typeof value === "number" && Number.isFinite(value)) {
    return value;
  }
  if (Array.isArray(value)) {
    const items = [];
    for (const item of value.slice(0, 20)) {
      const cleaned = sanitizePlainValue(item, depth + 1);
      if (cleaned !== undefined) {
        items.push(cleaned);
      }
    }
    return items;
  }
  if (value && typeof value === "object") {
    const cleanedObj = {};
    for (const [key, entry] of Object.entries(value)) {
      const cleaned = sanitizePlainValue(entry, depth + 1);
      if (cleaned !== undefined) {
        cleanedObj[key] = cleaned;
      }
    }
    return cleanedObj;
  }
  return undefined;
}

function sanitizeSource(source) {
  if (!source || typeof source !== "object" || Array.isArray(source)) {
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

function sanitizeSources(sources, recoverInvalid) {
  if (!Array.isArray(sources)) {
    if (recoverInvalid) {
      lazy.log.warn("Discarding invalid stored research sources.");
      return [];
    }
    throw invalidField("sources");
  }
  const result = [];
  for (const source of sources) {
    try {
      result.push(sanitizeSource(source));
    } catch (error) {
      if (!recoverInvalid) {
        throw error;
      }
      lazy.log.warn(`Discarding invalid stored research source: ${error}`);
    }
  }
  if (result.length > MAX_STORED_SOURCES) {
    return result.slice(0, MAX_STORED_SOURCES);
  }
  return result;
}

function sanitizeProgressEntry(entry) {
  if (!entry || typeof entry !== "object" || Array.isArray(entry)) {
    throw invalidField("progress entry");
  }
  if (!VALID_STEP_CODES.has(entry.code)) {
    throw invalidField("progress step code");
  }
  const timestamp = nonNegativeIntField(entry.timestamp, "progress timestamp");
  const normalized = {
    code: entry.code,
    timestamp,
  };
  if (entry.data !== undefined) {
    if (
      !entry.data ||
      typeof entry.data !== "object" ||
      Array.isArray(entry.data)
    ) {
      throw invalidField("progress data");
    }
    normalized.data = sanitizePlainValue(entry.data, 0) ?? {};
  }
  return normalized;
}

function sanitizeProgressLog(progressLog, recoverInvalid) {
  if (!Array.isArray(progressLog)) {
    if (recoverInvalid) {
      lazy.log.warn("Discarding invalid stored progress log.");
      return [];
    }
    throw invalidField("progress log");
  }
  const result = [];
  for (const entry of progressLog) {
    try {
      result.push(sanitizeProgressEntry(entry));
    } catch (error) {
      if (!recoverInvalid) {
        throw error;
      }
      lazy.log.warn(`Discarding invalid stored progress entry: ${error}`);
    }
  }
  if (result.length > MAX_PROGRESS_LOG_ENTRIES) {
    return result.slice(-MAX_PROGRESS_LOG_ENTRIES);
  }
  return result;
}

function sanitizeAppliedMemories(memories, recoverInvalid) {
  if (memories == null) {
    return [];
  }
  if (!Array.isArray(memories)) {
    if (recoverInvalid) {
      lazy.log.warn("Discarding invalid stored appliedMemories.");
      return [];
    }
    throw invalidField("appliedMemories");
  }
  const seen = new Set();
  const result = [];
  for (const item of memories) {
    if (typeof item !== "string") {
      if (!recoverInvalid) {
        throw invalidField("appliedMemories");
      }
      continue;
    }
    const cleaned = item.trim().slice(0, MAX_MEMORY_TEXT_LENGTH);
    if (!cleaned || seen.has(cleaned)) {
      continue;
    }
    seen.add(cleaned);
    result.push(cleaned);
    if (result.length >= MAX_APPLIED_MEMORIES) {
      break;
    }
  }
  return result;
}

function sanitizeAnswerItem(item) {
  if (typeof item === "string") {
    return item.trim();
  }
  if (!item || typeof item !== "object" || Array.isArray(item)) {
    return null;
  }
  const cleaned = {};
  for (const key of [
    "question",
    "answer",
    "questionId",
    "optionId",
    "text",
    "freeformText",
  ]) {
    if (item[key] === null) {
      cleaned[key] = null;
    } else if (typeof item[key] === "string") {
      cleaned[key] = item[key].trim();
    }
  }
  for (const key of ["questionIndex", "stepIndex"]) {
    if (Number.isInteger(item[key]) && item[key] >= 0) {
      cleaned[key] = item[key];
    }
  }
  if (typeof item.skipped === "boolean") {
    cleaned.skipped = item.skipped;
  }
  return Object.keys(cleaned).length ? cleaned : null;
}

/**
 * Strips non-serializable fields (such as live Conversation handles) from a
 * report's retry inputs so IndexedDB only stores plain data.
 *
 * @param {?object} runInput - Raw run inputs captured at startReport.
 * @param {string} fallbackTopic - Report topic if runInput.topic is absent.
 * @param {boolean} [recoverInvalid=false] - Whether to drop corrupt fields.
 * @returns {?object}
 */
export function sanitizeRunInput(
  runInput,
  fallbackTopic,
  recoverInvalid = false
) {
  if (runInput == null) {
    return null;
  }
  if (typeof runInput !== "object" || Array.isArray(runInput)) {
    if (recoverInvalid) {
      return null;
    }
    throw invalidField("runInput");
  }
  const topic =
    cleanString(runInput.topic).slice(0, MAX_TOPIC_LENGTH) || fallbackTopic;
  const answers = Array.isArray(runInput.answers)
    ? runInput.answers
        .slice(0, MAX_STORED_ANSWERS)
        .map(sanitizeAnswerItem)
        .filter(item => item !== null && item !== "")
    : [];
  return {
    topic,
    tabs: normalizeTabs(runInput.tabs),
    answers,
    context: cleanString(runInput.context),
    appliedMemories: sanitizeAppliedMemories(
      runInput.appliedMemories,
      recoverInvalid
    ),
  };
}

function sanitizeResearchRecord(report, recoverInvalid = false) {
  if (!report || typeof report !== "object" || Array.isArray(report)) {
    throw invalidField("record");
  }
  const reportId = stringField(report.reportId ?? report.id, "ID");
  const topic = stringField(report.topic, "topic").slice(0, MAX_TOPIC_LENGTH);
  if (!VALID_STATUSES.has(report.status)) {
    throw invalidField("status");
  }
  const phase = VALID_STEP_CODES.has(report.phase)
    ? report.phase
    : RESEARCH_STEP_CODES.GENERATING_QUERIES;
  if (!recoverInvalid && !VALID_STEP_CODES.has(report.phase)) {
    throw invalidField("phase");
  }
  if (typeof report.dismissed !== "boolean") {
    throw invalidField("dismissed state");
  }
  if (report.error != null && typeof report.error !== "string") {
    throw invalidField("error");
  }

  return {
    id: reportId,
    reportId,
    topic,
    shortTitle: stringField(report.shortTitle ?? "", "shortTitle", true),
    reportTitle: stringField(report.reportTitle ?? "", "reportTitle", true),
    question: stringField(report.question ?? topic, "question", true),
    status: report.status,
    phase,
    startedAt: nonNegativeIntField(report.startedAt, "startedAt"),
    finishedAt: nonNegativeIntField(
      report.finishedAt ?? null,
      "finishedAt",
      true
    ),
    durationMs: nonNegativeIntField(report.durationMs ?? 0, "durationMs"),
    sources: sanitizeSources(report.sources ?? [], recoverInvalid),
    pagesRead: nonNegativeIntField(report.pagesRead ?? 0, "pagesRead"),
    progressLog: sanitizeProgressLog(report.progressLog ?? [], recoverInvalid),
    slug: stringField(report.slug ?? "", "slug", true),
    convId: stringField(report.convId ?? "", "convId", true),
    reportUrl: stringField(report.reportUrl ?? "", "reportUrl", true),
    dismissed: report.dismissed,
    error: report.error ?? null,
    appliedMemories: sanitizeAppliedMemories(
      report.appliedMemories,
      recoverInvalid
    ),
    runInput: sanitizeRunInput(report.runInput ?? null, topic, recoverInvalid),
  };
}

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
 * IndexedDB store for Research Agent report metadata and serializable retry
 * inputs, following MonitorStore's lifecycle and shutdown conventions.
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
   * Loads all persisted research reports, newest first, skipping any
   * unrecoverable rows.
   *
   * @returns {Promise<object[]>}
   */
  async listReports() {
    this.#prepareForOperation();
    const db = await this.#ensureDatabase();
    const transaction = db.transaction(REPORT_STORE_NAME, "readonly");
    const transactionComplete = transaction.promiseComplete();
    let records;
    try {
      records = await transaction.objectStore(REPORT_STORE_NAME).getAll();
      await transactionComplete;
    } catch (error) {
      transactionComplete.catch(() => {});
      throw error;
    }

    const reports = [];
    for (const record of records) {
      try {
        reports.push(sanitizeResearchRecord(record, true));
      } catch (error) {
        lazy.log.warn(`Skipping invalid stored research report: ${error}`);
      }
    }
    return reports.sort(
      (first, second) =>
        second.startedAt - first.startedAt ||
        first.reportId.localeCompare(second.reportId)
    );
  }

  /**
   * Persists or updates one research report entry.
   *
   * @param {object} report - Report record with optional serializable runInput.
   * @returns {Promise<void>}
   */
  async saveReport(report) {
    const record = sanitizeResearchRecord(report);
    return this.#queueWrite("saveReport", () =>
      this.#withWriteStore(store => store.put(record))
    );
  }

  /**
   * Deletes a persisted research report by reportId.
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
   * Closes and deletes the underlying IndexedDB database (used in tests).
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
   * Closes the open IndexedDB handle and detaches the shutdown blocker.
   *
   * @returns {Promise<void>}
   */
  async close() {
    await this.#closeDatabaseConnection();
    if (!this.#shuttingDown) {
      this.#removeShutdownBlocker();
    }
  }

  async #closeDatabaseConnection() {
    if (!this.#db && this.#promiseDb) {
      await this.#promiseDb.catch(() => {});
    }

    this.#closeDatabase();
    this.#promiseDb = null;
  }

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

  #prepareForOperation() {
    if (this.#shuttingDown) {
      throw new Error("Research store is shutting down.");
    }
    this.#addShutdownBlocker();
  }

  async #openDatabase() {
    const database = await lazy.IndexedDB.open(
      DB_NAME,
      CURRENT_SCHEMA_VERSION,
      (db, event) => {
        if (!db.objectStoreNames.contains(REPORT_STORE_NAME)) {
          const store = db.createObjectStore(REPORT_STORE_NAME, {
            keyPath: "id",
          });
          store.createIndex(STARTED_AT_INDEX, "startedAt");
          return;
        }

        const store = event.target.transaction.objectStore(REPORT_STORE_NAME);
        if (!store.indexNames.contains(STARTED_AT_INDEX)) {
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

  async #deleteDatabase() {
    try {
      await wrapRequest(lazy.IndexedDB.deleteDatabase(DB_NAME));
      this.#removeDatabaseOnStartup = false;
    } catch (error) {
      this.#removeDatabaseOnStartup = true;
      throw error;
    }
  }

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

  #addShutdownBlocker() {
    if (this.#shutdownBlockerAdded) {
      return;
    }

    this.#shutdownClient.addBlocker(
      "ResearchStore: Shutdown",
      this.#asyncShutdownBlocker,
      {
        fetchState: () => ({
          databaseOpen: !!this.#db,
          shuttingDown: this.#shuttingDown,
          pendingWrites: Array.from(this.#pendingWrites, pendingWrite => ({
            operation: pendingWrite.operation,
            state: pendingWrite.startedAt === null ? "queued" : "active",
            pendingForMs: Date.now() - pendingWrite.queuedAt,
          })),
        }),
      }
    );
    this.#shutdownBlockerAdded = true;
  }

  #removeShutdownBlocker() {
    if (!this.#shutdownBlockerAdded) {
      return;
    }

    this.#shutdownClient.removeBlocker(this.#asyncShutdownBlocker);
    this.#shutdownBlockerAdded = false;
  }

  get #removeDatabaseOnStartup() {
    return Services.prefs.getBoolPref(
      `${PREF_BRANCH}.removeDatabaseOnStartup`,
      false
    );
  }

  set #removeDatabaseOnStartup(value) {
    Services.prefs.setBoolPref(`${PREF_BRANCH}.removeDatabaseOnStartup`, value);
  }

  get databaseName() {
    return DB_NAME;
  }

  get databaseVersion() {
    return CURRENT_SCHEMA_VERSION;
  }

  get objectStoreName() {
    return REPORT_STORE_NAME;
  }
}

const ResearchStore = new ResearchStoreImpl();
export { ResearchStore, ResearchStoreImpl };
