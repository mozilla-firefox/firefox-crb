/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

import { AppConstants } from "resource://gre/modules/AppConstants.sys.mjs";

// Registers browser windows with AeroPeek taskbar previews on Windows.
export class Win7Features {
  static #instances = new WeakMap();

  /**
   * @param {Window} window
   * @returns {Win7Features} The window's instance.
   */
  static forWindow(window) {
    let instance = Win7Features.#instances.get(window);
    if (!instance) {
      instance = new Win7Features(window);
      Win7Features.#instances.set(window, instance);
    }
    return instance;
  }

  /**
   * @param {Window} window
   */
  static onOpenWindow(window) {
    Win7Features.forWindow(window).onOpenWindow();
  }

  /**
   * @param {Window} window
   */
  static onCloseWindow(window) {
    Win7Features.#instances.get(window)?.onCloseWindow();
  }

  #window;
  #aeroPeek = null;
  handledOpening = false;
  available = false;

  /**
   * @param {Window} window The browser window to register with AeroPeek.
   */
  constructor(window) {
    this.#window = window;
    const WINTASKBAR_CONTRACTID = "@mozilla.org/windows-taskbar;1";
    if (
      AppConstants.platform == "win" &&
      WINTASKBAR_CONTRACTID in Cc &&
      Cc[WINTASKBAR_CONTRACTID].getService(Ci.nsIWinTaskbar).available
    ) {
      this.#aeroPeek = ChromeUtils.importESModule(
        "resource:///modules/WindowsPreviewPerTab.sys.mjs"
      ).AeroPeek;
      this.available = true;
    }
  }

  onOpenWindow() {
    if (this.#aeroPeek) {
      this.#aeroPeek.onOpenWindow(this.#window);
      this.handledOpening = true;
    }
  }

  onCloseWindow() {
    if (this.handledOpening) {
      this.#aeroPeek.onCloseWindow(this.#window);
    }
  }
}
