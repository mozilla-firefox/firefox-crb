/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this file,
 * You can obtain one at http://mozilla.org/MPL/2.0/. */

import { actorConfigFor } from "moz-src:///browser/components/notificationhistory/NotificationHistoryActors.sys.mjs";

/**
 * The actor that defines `window.NotificationHistoryPageConnection` in a page
 * in another process: its connection to a notification history. That object has
 * the NotificationHistoryConnection methods that NotificationHistoryActors
 * allows for this actor, plus `addListener` and `removeListener`. Each call
 * goes to NotificationHistoryPageHandler, which checks the same list again.
 *
 * It differs from a NotificationHistoryConnection in that:
 * - every method returns a promise, except `addListener` and `removeListener`;
 * - there is no `disconnect`: the parent disconnects when the page goes away;
 * - after a `list` that failed, each listener gets its next record changes as
 *   "cleared", since the page may have no full copy to apply them to.
 *
 * Pages should add their listener before the first `list`, so no change is
 * missed in between.
 */
export class NotificationHistoryPageConnection extends JSWindowActorChild {
  #listeners = new Set();
  // The listeners whose next changes are replaced by "cleared". A later list
  // that succeeds does not take one out, since it may be for another request.
  #needReload = new Set();

  actorCreated() {
    const methods = actorConfigFor(this)?.methods ?? [];
    if (!methods.length) {
      return;
    }
    const connection = {
      addListener: fn => {
        this.#listeners.add(fn);
      },
      removeListener: fn => {
        this.#listeners.delete(fn);
        this.#needReload.delete(fn);
      },
    };
    for (const name of methods) {
      connection[name] = (...args) => this.#callParent(name, args);
    }
    const window = Cu.waiveXrays(this.contentWindow);
    window.NotificationHistoryPageConnection = Cu.cloneInto(
      connection,
      window,
      { cloneFunctions: true }
    );
  }

  // DOMDocElementInserted only creates the actor.
  handleEvent() {}

  #callParent(name, args) {
    const window = this.contentWindow;
    return new window.Promise((resolve, reject) =>
      this.sendQuery(name, args).then(
        result => resolve(Cu.cloneInto(result, window)),
        e => {
          if (name == "list") {
            this.#needReload = new Set(this.#listeners);
          }
          // The page cannot read an error of this privileged scope.
          reject(new window.Error(e?.message ?? String(e)));
        }
      )
    );
  }

  // The parent sends "changed" from the page's first call on, until the page
  // goes away.
  receiveMessage({ name, data }) {
    if (name != "changed") {
      return;
    }
    // An "undo" change does not touch the records, so it is never replaced.
    const isUndo = data[0]?.reason == "undo";
    for (const fn of this.#listeners) {
      const changes =
        !isUndo && this.#needReload.delete(fn) ? [{ reason: "cleared" }] : data;
      try {
        fn(Cu.cloneInto(changes, this.contentWindow));
      } catch (e) {
        console.error(e);
      }
    }
  }
}

// Each actor in NotificationHistoryActors loads its child as `${name}Child`.
export { NotificationHistoryPageConnection as NotificationHistoryNewTabChild };
