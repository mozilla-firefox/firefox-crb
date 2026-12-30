/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this file,
 * You can obtain one at http://mozilla.org/MPL/2.0/. */

import { NotificationHistoryDB } from "moz-src:///dom/notification/history/NotificationHistoryDB.sys.mjs";
import {
  applyFilter,
  matchesFilter,
} from "moz-src:///dom/notification/history/NotificationHistoryFilterUtils.sys.mjs";

const lazy = {};

ChromeUtils.defineESModuleGetters(lazy, {
  JSONFile: "resource://gre/modules/JSONFile.sys.mjs",
});

function isPlainObject(value) {
  return typeof value == "object" && value !== null && !Array.isArray(value);
}

function toRoot(data) {
  const root = Object.create(null);
  if (!isPlainObject(data)) {
    return root;
  }
  for (const [origin, byId] of Object.entries(data)) {
    if (!isPlainObject(byId)) {
      continue;
    }
    root[origin] = Object.create(null);
    for (const [id, record] of Object.entries(byId)) {
      if (isPlainObject(record)) {
        root[origin][id] = record;
      }
    }
  }
  return root;
}

/**
 * Stores the records in a JSON file in the profile, with the shape
 * notificationstore.json has today: `{ [origin]: { [id]: record } }`.
 * The file is read on the first operation; writes are batched by JSONFile.
 */
export class JsonNotificationHistoryDB extends NotificationHistoryDB {
  #file;

  /**
   * @param {string} fileName the file name in the profile directory.
   */
  constructor(fileName) {
    super();
    this.#file = new lazy.JSONFile({
      path: PathUtils.join(PathUtils.profileDir, fileName),
      dataPostProcessor: toRoot,
    });
  }

  async #root() {
    await this.#file.load();
    return this.#file.data;
  }

  *#all(root) {
    for (const byId of Object.values(root)) {
      yield* Object.values(byId);
    }
  }

  async query(filter, sort, limit) {
    return applyFilter(this.#all(await this.#root()), filter, sort, limit);
  }

  async insert(records) {
    const root = await this.#root();
    for (const record of records) {
      root[record.origin] ??= Object.create(null);
      root[record.origin][record.id] = structuredClone(record);
    }
    this.#file.saveSoon();
  }

  async update(filter, changes) {
    const root = await this.#root();
    let count = 0;
    for (const record of this.#all(root)) {
      if (matchesFilter(record, filter)) {
        Object.assign(record, structuredClone(changes));
        count++;
      }
    }
    if (count) {
      this.#file.saveSoon();
    }
    return count;
  }

  async delete(filter) {
    if (!this.#file.dataReady && !Object.keys(filter).length) {
      // Deleting everything does not need to read the file first.
      await IOUtils.remove(this.#file.path, { ignoreAbsent: true });
      this.#file.data = Object.create(null);
      return 0;
    }
    const root = await this.#root();
    const count = this.#deleteMatching(root, filter);
    if (count) {
      this.#file.saveSoon();
    }
    return count;
  }

  #deleteMatching(root, filter) {
    let count = 0;
    for (const [origin, byId] of Object.entries(root)) {
      for (const [id, record] of Object.entries(byId)) {
        if (matchesFilter(record, filter)) {
          delete byId[id];
          count++;
        }
      }
      if (!Object.keys(byId).length) {
        delete root[origin];
      }
    }
    return count;
  }
}
