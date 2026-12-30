/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this file,
 * You can obtain one at http://mozilla.org/MPL/2.0/. */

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
 * @property {number} count how many steps can be undone.
 * @property {"removed"|"read"|null} next what the next undo reverts.
 */

/**
 * The operations of a NotificationHistory that can still be undone, newest
 * last. Each step keeps a copy of its records, in memory only, and is dropped
 * after `undoMs`. It does not know how to revert a step: the history does.
 */
export class NotificationHistoryUndoStack {
  #undoMs;
  #onChange;
  #steps = [];

  /**
   * @param {object} options
   * @param {number} options.undoMs 0 means that no step is kept.
   * @param {(state: NotificationHistoryUndoState) => void} options.onChange
   *   called each time steps are added or dropped.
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
      count: this.#steps.length,
      next: this.#steps.at(-1)?.kind ?? null,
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
    const db = new lazy.MemoryNotificationHistoryDB();
    await db.insert(records);
    const step = { kind, db, count: records.length };
    step.timer = lazy.setTimeout(() => this.#drop([step]), this.#undoMs);
    this.#steps.push(step);
    this.#onChange(this.state);
  }

  /**
   * Takes the newest step out.
   *
   * @returns {Promise<?{kind: "removed"|"read",
   *   records: NotificationHistoryRecord[]}>} null when there is none.
   */
  async pop() {
    const step = this.#steps.at(-1);
    if (!step) {
      return null;
    }
    // Before any await, so the timer cannot drop a step being undone.
    this.#drop([step]);
    return { kind: step.kind, records: await step.db.query({}) };
  }

  /**
   * Deletes the matching copies, and drops the steps left with none.
   *
   * @param {NotificationHistoryFilter} filter
   */
  async purge(filter) {
    const empty = [];
    for (const step of [...this.#steps]) {
      step.count -= await step.db.delete(filter);
      if (!step.count) {
        empty.push(step);
      }
    }
    this.#drop(empty);
  }

  #drop(steps) {
    const kept = this.#steps.filter(step => !steps.includes(step));
    if (kept.length == this.#steps.length) {
      return;
    }
    for (const step of steps) {
      lazy.clearTimeout(step.timer);
    }
    this.#steps = kept;
    this.#onChange(this.state);
  }
}
