/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

import {
  MAX_TOPIC_LENGTH,
  RESEARCH_STATUS,
  RESEARCH_STEP_CODES,
  Research,
  cleanString,
  createDefaultDeps,
  deriveShortTitle,
  isAbortError,
  normalizeTabs,
} from "moz-src:///browser/components/aiwindow/models/agents/Research.sys.mjs";
import { EventEmitter } from "resource://gre/modules/EventEmitter.sys.mjs";
import { XPCOMUtils } from "resource://gre/modules/XPCOMUtils.sys.mjs";

export {
  MAX_SEARCH_QUERIES,
  MAX_PAGE_SELECTIONS,
  MAX_SELECTED_TABS,
  MAX_LOOP_ITERATIONS,
  MAX_TOPIC_LENGTH,
  MAX_PAGE_CONTENT_CHARS,
  MAX_SNIPPET_CHARS,
  MAX_REPORT_SOURCES,
  RESEARCH_DECISIONS,
  RESEARCH_STATUS,
  RESEARCH_STEP_CODES,
  RESEARCH_PROMPTS,
  normalizeTabs,
  formatClarifyingAnswers,
  Research,
} from "moz-src:///browser/components/aiwindow/models/agents/Research.sys.mjs";

const lazy = XPCOMUtils.declareLazy({
  AITAB_PAGE_DELETED_TOPIC:
    "moz-src:///browser/components/aiwindow/models/aitab/AITab.sys.mjs",
  AITabStore:
    "moz-src:///browser/components/aiwindow/ui/modules/AITabStore.sys.mjs",
  AIWindow:
    "moz-src:///browser/components/aiwindow/ui/modules/AIWindow.sys.mjs",
  ResearchStore:
    "moz-src:///browser/components/aiwindow/models/agents/ResearchStore.sys.mjs",
  log: () =>
    console.createInstance({
      logModule: "ResearchAgent",
      maxLogLevelPref: "browser.smartwindow.research.logLevel",
    }),
});

export const MAX_ACTIVE_REPORTS = 15;
export const RESEARCH_UPDATE_EVENT = "research:update";
export const PREF_RESEARCH_ENABLED = "browser.smartwindow.research.enabled";

const SHUTDOWN_TOPIC = "quit-application-shutdown";

/**
 * Thrown when startReport or retry is called while at the active report limit.
 */
export class ResearchLimitError extends Error {
  constructor(activeCount, limit = MAX_ACTIVE_REPORTS) {
    super(`Active research report limit reached (${activeCount}/${limit}).`);
    this.name = "ResearchLimitError";
    this.code = "limit_reached";
    this.activeCount = activeCount;
    this.limit = limit;
  }
}

/**
 * Thrown when startReport or retry is called while the research pref is off.
 */
export class ResearchDisabledError extends Error {
  constructor() {
    super("Research agent is disabled.");
    this.name = "ResearchDisabledError";
    this.code = "disabled";
  }
}

/**
 * Thrown when startReport or retry is called while Smart Window is blocked
 * by AI Controls.
 */
export class ResearchBlockedError extends Error {
  constructor() {
    super("Smart Window is blocked by AI Controls.");
    this.name = "ResearchBlockedError";
    this.code = "blocked";
  }
}

/**
 * @typedef {object} ResearchTabInput
 * @property {string} url - Tab URL.
 * @property {string} [title] - Tab title.
 */

/**
 * @typedef {object} ResearchAnswerInput
 * @property {string} [question] - Natural-language question text.
 * @property {string} [answer] - Natural-language answer text.
 * @property {string} [questionId] - Question identifier from clarifying card.
 * @property {number} [questionIndex] - Zero-based index from clarifying card.
 * @property {number} [stepIndex] - Zero-based index from scoping contract.
 * @property {?string} [optionId] - Selected option id, or null for custom/skip.
 * @property {string} [text] - Option label or custom text from clarifying card.
 * @property {string} [freeformText] - Custom text from scoping contract.
 * @property {boolean} [skipped] - Whether the question was skipped.
 */

/**
 * @typedef {object} ResearchSource
 * @property {string} id - Stable source identifier (e.g. result_1 or tab_1).
 * @property {string} url - Source URL.
 * @property {string} title - Display source title.
 * @property {boolean} [extracted] - Whether page content was extracted.
 */

