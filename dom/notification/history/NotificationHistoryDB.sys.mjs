/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this file,
 * You can obtain one at http://mozilla.org/MPL/2.0/. */

/**
 * @import { NotificationHistoryFilter } from "moz-src:///dom/notification/history/NotificationHistoryRequest.sys.mjs"
 */

/**
 * @typedef {object} NotificationHistoryRecord
 * nsINotificationStorageEntry without `navigate`, which a click from the
 * history never follows, with the field names NotificationStorage.put stores
 * today.
 * @property {string} id                 the notification id; unique only
 *                                       within an origin
 * @property {string} title
 * @property {string} body
 * @property {string} tag
 * @property {string} icon
 * @property {string} dir
 * @property {string} lang
 * @property {boolean} requireInteraction
 * @property {boolean} silent
 * @property {string} [dataSerialized]
 * @property {Array<{name: string, title: string}>} [actions]
 * @property {string} [serviceWorkerRegistrationScope] persistent only
 * @property {number} timestamp          ms, set by the recorder
 * @property {string} origin             with the OriginAttributes suffix
 * @property {string} originNoSuffix
 * @property {string} baseDomain
 * @property {number} userContextId
 * @property {boolean} read
 */

/**
 * The identity of a record: its origin and its id, which alone can repeat
 * across origins. Derived, never stored.
 *
 * @param {NotificationHistoryRecord} record
 * @returns {string}
 */
export function recordKey(record) {
  return `${record.origin}\n${record.id}`;
}

/**
 * Base class of every storage backend. A backend stores records and runs
 * filters; it has no rules of its own. Every method is async.
 */
export class NotificationHistoryDB {
  /**
   * @param {NotificationHistoryFilter} _filter
   * @param {{field: string, dir: "asc"|"desc"}} [_sort]
   * @param {number} [_limit] applied after `_sort`.
   * @returns {Promise<NotificationHistoryRecord[]>} copies.
   */
  async query(_filter, _sort, _limit) {
    throw new Error("not implemented");
  }

  /**
   * Adds the records, replacing any record with the same origin and id.
   *
   * @param {NotificationHistoryRecord[]} _records
   */
  async insert(_records) {
    throw new Error("not implemented");
  }

  /**
   * @param {NotificationHistoryFilter} _filter
   * @param {object} _changes fields to set on every matching record.
   * @returns {Promise<number>} how many records matched.
   */
  async update(_filter, _changes) {
    throw new Error("not implemented");
  }

  /**
   * @param {NotificationHistoryFilter} _filter
   * @returns {Promise<number>} how many records were deleted.
   */
  async delete(_filter) {
    throw new Error("not implemented");
  }
}
