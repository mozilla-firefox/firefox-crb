/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

export class CombinedStopReload {
  static #instances = new WeakMap();

  /**
   * @param {Window} window
   * @returns {CombinedStopReload} The window's instance.
   */
  static forWindow(window) {
    let instance = CombinedStopReload.#instances.get(window);
    if (!instance) {
      instance = new CombinedStopReload(window);
      CombinedStopReload.#instances.set(window, instance);
    }
    return instance;
  }

  /**
   * @param {Window} window
   */
  static ensureInitialized(window) {
    CombinedStopReload.forWindow(window).ensureInitialized();
  }

  /**
   * @param {Window} window
   */
  static uninit(window) {
    CombinedStopReload.#instances.get(window)?.uninit();
    CombinedStopReload.#instances.delete(window);
  }

  #window;
  #initialized;
  #destroyed;
  #stopClicked;
  #timer;

  /**
   * @param {Window} window The browser window whose stop and reload buttons
   *   are combined.
   */
  constructor(window) {
    this.#window = window;
  }

  // Try to initialize. Returns whether initialization was successful, which
  // may mean we had already initialized.
  ensureInitialized() {
    if (this.#initialized) {
      return true;
    }
    if (this.#destroyed) {
      return false;
    }

    let { document } = this.#window;
    let reload = document.getElementById("reload-button");
    let stop = document.getElementById("stop-button");
    // It's possible the stop/reload buttons have been moved to the palette.
    // They may be reinserted later, so we will retry initialization if/when
    // we get notified of document loads.
    if (!stop || !reload) {
      return false;
    }

    this.#initialized = true;
    if (!this.#window.XULBrowserWindow.stopCommand.hasAttribute("disabled")) {
      reload.setAttribute("displaystop", "true");
    }
    stop.addEventListener("click", this);

    // Removing attributes based on the observed command doesn't happen if the button
    // is in the palette when the command's attribute is removed (cf. bug 309953)
    for (let button of [stop, reload]) {
      if (button.hasAttribute("disabled")) {
        let command = document.getElementById(button.getAttribute("command"));
        if (!command.hasAttribute("disabled")) {
          button.removeAttribute("disabled");
        }
      }
    }

    this.reload = reload;
    this.stop = stop;

    return true;
  }

  uninit() {
    this.#destroyed = true;

    if (!this.#initialized) {
      return;
    }

    this.#cancelTransition();
    this.stop.removeEventListener("click", this);
    this.reload = null;
    this.stop = null;
  }

  handleEvent(event) {
    switch (event.type) {
      case "click":
        if (event.button == 0 && !this.stop.disabled) {
          this.#stopClicked = true;
        }
        break;
    }
  }

  switchToStop(aRequest, aWebProgress) {
    if (
      !this.ensureInitialized() ||
      !this.#shouldSwitch(aRequest, aWebProgress)
    ) {
      return;
    }

    this.reload.setAttribute("displaystop", "true");
  }

  switchToReload() {
    if (!this.ensureInitialized() || !this.reload.hasAttribute("displaystop")) {
      return;
    }

    this.reload.removeAttribute("displaystop");

    if (this.#stopClicked) {
      this.#stopClicked = false;
      this.reload.disabled =
        this.#window.XULBrowserWindow.reloadCommand.hasAttribute("disabled");
      return;
    }

    if (this.#timer) {
      return;
    }

    // Temporarily disable the reload button to prevent the user from
    // accidentally reloading the page when intending to click the stop button
    this.reload.disabled = true;
    this.#timer = this.#window.setTimeout(
      function (self) {
        self.#timer = 0;
        self.reload.disabled =
          self.#window.XULBrowserWindow.reloadCommand.hasAttribute("disabled");
      },
      650,
      this
    );
  }

  #shouldSwitch(aRequest, aWebProgress) {
    if (
      aRequest &&
      aRequest.originalURI &&
      (aRequest.originalURI.schemeIs("chrome") ||
        (aRequest.originalURI.schemeIs("about") &&
          aWebProgress.isTopLevel &&
          !aRequest.originalURI.spec.startsWith("about:reader")))
    ) {
      return false;
    }

    return true;
  }

  #cancelTransition() {
    if (this.#timer) {
      this.#window.clearTimeout(this.#timer);
      this.#timer = 0;
    }
  }
}