/**
 * @typedef {object} ResearchProgressEntry
 * @property {string} code - One of RESEARCH_STEP_CODES.
 * @property {number} timestamp - Epoch ms.
 * @property {object} [data] - Structured step data for Fluent formatting.
 */

/**
 * @typedef {object} ResearchReportRecord
 * @property {string} id - Alias for reportId (kept for Scoping doc parity).
 * @property {string} reportId - Unique report run identifier.
 * @property {string} topic - User-supplied research topic.
 * @property {string} shortTitle - Short display title while running.
 * @property {string} reportTitle - Generated report headline once ready.
 * @property {string} question - Generated question shown on the Tasks card.
 * @property {string} status - One of RESEARCH_STATUS.
 * @property {string} phase - Latest step code from RESEARCH_STEP_CODES.
 * @property {number} startedAt - Epoch ms when the run started.
 * @property {?number} finishedAt - Epoch ms when the run ended, or null.
 * @property {number} durationMs - Elapsed run duration in milliseconds.
 * @property {ResearchSource[]} sources - Discovered and read sources.
 * @property {number} pagesRead - Count of successfully extracted pages.
 * @property {ResearchProgressEntry[]} progressLog - Ordered step log entries.
 * @property {string} slug - Stored AITab slug once persisted.
 * @property {string} convId - Saved backing research conversation id.
 * @property {string} reportUrl - Viewer URL (about:smartpage?page=...) once ready.
 * @property {boolean} dismissed - Whether the status bar was dismissed.
 * @property {?string} error - Error message when status is failed, else null.
 * @property {string[]} appliedMemories - Memories applied to this report.
 */

function cloneReport(record) {
  if (!record) {
    return null;
  }
  return {
    ...record,
    sources: record.sources.map(source => ({ ...source })),
    progressLog: record.progressLog.map(entry => ({
      ...entry,
      data: entry.data ? { ...entry.data } : undefined,
    })),
    appliedMemories: [...record.appliedMemories],
  };
}

/**
 * Whether a report is creating or running.
 *
 * @param {ResearchReportRecord} record
 * @returns {boolean}
 */
function isActiveReport(record) {
  return (
    record.status === RESEARCH_STATUS.CREATING ||
    record.status === RESEARCH_STATUS.RUNNING
  );
}

/**
 * The run fields a report starts with, both when it is created and when it is
 * retried.
 *
 * @param {number} startedAt - Epoch ms.
 * @returns {object}
 */
function newRunState(startedAt) {
  return {
    status: RESEARCH_STATUS.CREATING,
    phase: RESEARCH_STEP_CODES.GENERATING_QUERIES,
    startedAt,
    finishedAt: null,
    durationMs: 0,
    sources: [],
    pagesRead: 0,
    progressLog: [],
    slug: "",
    convId: "",
    reportUrl: "",
    reportTitle: "",
    dismissed: false,
    error: null,
  };
}

/**
 * Moves a report into a final state and shows its status bar again.
 *
 * @param {ResearchReportRecord} record
 * @param {string} status - One of RESEARCH_STATUS.
 * @param {string} phase - One of RESEARCH_STEP_CODES.
 * @param {number} [finishedAt] - Epoch ms.
 */
function markFinished(record, status, phase, finishedAt = Date.now()) {
  record.status = status;
  record.phase = phase;
  record.finishedAt = finishedAt;
  record.durationMs = Math.max(0, finishedAt - record.startedAt);
  record.dismissed = false;
}

/**
 * Marks a report ready with the result of its run.
 *
 * @param {ResearchReportRecord} record
 * @param {object} result - What Research.runLoop() resolved with.
 */
function markCompleted(record, result) {
  markFinished(record, RESEARCH_STATUS.READY, RESEARCH_STEP_CODES.COMPLETED);
  record.reportTitle = result.reportTitle || record.shortTitle;
  record.slug = result.slug;
  record.convId = result.convId || "";
  record.reportUrl = result.reportUrl;
  record.sources = result.sources;
  record.pagesRead = result.pagesRead;
}

/**
 * Marks a report failed and logs the error in its progress.
 *
 * @param {ResearchReportRecord} record
 * @param {any} error
 */
