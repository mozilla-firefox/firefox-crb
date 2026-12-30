/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this file,
 * You can obtain one at http://mozilla.org/MPL/2.0/. */

import { recordKey } from "moz-src:///dom/notification/history/NotificationHistoryDB.sys.mjs";

/**
 * @import { NotificationHistoryRecord } from "moz-src:///dom/notification/history/NotificationHistoryDB.sys.mjs"
 * @import { NotificationHistoryFilter } from "moz-src:///dom/notification/history/NotificationHistoryRequest.sys.mjs"
 */

const lazy = {};

ChromeUtils.defineESModuleGetters(lazy, {
  MemoryNotificationHistoryDB:
    "moz-src:///dom/notification/history/MemoryNotificationHistoryDB.sys.mjs",
  clearTimeout: "resource://gre/modules/Timer.sys.mjs",
  setTimeout: "resource://gre/modules/Timer.sys.mjs",
});

/**
 * @typedef {object} NotificationHistoryUndoState
 * @property {Array<{kind: "removed"|"read", keys: string[]}>} steps the
 *   operations that can be undone, newest first. A key is only in the step of
 *   the last operation on its record.
 */

/**
 * The records of a NotificationHistory that can still go back to how they
 * were, grouped by the operation that changed them last. Each step keeps a
 * copy of its records, in memory only, and is dropped after `undoMs`. A record
 * changed again moves to the new step with its first copy, so undoing it
 * reverts everything done to it. It does not know how to put a record back:
 * the history does.
 */
export class NotificationHistoryUndoStack {
  #undoMs;
  #onChange;
  // Oldest first.
  #steps = [];

  /**
   * @param {object} options
   * @param {number} options.undoMs 0 means that no step is kept.
   * @param {(state: NotificationHistoryUndoState) => void} options.onChange
   *   called each time what can be undone changes.
   */
  constructor({ undoMs, onChange }) {
    this.#undoMs = undoMs;
    this.#onChange = onChange;
  }

  /**
   * @returns {NotificationHistoryUndoState}
   */
  get state() {
    return {
      steps: this.#steps
        .map(({ kind, keys }) => ({ kind, keys: [...keys] }))
        .reverse(),
    };
  }

  /**
   * @param {"removed"|"read"} kind
   * @param {NotificationHistoryRecord[]} records as they were before the
   *   operation; with none, no step is added.
   */
  async push(kind, records) {
    if (!this.#undoMs || !records.length) {
      return;
    }
    const keys = new Set(records.map(recordKey));
    const db = new lazy.MemoryNotificationHistoryDB();
    await db.insert(records);
    // The copies of earlier steps are older, so they replace these.
    await db.insert(await this.#extract({ keys: [...keys] }));
    const step = { kind, db, keys };
    step.timer = lazy.setTimeout(() => this.#expire(step), this.#undoMs);
    this.#steps.push(step);
    this.#onChange(this.state);
  }

  /**
   * Takes records out, so they can be put back.
   *
   * @param {string[]} [keys] the records of the newest step if missing.
   * @returns {Promise<NotificationHistoryRecord[]>} the ones that can be
   *   undone, as they were before the first operation.
   */
  async take(keys = [...(this.#steps.at(-1)?.keys ?? [])]) {
    const records = await this.#extract({ keys });
    if (records.length) {
      this.#onChange(this.state);
    }
    return records;
  }

  /**
   * Deletes the matching copies, and drops the steps left with none.
   *
   * @param {NotificationHistoryFilter} filter
   */
  async purge(filter) {
    if ((await this.#extract(filter)).length) {
      this.#onChange(this.state);
    }
  }

  async #extract(filter) {
    const extracted = [];
    // A copy of the list: a step that expires meanwhile is still extracted.
    for (const step of [...this.#steps]) {
      const records = await step.db.query(filter);
      await step.db.delete(filter);
      for (const record of records) {
        step.keys.delete(recordKey(record));
      }
      if (!step.keys.size) {
        this.#drop(step);
      }
      extracted.push(...records);
    }
    return extracted;
  }

  #expire(step) {
    this.#drop(step);
    this.#onChange(this.state);
  }

  #drop(step) {
    lazy.clearTimeout(step.timer);
    this.#steps = this.#steps.filter(s => s !== step);
  }
}
