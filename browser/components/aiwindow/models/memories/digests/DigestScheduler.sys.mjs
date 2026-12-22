/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/** @typedef {import("./DigestStore.sys.mjs").Digest} Digest */

import { XPCOMUtils } from "resource://gre/modules/XPCOMUtils.sys.mjs";

const lazy = XPCOMUtils.declareLazy({
  AIWindow:
    "moz-src:///browser/components/aiwindow/ui/modules/AIWindow.sys.mjs",
  DIGEST_STATUS:
    "moz-src:///browser/components/aiwindow/models/memories/digests/DigestConstants.sys.mjs",
  DigestManager:
    "moz-src:///browser/components/aiwindow/models/memories/digests/DigestManager.sys.mjs",
  DigestReportError:
    "moz-src:///browser/components/aiwindow/models/memories/digests/DigestManager.sys.mjs",
  DigestStore:
    "moz-src:///browser/components/aiwindow/models/memories/digests/DigestStore.sys.mjs",
  MEMORY_FILTER_COMPARATOR:
    "moz-src:///browser/components/aiwindow/models/memories/MemoryStoreConstants.sys.mjs",
  openAIEngine:
    "moz-src:///browser/components/aiwindow/models/openAIEngine.sys.mjs",
  ScheduledTask: "resource://gre/modules/ScheduledTask.sys.mjs",
  console: () =>
    console.createInstance({
      logModule: "DigestScheduler",
      maxLogLevelPref: "browser.smartwindow.memories.logLevel",
    }),
});

// The first run waits this long after startup, so other startup work settles.
const STARTUP_DELAY_MS = 2 * 60 * 1000;
// Minimum gap between the end of one run and the start of the next.
const RUN_SPACING_MS = 60 * 1000;
// How long every run waits after a rate limited failure.
const THROTTLE_BACKOFF_MS = 15 * 60 * 1000;
// How long every run waits after a transient failure.
const TRANSIENT_BACKOFF_MS = 5 * 60 * 1000;

/**
 * How the scheduler responds to a failed digest run.
 */
export const DIGEST_RUN_ERROR_CLASS = Object.freeze({
  // Rate limited: pause the whole queue for the throttle backoff
  THROTTLE: "throttle",
  // Likely to clear soon: pause the whole queue for the transient backoff
  TRANSIENT: "transient",
  // Won't clear by retrying: move only the failed digest to its next run
  PERMANENT: "permanent",
});

const TRANSIENT_SEARCH_ERROR_CATEGORIES = new Set(["timeout", "network_error"]);

/**
 * @param {number} status - HTTP status.
 * @returns {boolean}
 */
function isRetryableHttpStatus(status) {
  return status === 408 || status === 409 || (status >= 500 && status <= 599);
}

/**
 * Classify why a digest run failed.
 *
 * A search error is classified only by its category and status, because its
 * message embeds the response body. A report error other than
 * "generation_failed" comes from the model's output, so retrying would not
 * help.
 *
 * @param {Error} error - From DigestManager.generateDigestReport: a search
 *   provider error carrying `searchErrorCategory` and `httpStatus`, a
 *   DigestReportError, or any other error.
 * @returns {string} One of {@link DIGEST_RUN_ERROR_CLASS}.
 */
export function classifyRunError(error) {
  if (error?.searchErrorCategory) {
    if (error.httpStatus === 429) {
      return DIGEST_RUN_ERROR_CLASS.THROTTLE;
    }
    return TRANSIENT_SEARCH_ERROR_CATEGORIES.has(error.searchErrorCategory) ||
      isRetryableHttpStatus(error.httpStatus)
      ? DIGEST_RUN_ERROR_CLASS.TRANSIENT
      : DIGEST_RUN_ERROR_CLASS.PERMANENT;
  }
  if (
    error instanceof lazy.DigestReportError &&
    error.code !== "generation_failed"
  ) {
    return DIGEST_RUN_ERROR_CLASS.PERMANENT;
  }
  // AITab keeps only the model error's message, which carries its status
  if (lazy.openAIEngine.is429Error(error)) {
    return DIGEST_RUN_ERROR_CLASS.THROTTLE;
  }
  return lazy.openAIEngine.isRetryableError(error)
    ? DIGEST_RUN_ERROR_CLASS.TRANSIENT
    : DIGEST_RUN_ERROR_CLASS.PERMANENT;
}