function markFailed(record, error) {
  record.error = error?.message ?? String(error);
  markFinished(record, RESEARCH_STATUS.FAILED, RESEARCH_STEP_CODES.FAILED);
  record.progressLog.push({
    code: RESEARCH_STEP_CODES.FAILED,
    data: { error: record.error },
    timestamp: record.finishedAt,
  });
}

/**
 * Marks a report whose run was cut off by a browser restart as stopped. It
 * keeps its last recorded duration rather than counting the time the browser
 * was closed.
 *
 * @param {ResearchReportRecord} record
 */
function markInterrupted(record) {
  markFinished(
    record,
    RESEARCH_STATUS.STOPPED,
    RESEARCH_STEP_CODES.STOPPED,
    record.startedAt + record.durationMs
  );
  record.progressLog.push({
    code: RESEARCH_STEP_CODES.STOPPED,
    data: { interrupted: true },
    timestamp: Date.now(),
  });
}

/**
 * Retry inputs for a stored report saved without any.
 *
 * @param {string} topic
 * @returns {object}
 */
function defaultRunInput(topic) {
  return { topic, tabs: [], answers: [], context: "" };
}

/**
 * Parent-process manager for Research Agent runs, matching MonitorAgent's
 * singleton manager convention.
 *
 * The in-memory registry is the source of truth while Firefox runs: every
 * read and limit check uses it, and every change is made there first, then
 * written to ResearchStore. ResearchStore is only read once, on the first
 * call after startup; each public method awaits that load so none of them
 * can see a half-loaded registry. Runs interrupted by a restart are marked
 * as stopped during the load.
 *
 * Exposes the contract shared with Smart Window frontend surfaces (smartbar
 * /research command, status bar, and Tasks page):
 *   - startReport({ topic, tabs, answers, context, conversation })
 *   - stop(reportId)
 *   - retry(reportId)
 *   - dismiss(reportId)
 *   - getReport(reportId)
 *   - listReports()
 *   - deleteReport(reportId)
 *   - countActiveReports()
 *   - on("research:update", cb) / off("research:update", cb)
 */
class ResearchAgentService {
  #emitter = new EventEmitter();
  /** @type {Map<string, ResearchReportRecord>} */
  #reports = new Map();
  /** @type {Map<string, object>} */
  #runInputs = new Map();
  /** @type {Map<string, AbortController>} */
  #controllers = new Map();
  /** @type {Map<string, Promise<void>>} */
  #activePromises = new Map();
  /** @type {?Promise<void>} */
  #loadPromise = null;
  #depsOverride = null;
  #maxActiveReports = MAX_ACTIVE_REPORTS;
  #isBlockedFn = null;
  #observersAttached = false;

