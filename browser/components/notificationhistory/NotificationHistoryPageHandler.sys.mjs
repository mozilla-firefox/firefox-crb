/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this file,
 * You can obtain one at http://mozilla.org/MPL/2.0/. */

import { actorConfigFor } from "moz-src:///browser/components/notificationhistory/NotificationHistoryActors.sys.mjs";

/**
 * Serves the notification history calls of a page in another process. The
 * history, and the NotificationHistoryConnection methods the page may call,
 * are the ones NotificationHistoryActors gives for this actor's name. To that
 * history it is one more caller: it connects with the window of its tab, so
 * the page never chooses between the public and the private history.
 */
export class NotificationHistoryPageHandler extends JSWindowActorParent {
  #historyConnection = null;

  // Connects on the first call, not when the actor is created, so a preloaded
  // page that nobody sees does not load the history. From then on every change
  // is sent as "changed": a listener cannot cross processes, so the page's own
  // listeners stay in the child.
  #connect(connect) {
    if (!this.#historyConnection) {
      const window = this.browsingContext.topChromeWindow;
      if (!window) {
        throw new Error(
          "NotificationHistoryPageHandler: the tab has no window"
        );
      }
      const connection = connect(window);
      if (!connection) {
        throw new Error(
          "NotificationHistoryPageHandler: the history is disabled"
        );
      }
      connection.addListener(changes => {
        this.sendAsyncMessage("changed", changes);
      });
      this.#historyConnection = connection;
    }
    return this.#historyConnection;
  }

  async receiveMessage({ name, data }) {
    // Checked before connecting, so a refused call does not load the history.
    const config = actorConfigFor(this);
    if (!config?.methods.includes(name)) {
      throw new Error(
        `NotificationHistoryPageHandler: ${this.name} may not call ${name}`
      );
    }
    if (!Array.isArray(data)) {
      throw new TypeError(
        `NotificationHistoryPageHandler: ${name} takes an array of arguments`
      );
    }
    return this.#connect(config.connect)[name](...data);
  }

  didDestroy() {
    this.#historyConnection?.disconnect();
    this.#historyConnection = null;
  }
}

// Each actor in NotificationHistoryActors loads its parent as `${name}Parent`.
export { NotificationHistoryPageHandler as NotificationHistoryNewTabParent };