/**
 * Runs enabled digests' reports when their own next_run_time comes.
 *
 * One timer wakes at the earliest next_run_time among enabled digests and
 * runs the most overdue due digest, then waits at least the run spacing
 * before the next. Runs never overlap, so a backlog after the browser was
 * closed, or several digests sharing a schedule, are spread out instead of
 * sent together. A rate limited or transient failure holds every digest back
 * for a backoff; any other failure moves only the failed digest to its next
 * scheduled run.
 */
export class DigestSchedulerImpl {
  #startupDelayMs;
  #runSpacingMs;
  #throttleBackoffMs;
  #transientBackoffMs;
  /** @type {?InstanceType<typeof lazy.ScheduledTask>} */
  #task = null;
  // No run starts before this time, in epoch milliseconds. Raised by the
  // startup delay, the spacing after each run, and backoffs.
  #notBefore = 0;
  #initialized = false;
  #suspended = false;
  #shuttingDown = false;
  #running = false;
  // ID of the digest the scheduler is running a report for, if any
  #runningDigestId = null;
  // Lets only the latest of overlapping #rearm calls arm the timer
  #rearmGeneration = 0;

  /**
   * @param {object} [timing] - Overrides for the default delays, in
   *   milliseconds. Tests use these to avoid waiting.
   * @param {number} [timing.startupDelayMs]
   * @param {number} [timing.runSpacingMs]
   * @param {number} [timing.throttleBackoffMs]
   * @param {number} [timing.transientBackoffMs]
   */
  constructor({
    startupDelayMs = STARTUP_DELAY_MS,
    runSpacingMs = RUN_SPACING_MS,
    throttleBackoffMs = THROTTLE_BACKOFF_MS,
    transientBackoffMs = TRANSIENT_BACKOFF_MS,
  } = {}) {
    this.#startupDelayMs = startupDelayMs;
    this.#runSpacingMs = runSpacingMs;
    this.#throttleBackoffMs = throttleBackoffMs;
    this.#transientBackoffMs = transientBackoffMs;
  }

  /**
   * Start scheduling, unless Smart Window is blocked. The first run waits at
   * least the startup delay.
   */
  async init() {
    if (this.#shuttingDown) {
      return;
    }
    this.#initialized = true;
    if (lazy.AIWindow.isBlocked) {
      this.#suspended = true;
      lazy.console.debug("Digest scheduler suspended: Smart Window is blocked");
      return;
    }
    this.#suspended = false;
    this.#holdUntil(Date.now() + this.#startupDelayMs);
    lazy.console.debug(
      `Digest scheduler started; no run before ${new Date(this.#notBefore).toISOString()}`
    );
    await this.#rearm();
  }

  /**
   * Stop scheduling for shutdown. A run in progress is left to finish, but no
   * new run starts.
   */
  uninit() {
    lazy.console.debug("Digest scheduler shutting down");
    this.#shuttingDown = true;
    this.#disarm();
  }

