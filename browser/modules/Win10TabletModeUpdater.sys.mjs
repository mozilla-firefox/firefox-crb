/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

import { AppConstants } from "resource://gre/modules/AppConstants.sys.mjs";
import { XPCOMUtils } from "resource://gre/modules/XPCOMUtils.sys.mjs";

const lazy = XPCOMUtils.declareLazy({
  WindowsUIUtils: {
    service: "@mozilla.org/windows-ui-utils;1",
    iid: Ci.nsIWindowsUIUtils,
  },
});

// Propagates Win10's tablet mode into the browser CSS. (Win11's tablet mode is
// more like non-tablet mode and has no need for this.)
export class Win10TabletModeUpdater {
  static #instances = new WeakMap();

  /**
   * @param {Window} window
   */
  static init(window) {
    let instance = new Win10TabletModeUpdater(window);
    Win10TabletModeUpdater.#instances.set(window, instance);
    instance.init();
  }

  /**
   * @param {Window} window
   */
  static uninit(window) {
    Win10TabletModeUpdater.#instances.get(window)?.uninit();
    Win10TabletModeUpdater.#instances.delete(window);
  }

  #window;

  /**
   * @param {Window} window The browser window whose root gets the attribute.
   */
  constructor(window) {
    this.#window = window;
  }

  init() {
    if (AppConstants.platform == "win") {
      this.update(lazy.WindowsUIUtils.inWin10TabletMode);
      Services.obs.addObserver(this, "tablet-mode-change");
    }
  }

  uninit() {
    if (AppConstants.platform == "win") {
      Services.obs.removeObserver(this, "tablet-mode-change");
    }
  }

  observe(subject, topic, data) {
    this.update(data == "win10-tablet-mode");
  }

  update(isInTabletMode) {
    let { document } = this.#window;
    if (isInTabletMode) {
      document.documentElement.setAttribute("win10-tablet-mode", "true");
    } else {
      document.documentElement.removeAttribute("win10-tablet-mode");
    }
  }
}
