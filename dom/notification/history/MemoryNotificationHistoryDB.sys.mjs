/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this file,
 * You can obtain one at http://mozilla.org/MPL/2.0/. */

import {
  NotificationHistoryDB,
  recordKey,
} from "moz-src:///dom/notification/history/NotificationHistoryDB.sys.mjs";
import {
  applyFilter,
  matchesFilter,
} from "moz-src:///dom/notification/history/NotificationHistoryFilterUtils.sys.mjs";

/**
 * Keeps the records in a Map; nothing is saved.
 */
export class MemoryNotificationHistoryDB extends NotificationHistoryDB {
  #records = new Map();

  async query(filter, sort, limit) {
    return applyFilter(this.#records.values(), filter, sort, limit);
  }

  async insert(records) {
    for (const record of records) {
      this.#records.set(recordKey(record), structuredClone(record));
    }
  }

  async update(filter, changes) {
    let count = 0;
    for (const record of this.#records.values()) {
      if (matchesFilter(record, filter)) {
        Object.assign(record, structuredClone(changes));
        count++;
      }
    }
    return count;
  }

  async delete(filter) {
    let count = 0;
    for (const [key, record] of this.#records) {
      if (matchesFilter(record, filter)) {
        this.#records.delete(key);
        count++;
      }
    }
    return count;
  }
}