  /**
   * Suspend scheduling while Smart Window is blocked by AI Controls, canceling
   * the report in progress, and resume it when the block is lifted.
   */
  async onBlockedStateChanged() {
    if (!this.#initialized) {
      return;
    }
    if (lazy.AIWindow.isBlocked) {
      if (!this.#suspended) {
        lazy.console.debug(
          "Digest scheduler suspended: Smart Window is blocked"
        );
      }
      this.#suspended = true;
      this.#disarm();
      if (this.#runningDigestId) {
        lazy.console.debug(
          `Canceling the report for digest ${this.#runningDigestId}`
        );
        lazy.DigestManager._cancelDigestReport(this.#runningDigestId);
      }
    } else if (this.#suspended) {
      lazy.console.debug(
        "Digest scheduler resuming: Smart Window is unblocked"
      );
      await this.init();
    }
  }

  /**
   * Re-arm the timer after a digest's status or next_run_time changed.
   */
  async reschedule() {
    // A run in progress re-arms when it finishes
    if (this.#isActive() && !this.#running) {
      await this.#rearm();
    }
  }

  /**
   * Hold back every scheduled digest run after a failed run, if the failure
   * calls for a backoff. DigestManager.generateDigestReport calls this for
   * every failed run, whether the scheduler or the user started it.
   *
   * @param {Error} error - Error from DigestManager.generateDigestReport.
   * @returns {string} How the error was classified; one of
   *   {@link DIGEST_RUN_ERROR_CLASS}.
   */
  noteRunError(error) {
    const errorClass = classifyRunError(error);
    let backoffMs = null;
    if (errorClass === DIGEST_RUN_ERROR_CLASS.THROTTLE) {
      // The service's Retry-After wins over the default when it sent one
      backoffMs =
        lazy.openAIEngine.retryAfterMs(error) ?? this.#throttleBackoffMs;
    } else if (errorClass === DIGEST_RUN_ERROR_CLASS.TRANSIENT) {
      backoffMs = this.#transientBackoffMs;
    }
    if (backoffMs !== null) {
      lazy.console.warn(
        `Digest run failed (${errorClass}); holding digest runs for ${backoffMs}ms`,
        error
      );
      this.#holdUntil(Date.now() + backoffMs);
      this.reschedule().catch(rescheduleError =>
        lazy.console.error("Failed to reschedule digests", rescheduleError)
      );
    }
    return errorClass;
  }

  /**
   * When the timer is armed to fire, in epoch milliseconds, or null if it is
   * not armed.
   *
   * @returns {number|null}
   */
  get scheduledTime() {
    return this.#task?.isArmed ? this.#task.epochMilliseconds : null;
  }

  /**
   * Testing helper: disarm and return to the state before init, so the
   * scheduler started at idle startup cannot run digests that tests create.
   * Not used in production code.
   */
  resetForTesting() {
    this.#disarm();
    this.#notBefore = 0;
    this.#initialized = false;
    this.#suspended = false;
    this.#shuttingDown = false;
  }

  #isActive() {
    return this.#initialized && !this.#suspended && !this.#shuttingDown;
  }

