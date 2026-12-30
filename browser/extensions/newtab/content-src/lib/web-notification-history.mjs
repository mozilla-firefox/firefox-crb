/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this file,
 * You can obtain one at http://mozilla.org/MPL/2.0/. */

import { actionTypes as at } from "../../common/Actions.mjs";
import { isWebNotificationsEnabled } from "./web-notification-match.mjs";

const MAX_AGE_DAYS = 30;
const MAX_RECORDS = 1000;

// Only what the Top Sites surfaces render; data and actions stay out of the
// page state.
const DISPLAY_FIELDS = [
  "title",
  "body",
  "tag",
  "dir",
  "icon",
  "requireInteraction",
  "timestamp",
];

/**
 * Turns one history record into a WebNotifications slice entry. A
 * notification's id in the slice is the record's history `key`, which names
 * one record even if two origins share a notification id. `origin` has no
 * container suffix, so a tile matches the notifications of its site from
 * every container.
 *
 * @param {object} record
 * @returns {object}
 */
function toNotification(record) {
  const notification = { id: record.key, origin: record.originNoSuffix };
  for (const field of DISPLAY_FIELDS) {
    if (record[field] !== undefined) {
      notification[field] = record[field];
    }
  }
  return notification;
}

/**
 * @param {object[]} list what `toNotification` returned for each unread record.
 * @returns {object} data for WEB_NOTIFICATIONS_UPDATED.
 */
function toWebNotificationsSlice(list) {
  const notifications = {};
  const byOrigin = {};
  for (const notification of list) {
    notifications[notification.id] = notification;
    (byOrigin[notification.origin] ??= []).push(notification.id);
  }
  return { lastUpdated: Date.now(), notifications, byOrigin };
}

let gConnection = null;

/**
 * Keeps the WebNotifications slice in step with the unread notifications of
 * the history while the New Tab prefs enable the feature.
 */
export class WebNotificationHistory {
  #store;
  #enabled = false;
  #refreshCount = 0;
  #onChange = changes => this.#applyChanges(changes);

  constructor(store) {
    this.#store = store;
  }

  start() {
    this.#update();
    this.#store.subscribe(() => this.#update());
  }

  #update() {
    const enabled = isWebNotificationsEnabled(this.#store.getState());
    if (enabled === this.#enabled) {
      return;
    }
    this.#enabled = enabled;
    if (enabled) {
      /**
       * @backward-compat { version 164 }
       * Firefox versions without the NotificationHistoryNewTab actor do not
       * define this object; the page then shows no web notifications.
       */
      gConnection ??= window.NotificationHistoryPageConnection;
      if (!gConnection) {
        return;
      }
      gConnection.addListener(this.#onChange);
      this.#refresh();
    } else {
      gConnection?.removeListener(this.#onChange);
      this.#refreshCount++;
      this.#store.dispatch({
        type: at.WEB_NOTIFICATIONS_UPDATED,
        data: toWebNotificationsSlice([]),
      });
    }
  }

  /**
   * Applies the changes of one history operation to the slice in a single
   * dispatch, or lists again if the history was "cleared".
   *
   * @param {object[]} changes see the `NotificationHistoryChange` typedef in
   *   dom/notification/history/NotificationHistory.sys.mjs.
   */
  #applyChanges(changes) {
    // What can be undone does not change the slice.
    if (changes[0]?.reason === "undo") {
      return;
    }
    if (changes.some(({ reason }) => reason === "cleared")) {
      this.#refresh();
      return;
    }
    const notifications = {
      ...this.#store.getState().WebNotifications.notifications,
    };
    for (const { key, record } of changes) {
      // The slice only has unread notifications, so a "read" one leaves it too.
      // Only "added" and "unread" changes have a record.
      delete notifications[key];
      if (record && !record.read) {
        notifications[key] = toNotification(record);
      }
    }
    this.#store.dispatch({
      type: at.WEB_NOTIFICATIONS_UPDATED,
      data: toWebNotificationsSlice(Object.values(notifications)),
    });
  }

  async #refresh() {
    const refreshId = ++this.#refreshCount;
    let records;
    try {
      records = await gConnection.list({
        filter: { unseen: true, maxAgeDays: MAX_AGE_DAYS },
        limit: MAX_RECORDS,
      });
    } catch (e) {
      if (refreshId !== this.#refreshCount) {
        return;
      }
      this.#store.dispatch({
        type: at.WEB_NOTIFICATIONS_ERROR,
        data: { message: String(e) },
      });
      return;
    }
    // A later refresh, or disabling the feature, wins over this answer.
    if (refreshId !== this.#refreshCount) {
      return;
    }
    this.#store.dispatch({
      type: at.WEB_NOTIFICATIONS_UPDATED,
      data: toWebNotificationsSlice(records.map(toNotification)),
    });
  }
}

/**
 * Marks notifications as read in the history; the change then removes them
 * from the WebNotifications slice.
 *
 * @param {string[]} ids slice ids, i.e. history keys.
 * @returns {Promise<void>}
 */
export async function markWebNotificationsRead(ids) {
  await gConnection?.markRead(ids);
}

/**
 * Responds to a click on a history entry: marks it read and dispatches it to
 * its service worker if one is still registered. Never opens or focuses a tab.
 *
 * @param {string} id a slice id, i.e. a history key.
 * @param {string} [action] empty for a body click.
 * @returns {Promise<?object>} see the `NotificationHistoryActivation` typedef in
 *   dom/notification/history/NotificationHistory.sys.mjs. Null when the record
 *   is gone or there is no history.
 */
export async function activateWebNotification(id, action) {
  return (await gConnection?.activate(id, action)) ?? null;
}
