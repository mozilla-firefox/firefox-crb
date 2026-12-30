/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this file,
 * You can obtain one at http://mozilla.org/MPL/2.0/. */

const lazy = {};

ChromeUtils.defineESModuleGetters(lazy, {
  connectSharedNotificationHistory:
    "moz-src:///browser/components/notificationhistory/SharedNotificationHistory.sys.mjs",
});

/**
 * For each NotificationHistoryPageConnection / NotificationHistoryPageHandler
 * actor, by its name in DesktopActorRegistry: how its pages connect to their
 * history and the NotificationHistoryConnection methods they may call.
 * NotificationHistoryPageConnection exports only those methods to the page and
 * NotificationHistoryPageHandler only runs those. A new actor needs its
 * registry entry, its entry here and a `${name}Child` alias of
 * NotificationHistoryPageConnection and a `${name}Parent` alias of
 * NotificationHistoryPageHandler, all under the same name.
 *
 * `connect(window)` is the function the history's module exports to its UIs,
 * like `connectSharedNotificationHistory`; the module loads on the first call.
 */
const ACTORS = Object.freeze({
  NotificationHistoryNewTab: Object.freeze({
    connect: window => lazy.connectSharedNotificationHistory(window),
    methods: Object.freeze(["list", "markRead", "activate"]),
  }),
});

/**
 * Decided from the actor's name only, which the registry sets, never from the
 * page URL, which content reports.
 *
 * @param {JSWindowActorParent} actor a NotificationHistoryPageHandler.
 * @returns {?{connect: (window: Window) => ?NotificationHistoryConnection,
 *   methods: readonly string[]}} null for an actor not listed here.
 */
export function actorConfigFor(actor) {
  return ACTORS[actor.name] ?? null;
}
