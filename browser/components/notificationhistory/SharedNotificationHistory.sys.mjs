/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this file,
 * You can obtain one at http://mozilla.org/MPL/2.0/. */

import { PrivateBrowsingUtils } from "resource://gre/modules/PrivateBrowsingUtils.sys.mjs";
import { defineNotificationHistory } from "moz-src:///dom/notification/history/NotificationHistory.sys.mjs";

const { connect, Recorder } = defineNotificationHistory(
  "notificationhistory.json",
  {
    enabledPref: "browser.notificationHistory.enabled",
    accept: { persistent: true, nonPersistent: true },
    retention: { maxEntries: 1000, maxAgeDays: 30, maxEntriesPerOrigin: 100 },
    // undoMs: 10000 by default, defined in NotificationHistory; 0 means no Undo.
  }
);

/**
 * Connects to the notification history shared by the history UIs (Sidebar,
 * New Tab), so a change made in one UI shows in the others. A
 * NotificationHistoryPageHandler actor reaches it through
 * NotificationHistoryActors.
 *
 * @param {Window} window the chrome window of the caller; a private window
 *   gets the private history.
 * @returns {?NotificationHistoryConnection} a new connection, or null when
 *   browser.notificationHistory.enabled is false; call `disconnect()` on it
 *   when done.
 */
export function connectSharedNotificationHistory(window) {
  return connect({ isPrivate: PrivateBrowsingUtils.isWindowPrivate(window) });
}

export const SharedNotificationHistoryRecorder = Recorder;
