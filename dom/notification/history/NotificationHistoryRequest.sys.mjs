/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this file,
 * You can obtain one at http://mozilla.org/MPL/2.0/. */

/**
 * Defines the requests callers pass to NotificationHistory, and validates them.
 */

/**
 * @typedef {object} NotificationHistoryFilter
 * Which records. Every field is optional; an empty filter matches every record.
 * @property {string[]} [keys]           see `recordKey`
 * @property {boolean} [unseen]          only records whose `read` is not true
 * @property {string[]} [origins]        matched against `originNoSuffix`
 * @property {string[]} [sites]          hosts, IPv6 ones in brackets; a record
 *                                       matches its host or a subdomain of it
 * @property {number} [maxAgeDays]       `timestamp` within the last days
 * @property {number} [receivedSince]    `timestamp` at or after, in ms
 * @property {number} [receivedBefore]   `timestamp` before, in ms
 * @property {number} [userContextId]
 * @property {string} [origin]           exact `origin`, with suffix
 * @property {string} [tag]
 */

/**
 * @typedef {object} NotificationHistoryRequest
 * Which records, in which order and how many.
 * @property {NotificationHistoryFilter} filter
 * @property {{field: string, dir: "asc"|"desc"}} [sort] newest first if missing.
 * @property {number} [limit] the most records to return, applied after `sort`;
 *   no limit if missing.
 */

/** The fields `sort` accepts. */
export const SORTABLE = Object.freeze([
  "timestamp",
  "title",
  "baseDomain",
  "read",
]);

function isStringArray(value) {
  return Array.isArray(value) && value.every(v => typeof v == "string");
}

const FILTER_FIELDS = {
  keys: (v, { maxKeys }) =>
    isStringArray(v) && (maxKeys == null || v.length <= maxKeys),
  unseen: v => typeof v == "boolean",
  origins: v => isStringArray(v) && v.every(o => URL.parse(o)?.origin === o),
  sites: v =>
    isStringArray(v) && v.every(s => /^([^/:]+|\[[\da-f:.]+\])$/i.test(s)),
  maxAgeDays: v => Number.isFinite(v) && v > 0,
  receivedSince: Number.isFinite,
  receivedBefore: Number.isFinite,
  userContextId: v => Number.isInteger(v) && v >= 0,
  origin: v => typeof v == "string" && !!v.length,
  tag: v => typeof v == "string",
};

/**
 * Returns a validated copy of a filter. Throws on an unknown field or a bad
 * value.
 *
 * @param {NotificationHistoryFilter} filter
 * @param {object} limits
 * @param {number} [limits.maxKeys] the most keys the filter can name; no limit
 *   if missing.
 * @returns {NotificationHistoryFilter}
 */
export function validateFilter(filter, { maxKeys }) {
  if (typeof filter != "object" || filter === null || Array.isArray(filter)) {
    throw new TypeError("A notification history filter must be an object");
  }
  const copy = {};
  for (const [field, value] of Object.entries(filter)) {
    const isValid = Object.hasOwn(FILTER_FIELDS, field) && FILTER_FIELDS[field];
    if (!isValid) {
      throw new TypeError(
        `Unknown notification history filter field: ${field}`
      );
    }
    if (!isValid(value, { maxKeys })) {
      throw new TypeError(
        `Bad value for notification history filter: ${field}`
      );
    }
    copy[field] = structuredClone(value);
  }
  return copy;
}
