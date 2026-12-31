/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

/** @import {Store} from "resource://newtab/lib/Store.sys.mjs" */

import {
  actionTypes as at,
  actionCreators as ac,
} from "resource://newtab/common/Actions.mjs";

/**
 * Sends "Arm" to the widget frame named in WIDGETS_FRAME_ARM, then sends
 * WIDGETS_FRAME_FOCUSED with the same key to the tab that asked, once the
 * frame has focus.
 */
export class WidgetFrameFocusFeed {
  /** @type {Store} */
  store = null;

  /** @type {WeakSet<WindowGlobalParent>} */
  #armed = new WeakSet();

  /**
   * @param {string} key - name of the card's frame
   * @param {MozBrowser} browser - the New Tab browser that sent the action
   * @param {string} target - port id of the New Tab that sent the action
   */
  #arm(key, browser, target) {
    const frame = /** @type {CanonicalBrowsingContext} */ (
      browser?.browsingContext?.children.find(child => child.name === key)
    );
    const windowGlobal = frame?.currentWindowGlobal;
    if (!windowGlobal || this.#armed.has(windowGlobal)) {
      return;
    }
    let actor;
    try {
      actor = windowGlobal.getActor("NewTabWidgetFrame");
    } catch {
      return;
    }
    this.#armed.add(windowGlobal);
    actor.sendQuery("Arm").then(
      () =>
        this.store.dispatch(
          ac.OnlyToOneContent(
            { type: at.WIDGETS_FRAME_FOCUSED, data: { key } },
            target
          )
        ),
      // Rejected when the frame goes away before it has focus.
      () => {}
    );
  }

  onAction(action) {
    if (action.type === at.WIDGETS_FRAME_ARM) {
      this.#arm(
        action.data?.key,
        action._target?.browser,
        action.meta?.fromTarget
      );
    }
  }
}
