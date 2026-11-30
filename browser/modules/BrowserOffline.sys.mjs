/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

// Note that this is also called from non-browser windows on OSX, which do
// share menu items but not much else. See nonbrowser-mac.js.
export class BrowserOffline {
  static #instances = new WeakMap();

  /**
   * @param {Window} window
   * @returns {BrowserOffline} The window's instance.
   */
  static forWindow(window) {
    let instance = BrowserOffline.#instances.get(window);
    if (!instance) {
      instance = new BrowserOffline(window);
      BrowserOffline.#instances.set(window, instance);
    }
    return instance;
  }

  /**
   * @param {Window} window
   */
  static init(window) {
    BrowserOffline.forWindow(window).init();
  }

  /**
   * @param {Window} window
   */
  static uninit(window) {
    BrowserOffline.#instances.get(window)?.uninit();
    BrowserOffline.#instances.delete(window);
  }

  #window;
  #inited = false;

  /**
   * @param {Window} window The window whose offline command is updated.
   */
  constructor(window) {
    this.#window = window;
  }

  // BrowserOffline Public Methods
  init() {
    if (!this.#uiElement) {
      this.#uiElement = this.#window.document.getElementById(
        "cmd_toggleOfflineStatus"
      );
    }

    Services.obs.addObserver(this, "network:offline-status-changed");

    this.#updateOfflineUI(Services.io.offline);

    this.#inited = true;
  }

  uninit() {
    if (this.#inited) {
      Services.obs.removeObserver(this, "network:offline-status-changed");
    }
  }

  toggleOfflineStatus() {
    var ioService = Services.io;

    if (!ioService.offline && !this.#canGoOffline()) {
      this.#updateOfflineUI(false);
      return;
    }

    ioService.offline = !ioService.offline;
  }

  // nsIObserver
  observe(aSubject, aTopic) {
    if (aTopic != "network:offline-status-changed") {
      return;
    }

    // This notification is also received because of a loss in connectivity,
    // which we ignore by updating the UI to the current value of io.offline
    this.#updateOfflineUI(Services.io.offline);
  }

  // BrowserOffline Implementation Methods
  #canGoOffline() {
    try {
      var cancelGoOffline = Cc["@mozilla.org/supports-PRBool;1"].createInstance(
        Ci.nsISupportsPRBool
      );
      Services.obs.notifyObservers(cancelGoOffline, "offline-requested");

      // Something aborted the quit process.
      if (cancelGoOffline.data) {
        return false;
      }
    } catch (ex) {}

    return true;
  }

  #uiElement = null;
  #updateOfflineUI(aOffline) {
    var offlineLocked = Services.prefs.prefIsLocked("network.online");
    this.#uiElement.toggleAttribute("disabled", !!offlineLocked);
    this.#uiElement.toggleAttribute("checked", aOffline);
  }
}
