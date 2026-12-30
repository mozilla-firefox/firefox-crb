/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this file,
 * You can obtain one at http://mozilla.org/MPL/2.0/. */

/**
 * Runs a NotificationHistoryFilter over records held in memory, for the
 * backends that have no query engine of their own.
 */

import { recordKey } from "moz-src:///dom/notification/history/NotificationHistoryDB.sys.mjs";

/**
 * @import { NotificationHistoryRecord } from "moz-src:///dom/notification/history/NotificationHistoryDB.sys.mjs"
 * @import { NotificationHistoryFilter } from "moz-src:///dom/notification/history/NotificationHistoryRequest.sys.mjs"
 */

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Whether a record matches a filter.
 *
 * @param {NotificationHistoryRecord} record
 * @param {NotificationHistoryFilter} filter
 * @returns {boolean}
 */
export function matchesFilter(record, filter) {
  if (filter.keys && !filter.keys.includes(recordKey(record))) {
    return false;
  }
  if (filter.unseen && record.read === true) {
    return false;
  }
  if (filter.origins && !filter.origins.includes(record.originNoSuffix)) {
    return false;
  }
  if (filter.sites) {
    const host = URL.parse(record.originNoSuffix)?.hostname ?? "";
    if (!filter.sites.some(s => host == s || host.endsWith("." + s))) {
      return false;
    }
  }
  if (
    filter.maxAgeDays !== undefined &&
    !(record.timestamp >= Date.now() - filter.maxAgeDays * DAY_MS)
  ) {
    return false;
  }
  if (
    filter.receivedSince !== undefined &&
    !(record.timestamp >= filter.receivedSince)
  ) {
    return false;
  }
  if (
    filter.receivedBefore !== undefined &&
    !(record.timestamp < filter.receivedBefore)
  ) {
    return false;
  }
  if (
    filter.userContextId !== undefined &&
    record.userContextId !== filter.userContextId
  ) {
    return false;
  }
  if (filter.origin !== undefined && record.origin !== filter.origin) {
    return false;
  }
  if (filter.tag !== undefined && record.tag !== filter.tag) {
    return false;
  }
  return true;
}

function compareValues(a, b) {
  if (a === b) {
    return 0;
  }
  if (a === undefined || a === null) {
    return -1;
  }
  if (b === undefined || b === null) {
    return 1;
  }
  if (typeof a == "string" && typeof b == "string") {
    return a.localeCompare(b);
  }
  return a < b ? -1 : 1;
}

/**
 * Filters, sorts (ties on `id`) and cuts the records, and returns copies.
 *
 * @param {Iterable<NotificationHistoryRecord>} records
 * @param {NotificationHistoryFilter} filter
 * @param {{field: string, dir: "asc"|"desc"}} [sort]
 * @param {number} [limit]
 * @returns {NotificationHistoryRecord[]}
 */
export function applyFilter(records, filter, sort, limit) {
  let result = [];
  for (const record of records) {
    if (matchesFilter(record, filter)) {
      result.push(record);
    }
  }
  if (sort) {
    const { field, dir } = sort;
    const sign = dir == "desc" ? -1 : 1;
    result.sort((a, b) => {
      const byField = compareValues(a[field], b[field]) * sign;
      if (byField) {
        return byField;
      }
      if (a.id == b.id) {
        return 0;
      }
      return a.id < b.id ? -1 : 1;
    });
  }
  if (limit !== undefined) {
    result = result.slice(0, limit);
  }
  return result.map(r => structuredClone(r));
}