  #observer = {
    observe: (_subject, topic) => {
      if (topic === SHUTDOWN_TOPIC) {
        this.uninit();
      }
    },
  };

  #watchingPageDeletions = false;

  #pageDeletedObserver = {
    observe: (_subject, _topic, slug) => this.#onPageDeleted(slug),
  };

  /**
   * Whether the research feature flag is enabled (defaults to false).
   *
   * @returns {boolean}
   */
  get isEnabled() {
    return Services.prefs.getBoolPref(PREF_RESEARCH_ENABLED, false);
  }

  /**
   * Whether Smart Window is blocked by AI Controls.
   *
   * @returns {boolean}
   */
  get isBlocked() {
    if (typeof this.#isBlockedFn === "function") {
      return Boolean(this.#isBlockedFn());
    }
    return Boolean(lazy.AIWindow.isBlocked);
  }

  /**
   * Cancels all in-flight research reports when Smart Window is blocked by
   * AI Controls.
   *
   * @returns {Promise<number>} Number of active reports stopped.
   */
  async onBlockedStateChanged() {
    if (!this.isBlocked) {
      return 0;
    }
    return this.#stopAllActive("Blocked by AI Controls");
  }

  /**
   * Aborts all in-flight runs and removes lifecycle observers on shutdown.
   */
  uninit() {
    for (const controller of this.#controllers.values()) {
      controller.abort(new DOMException("Shutting down", "AbortError"));
    }
    this.#controllers.clear();
    this.#detachObservers();
  }

  on(event, listener) {
    this.#emitter.on(event, listener);
  }

  off(event, listener) {
    this.#emitter.off(event, listener);
  }

  /**
   * Number of research reports currently in creating or running status.
   *
   * @returns {Promise<number>}
   */
  async countActiveReports() {
    await this.#ensureLoaded();
    return this.#countActiveReportsSync();
  }

  /**
   * Starts a background Phase 2 research report and returns its handle
   * immediately so chat decouples while progress streams over
   * `research:update`.
   *
   * @param {object} options
   * @param {string} options.topic
   * @param {ResearchTabInput[]} [options.tabs]
   * @param {Array<ResearchAnswerInput|string>} [options.answers]
   * @param {string} [options.context]
   * @param {object} [options.conversation]
   * @returns {Promise<{reportId: string, id: string}>}
   */
  async startReport({
    topic,
    tabs = [],
    answers = [],
    context = "",
    conversation = null,
  } = {}) {
    this.#assertEnabledAndUnblocked();

    const cleanedTopic = cleanString(topic).slice(0, MAX_TOPIC_LENGTH);
    if (!cleanedTopic) {
      throw new Error("startReport requires a non-empty topic.");
    }

    await this.#ensureLoaded();
    // The blocked state may have changed while loading.
    this.#assertEnabledAndUnblocked();
    this.#assertWithinActiveLimit();

    const reportId = crypto.randomUUID();
    /** @type {ResearchReportRecord} */
    const record = {
      id: reportId,
      reportId,
      topic: cleanedTopic,
      shortTitle: deriveShortTitle(cleanedTopic),
      question: cleanedTopic,
      appliedMemories: [],
      ...newRunState(Date.now()),
    };

    const runInput = {
      topic: cleanedTopic,
      tabs: normalizeTabs(tabs),
      answers: Array.isArray(answers) ? [...answers] : [],
      context: cleanString(context),
      conversation,
    };

    this.#reports.set(reportId, record);
    this.#runInputs.set(reportId, runInput);
    this.#persistAndLaunchRun(reportId, record, runInput);

    return { reportId, id: reportId };
  }

  /**
   * Stops an in-flight research run.
   *
   * @param {string} reportId
   * @param {string} [reason]
   * @returns {Promise<boolean>} True if an active run was stopped.
   */
  async stop(reportId, reason = "Stopped by user") {
    await this.#ensureLoaded();
    const record = this.#reports.get(reportId);
    if (
      !record ||
      (record.status !== RESEARCH_STATUS.CREATING &&
        record.status !== RESEARCH_STATUS.RUNNING)
    ) {
      return false;
    }

    const controller = this.#controllers.get(reportId);
    this.#controllers.delete(reportId);
    controller?.abort(new DOMException(reason, "AbortError"));

    markFinished(record, RESEARCH_STATUS.STOPPED, RESEARCH_STEP_CODES.STOPPED);
    record.progressLog.push({
      code: RESEARCH_STEP_CODES.STOPPED,
      timestamp: record.finishedAt,
    });
    this.#recordChanged(record);
    return true;
  }

  /**
   * Restarts a failed or stopped research report from scratch using its
   * original inputs (topic, tabs, answers, context).
   *
   * @param {string} reportId
   * @returns {Promise<{reportId: string, id: string}>}
   */
  async retry(reportId) {
    await this.#ensureLoaded();
    const record = this.#reports.get(reportId);
    const runInput = this.#runInputs.get(reportId);
    if (!record || !runInput) {
      throw new Error(`Unknown research report: ${reportId}`);
    }
    if (
      record.status === RESEARCH_STATUS.CREATING ||
      record.status === RESEARCH_STATUS.RUNNING
    ) {
      return { reportId, id: reportId };
    }
    if (record.status === RESEARCH_STATUS.READY) {
      throw new Error(`Cannot retry completed research report: ${reportId}`);
    }

    this.#assertEnabledAndUnblocked();
    this.#assertWithinActiveLimit();

    Object.assign(record, newRunState(Date.now()));
    this.#persistAndLaunchRun(reportId, record, runInput);
    return { reportId, id: reportId };
  }

  /**
   * Dismisses the status bar for a report until its next status change.
   *
   * @param {string} reportId
   * @returns {Promise<boolean>}
   */
  async dismiss(reportId) {
    await this.#ensureLoaded();
    const record = this.#reports.get(reportId);
    if (!record) {
      return false;
    }
    record.dismissed = true;
    this.#recordChanged(record);
    return true;
  }

  /**
   * Returns a defensive snapshot of a report so callers cannot mutate
   * internal registry state.
   *
   * @param {string} reportId
   * @returns {Promise<?ResearchReportRecord>}
   */
  async getReport(reportId) {
    await this.#ensureLoaded();
    return cloneReport(this.#reports.get(reportId));
  }

  /**
   * Lists defensive snapshots of known reports, newest first.
   *
   * @returns {Promise<ResearchReportRecord[]>}
   */
  async listReports() {
    await this.#ensureLoaded();
    return [...this.#reports.values()]
      .sort((a, b) => b.startedAt - a.startedAt)
      .map(cloneReport);
  }

  /**
   * Deletes a report from the registry and ResearchStore, and removes any
   * persisted Smart Page along with its backing tool conversation.
   *
   * @param {string} reportId
   * @returns {Promise<boolean>}
   */
  async deleteReport(reportId) {
    await this.#ensureLoaded();
    const record = this.#reports.get(reportId);
    if (!record) {
      return false;
    }

    this.#removeReport(reportId, "Deleted by user");
    if (record.slug) {
      await this.#cleanupPersistedReport(reportId, record.slug);
    }
    this.#emitDeleted(reportId);
    return true;
  }

  /**
   * Awaits completion of an active run if one is in flight.
   *
   * @param {string} reportId
   * @returns {Promise<?ResearchReportRecord>}
   */
  async waitForReport(reportId) {
    await this.#ensureLoaded();
    const promise = this.#activePromises.get(reportId);
    if (promise) {
      await promise;
    }
    return this.getReport(reportId);
  }

  /**
   * Overrides dependencies and limits for tests.
   *
   * @param {object} [options]
   * @param {?object} [options.deps] - Replaces createDefaultDeps() entries.
   * @param {number} [options.maxActiveReports]
   * @param {?Function} [options.isBlockedFn] - Replaces AIWindow.isBlocked.
   */
  _configureForTesting({
    deps = null,
    maxActiveReports = MAX_ACTIVE_REPORTS,
    isBlockedFn = null,
  } = {}) {
    this.#depsOverride = deps;
    this.#maxActiveReports = maxActiveReports;
    this.#isBlockedFn = isBlockedFn;
  }

  /**
   * Clears in-memory state and closes ResearchStore without deleting stored
   * reports, simulating a browser restart.
   */
  async _unloadForTesting() {
    for (const controller of this.#controllers.values()) {
      controller.abort(new DOMException("Unloaded for testing", "AbortError"));
    }
    const pendingRuns = [...this.#activePromises.values()];
    this.#controllers.clear();
    this.#activePromises.clear();
    this.#reports.clear();
    this.#runInputs.clear();
    this.#loadPromise = null;
    this.#detachObservers();
    this.#unwatchPageDeletions();
    await Promise.allSettled(pendingRuns);
    await lazy.ResearchStore.close();
  }

  /**
   * Clears all state, test overrides, and stored reports.
   */
  async _resetForTesting() {
    await this._unloadForTesting();
    this.#depsOverride = null;
    this.#maxActiveReports = MAX_ACTIVE_REPORTS;
    this.#isBlockedFn = null;
    this.#emitter = new EventEmitter();
    await this.#clearStoreForTesting();
  }

  /**
   * Empties ResearchStore. Recreating a deleted database can stall IndexedDB
   * for seconds, so the database is only deleted when it can't be read.
   */
  async #clearStoreForTesting() {
    try {
      for (const { reportId } of await lazy.ResearchStore.listReports()) {
        await lazy.ResearchStore.deleteReport(reportId);
      }
    } catch {
      await lazy.ResearchStore.destroyDatabase();
    }
  }

  /**
   * Loads stored reports on first call. Later and concurrent calls share the
   * same promise. If the load fails, callers carry on with the in-memory
   * registry and the next call tries again. Nothing is loaded while research
   * is disabled, so the database isn't created for users without the
   * feature; the first call after it is enabled loads.
   *
   * @returns {Promise<void>}
   */
  #ensureLoaded() {
    if (!this.#loadPromise && !this.isEnabled) {
      return Promise.resolve();
    }
    this.#loadPromise ??= this.#loadStoredReports().catch(error => {
      lazy.log.warn(
        `Could not load reports from ResearchStore: ${error.message ?? error}`
      );
      this.#loadPromise = null;
    });
    return this.#loadPromise;
  }

  /**
   * Restores stored reports into the registry, stops any whose run was
   * interrupted by a restart, and drops any whose Smart Page was deleted.
   * Reports already in the registry were created after an earlier load failed
   * and are live, so their stored copies are skipped. Smart Page deletions
   * are watched from here on.
   */
  async #loadStoredReports() {
    this.#watchPageDeletions();
    const storedReports = await lazy.ResearchStore.listReports();
    const records = storedReports
      .filter(report => !this.#reports.has(report.reportId))
      .map(report => this.#restoreReport(report));
    this.#reconcileInterruptedReports(records);
    await this.#dropReportsWithoutPages(records);
  }

  /**
   * Removes restored reports whose Smart Page no longer exists. Pages
   * deleted while the agent wasn't listening for deletions, such as before
   * it loaded, are caught here.
   *
   * @param {ResearchReportRecord[]} records
   */
  async #dropReportsWithoutPages(records) {
    await Promise.all(
      records
        .filter(record => record.slug)
        .map(async record => {
          if (!(await this.#pageExists(record.slug))) {
            this.#removeReport(record.reportId, "Smart Page was deleted");
          }
        })
    );
  }

  /**
   * Whether a Smart Page is still stored. A failed lookup counts as existing,
   * so a passing error never deletes a report.
   *
   * @param {string} slug
   * @returns {Promise<boolean>}
   */
  async #pageExists(slug) {
    try {
      return !!(await lazy.AITabStore.getBySlug(slug));
    } catch (error) {
      lazy.log.warn(
        `Could not check Smart Page "${slug}": ${error.message ?? error}`
      );
      return true;
    }
  }

  /**
   * Removes reports linking to a Smart Page that was just deleted, such as
   * from the page itself, and tells listeners they are gone.
   *
   * @param {string} slug
   */
  #onPageDeleted(slug) {
    for (const record of [...this.#reports.values()]) {
      if (record.slug === slug) {
        this.#removeReport(record.reportId, "Smart Page was deleted");
        this.#emitDeleted(record.reportId);
      }
    }
  }

  /**
   * Starts listening for Smart Page deletions, once per load.
   */
  #watchPageDeletions() {
    if (this.#watchingPageDeletions) {
      return;
    }
    this.#watchingPageDeletions = true;
    Services.obs.addObserver(
      this.#pageDeletedObserver,
      lazy.AITAB_PAGE_DELETED_TOPIC
    );
  }

  #unwatchPageDeletions() {
    if (!this.#watchingPageDeletions) {
      return;
    }
    this.#watchingPageDeletions = false;
    Services.obs.removeObserver(
      this.#pageDeletedObserver,
      lazy.AITAB_PAGE_DELETED_TOPIC
    );
  }

  /**
   * Removes a report from the registry and ResearchStore, stopping its run
   * if it has one. Its Smart Page is left alone.
   *
   * @param {string} reportId
   * @param {string} reason - Why its run is stopped, for the abort error.
   */
  #removeReport(reportId, reason) {
    const controller = this.#controllers.get(reportId);
    this.#controllers.delete(reportId);
    controller?.abort(new DOMException(reason, "AbortError"));
    this.#reports.delete(reportId);
    this.#runInputs.delete(reportId);
    this.#activePromises.delete(reportId);
    this.#deleteStoredReport(reportId);
  }

  /**
   * Tells listeners a report was deleted.
   *
   * @param {string} reportId
   */
  #emitDeleted(reportId) {
    this.#emitter.emit(RESEARCH_UPDATE_EVENT, {
      id: reportId,
      reportId,
      deleted: true,
    });
  }

  /**
   * Adds a stored report and its retry inputs to the registry.
   *
   * @param {object} storedReport - A report from ResearchStore.
   * @returns {ResearchReportRecord} The registered record.
   */
  #restoreReport(storedReport) {
    const { runInput, ...record } = storedReport;
    this.#reports.set(record.reportId, record);
    this.#runInputs.set(
      record.reportId,
      runInput ?? defaultRunInput(record.topic)
    );
    return record;
  }

  /**
   * Stops and persists restored reports still marked active. None of them
   * has a live run, so any still active was cut off by a restart.
   *
   * @param {ResearchReportRecord[]} records
   */
  #reconcileInterruptedReports(records) {
    for (const record of records.filter(isActiveReport)) {
      markInterrupted(record);
      this.#persistRecord(record);
    }
  }

  /**
   * Persists a new or retried report and starts its run. The write is queued
   * before launching so it stays ahead of the run's progress writes.
   *
   * @param {string} reportId
   * @param {ResearchReportRecord} record
   * @param {object} runInput
   */
  #persistAndLaunchRun(reportId, record, runInput) {
    this.#persistRecord(record);
    this.#launchRun(reportId, record, runInput);
  }

  /**
   * Queues a snapshot of the report and its serializable retry inputs for
   * ResearchStore without waiting for the write. The snapshot is taken
   * synchronously, so writes land in the order they were made. Failures are
   * logged rather than surfaced, keeping persistence best-effort like the
   * in-memory registry it backs.
   *
   * @param {ResearchReportRecord} record
   */
  #persistRecord(record) {
    // Skip reports deleted or replaced since the caller looked them up, so a
    // late write can't bring them back.
    if (this.#reports.get(record.reportId) !== record) {
      return;
    }
    lazy.ResearchStore.saveReport({
      ...record,
      runInput: this.#runInputs.get(record.reportId),
    }).catch(error => {
      lazy.log.warn(
        `Could not persist report ${record.reportId} to ResearchStore: ${error.message ?? error}`
      );
    });
  }

  /**
   * Queues removal of a report from ResearchStore without waiting for it.
   * Writes queued earlier still run first, so they can't bring it back.
   * Failures are logged rather than surfaced.
   *
   * @param {string} reportId
   */
  #deleteStoredReport(reportId) {
    lazy.ResearchStore.deleteReport(reportId).catch(error => {
      lazy.log.warn(
        `Could not delete report ${reportId} from ResearchStore: ${error.message ?? error}`
      );
    });
  }

  /**
   * Counts active reports in the registry without waiting for the load.
   *
   * @returns {number}
   */
  #countActiveReportsSync() {
    return [...this.#reports.values()].filter(isActiveReport).length;
  }

  #assertEnabledAndUnblocked() {
    if (!this.isEnabled) {
      throw new ResearchDisabledError();
    }
    if (this.isBlocked) {
      throw new ResearchBlockedError();
    }
  }

  #assertWithinActiveLimit() {
    const activeCount = this.#countActiveReportsSync();
    if (activeCount >= this.#maxActiveReports) {
      throw new ResearchLimitError(activeCount, this.#maxActiveReports);
    }
  }

  async #stopAllActive(reason = "Stopped") {
    const activeIds = [];
    for (const [reportId, record] of this.#reports.entries()) {
      if (
        record.status === RESEARCH_STATUS.CREATING ||
        record.status === RESEARCH_STATUS.RUNNING
      ) {
        activeIds.push(reportId);
      }
    }
    let stoppedCount = 0;
    for (const reportId of activeIds) {
      if (await this.stop(reportId, reason)) {
        stoppedCount++;
      }
    }
    return stoppedCount;
  }

  async #cleanupPersistedReport(reportId, slug) {
    const deps = {
      ...createDefaultDeps(),
      ...(this.#depsOverride ?? {}),
    };
    // AITab.deletePage removes the page, toolConvId, Places viewer history,
    // AIStorage, and (because RESEARCH declares ownsConversation) convId.
    await deps.deleteAITabPage(slug).catch(error => {
      lazy.log.warn(
        `Could not delete AITab page "${slug}" for report ${reportId}: ${error.message ?? error}`
      );
    });
  }

  #attachObservers() {
    if (this.#observersAttached) {
      return;
    }
    this.#observersAttached = true;
    Services.obs.addObserver(this.#observer, SHUTDOWN_TOPIC);
  }

  #detachObservers() {
    if (!this.#observersAttached) {
      return;
    }
    this.#observersAttached = false;
    try {
      Services.obs.removeObserver(this.#observer, SHUTDOWN_TOPIC);
    } catch {}
  }

  #launchRun(reportId, record, runInput) {
    this.#attachObservers();
    const controller = new AbortController();
    this.#controllers.set(reportId, controller);
    this.#emitUpdate(record);

    const runPromise = this.#executeRun(
      reportId,
      record,
      runInput,
      controller
    ).finally(() => {
      if (this.#controllers.get(reportId) === controller) {
        this.#controllers.delete(reportId);
      }
      if (this.#activePromises.get(reportId) === runPromise) {
        this.#activePromises.delete(reportId);
      }
      if (!this.#activePromises.size) {
        this.#detachObservers();
      }
    });
    this.#activePromises.set(reportId, runPromise);
  }

  async #executeRun(reportId, record, runInput, controller) {
    const isCurrentRun = () =>
      !controller.signal.aborted &&
      this.#controllers.get(reportId) === controller &&
      this.#reports.get(reportId) === record;

    const runner = new Research({
      id: reportId,
      topic: runInput.topic,
      tabs: runInput.tabs,
      answers: runInput.answers,
      context: runInput.context,
      conversation: runInput.conversation,
      signal: controller.signal,
      deps: this.#depsOverride ? { ...this.#depsOverride } : null,
      onProgress: event => {
        if (!isCurrentRun()) {
          return;
        }
        const statusChanged = record.status === RESEARCH_STATUS.CREATING;
        if (statusChanged) {
          record.status = RESEARCH_STATUS.RUNNING;
          record.dismissed = false;
        }
        record.phase = event.code;
        record.sources = event.sources ?? record.sources;
        record.pagesRead = event.pagesRead ?? record.pagesRead;
        record.durationMs = Math.max(0, Date.now() - record.startedAt);
        record.progressLog.push({
          code: event.code,
          data: event.data,
          timestamp: event.timestamp,
        });
        this.#recordChanged(record);
      },
    });

    try {
      const result = await runner.runLoop();
      if (!isCurrentRun()) {
        if (result?.slug) {
          await this.#cleanupPersistedReport(reportId, result.slug);
        }
        return;
      }
      markCompleted(record, result);
      this.#recordChanged(record);
    } catch (error) {
      if (
        this.#controllers.get(reportId) !== controller ||
        this.#reports.get(reportId) !== record
      ) {
        return;
      }
      if (controller.signal.aborted || isAbortError(error)) {
        if (record.status !== RESEARCH_STATUS.STOPPED) {
          markFinished(
            record,
            RESEARCH_STATUS.STOPPED,
            RESEARCH_STEP_CODES.STOPPED
          );
          this.#recordChanged(record);
        }
        return;
      }
      markFailed(record, error);
      lazy.log.error(`Research report ${reportId} failed: ${record.error}`);
      this.#recordChanged(record);
    }
  }

  /**
   * Notifies listeners of a report change and persists it. Every change
   * listeners can see goes through here, so none is left unsaved.
   *
   * @param {ResearchReportRecord} record
   */
  #recordChanged(record) {
    this.#emitUpdate(record);
    this.#persistRecord(record);
  }

  /**
   * Emits a defensive snapshot of a report on `research:update`.
   *
   * @param {ResearchReportRecord} record
   */
  #emitUpdate(record) {
    this.#emitter.emit(RESEARCH_UPDATE_EVENT, cloneReport(record));
  }
}

export const ResearchAgent = new ResearchAgentService();

// Bound module-level helpers so callers can import either `ResearchAgent` or
// individual functions.
export const startReport = options => ResearchAgent.startReport(options);
export const stop = reportId => ResearchAgent.stop(reportId);
export const retry = reportId => ResearchAgent.retry(reportId);
export const dismiss = reportId => ResearchAgent.dismiss(reportId);
export const getReport = reportId => ResearchAgent.getReport(reportId);
export const listReports = () => ResearchAgent.listReports();
export const deleteReport = reportId => ResearchAgent.deleteReport(reportId);
export const countActiveReports = () => ResearchAgent.countActiveReports();