  /**
   * @param {number} time - Epoch milliseconds before which no run starts.
   */
  #holdUntil(time) {
    this.#notBefore = Math.max(this.#notBefore, time);
  }

  #disarm() {
    this.#rearmGeneration++;
    this.#task?.disarm();
    this.#task = null;
  }

  /**
   * Arm the timer for the earliest next_run_time among enabled digests, no
   * earlier than #notBefore, or leave it disarmed if none is scheduled.
   */
  async #rearm() {
    // Increment rearmGeneration while setting generation equal to it,
    // then get the scheduled digests. Afterwards, check they're still
    // the same. If they aren't, rearm was called elsewhere. Let that run
    // take over.
    const generation = ++this.#rearmGeneration;
    const digests = await this.#getScheduledDigests();
    if (generation !== this.#rearmGeneration || !this.#isActive()) {
      return;
    }

    this.#task?.disarm();
    this.#task = null;

    // Early stop if there aren't any scheduled digests
    if (!digests.length) {
      lazy.console.debug("No digests are scheduled");
      return;
    }

    // Find the soonest digest schedule runtime, and take the minimum of it
    // and notBefore. Set the scheduler's next fire to that.
    const earliest = Math.min(...digests.map(d => d.next_run_time));
    const fireAt = Math.max(earliest, this.#notBefore);
    lazy.console.debug(`Next digest run at ${new Date(fireAt).toISOString()}`);
    this.#task = new lazy.ScheduledTask(() => this.#onTimer(), fireAt).arm();
  }

  async #onTimer() {
    this.#task = null;

    // Stop early if disabled or another task is running
    if (!this.#isActive() || this.#running) {
      return;
    }

    // A backoff that started after the timer was armed, such as from a
    // user's refresh, moves the run later
    if (Date.now() < this.#notBefore) {
      await this.#rearm().catch(error =>
        lazy.console.error("Failed to schedule the next digest run", error)
      );
      return;
    }
    this.#running = true;
    try {
      const [digest] = await this.#getScheduledDigests(Date.now());
      if (digest && this.#isActive()) {
        await this.#runDigest(digest);
      }
    } catch (error) {
      lazy.console.error("Digest scheduler run failed", error);
    } finally {
      this.#running = false;
      this.#holdUntil(Date.now() + this.#runSpacingMs);
      if (this.#isActive()) {
        await this.#rearm().catch(error =>
          lazy.console.error("Failed to schedule the next digest run", error)
        );
      }
    }
  }

  /**
   * Run a due digest, or wait for its run if one is already in progress.
   * Backoffs are applied by noteRunError, which generateDigestReport calls.
   *
   * @param {Digest} digest - A due digest, as queried before the run.
   */
  async #runDigest(digest) {
    lazy.console.debug(`Running digest ${digest.id}`);
    this.#runningDigestId = digest.id;
    try {
      await lazy.DigestManager.generateDigestReport(digest.id);
    } catch (error) {
      if (classifyRunError(error) === DIGEST_RUN_ERROR_CLASS.PERMANENT) {
        lazy.console.error(`Digest ${digest.id} failed to run`, error);
        await this.#skipToNextRun(digest);
      }
    } finally {
      this.#runningDigestId = null;
    }
  }

  /**
   * Move a digest that failed permanently to its next scheduled run after
   * now, unless it was changed while it ran. last_run_time is left unchanged,
   * so the next successful run's search window
   * (DigestManager._getSearchStartTime) still starts from the last good run
   * and covers the period this run missed.
   *
   * @param {Digest} digest - The digest as queried before the run.
   */
  async #skipToNextRun(digest) {
    const current = await lazy.DigestManager.getDigestById(digest.id);
    if (
      current?.status !== lazy.DIGEST_STATUS.ENABLED ||
      current.next_run_time !== digest.next_run_time
    ) {
      return;
    }
    await lazy.DigestStore.updateDigest(digest.id, {
      next_run_time: lazy.DigestManager.computeNextRunTime(current.schedule),
    });
  }

  /**
   * Enabled digests with a next_run_time, optionally only those due by a
   * time, earliest first.
   *
   * @param {number} [dueBy] - Epoch milliseconds.
   * @returns {Promise<Digest[]>}
   */
  async #getScheduledDigests(dueBy = Infinity) {
    const { EQUAL_TO, GREATER_THAN_OR_EQUAL_TO, LESS_THAN_OR_EQUAL_TO } =
      lazy.MEMORY_FILTER_COMPARATOR;
    const digests = await lazy.DigestManager.getDigests({
      attributeFilters: [
        {
          field: "status",
          comparator: EQUAL_TO,
          value: lazy.DIGEST_STATUS.ENABLED,
        },
        Number.isFinite(dueBy)
          ? {
              field: "next_run_time",
              comparator: LESS_THAN_OR_EQUAL_TO,
              value: dueBy,
            }
          : {
              field: "next_run_time",
              comparator: GREATER_THAN_OR_EQUAL_TO,
              value: 0,
            },
      ],
    });
    return digests.toSorted((a, b) => a.next_run_time - b.next_run_time);
  }
}

export const DigestScheduler = new DigestSchedulerImpl();
