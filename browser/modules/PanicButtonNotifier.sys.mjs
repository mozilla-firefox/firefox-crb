/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

import { XPCOMUtils } from "resource://gre/modules/XPCOMUtils.sys.mjs";

const lazy = XPCOMUtils.declareLazy({
  CustomizableUI:
    "moz-src:///browser/components/customizableui/CustomizableUI.sys.mjs",
});

export class PanicButtonNotifier {
  static #instances = new WeakMap();

  /**
   * @param {Window} window
   * @returns {PanicButtonNotifier} The window's instance.
   */
  static forWindow(window) {
    let instance = PanicButtonNotifier.#instances.get(window);
    if (!instance) {
      instance = new PanicButtonNotifier(window);
      PanicButtonNotifier.#instances.set(window, instance);
    }
    return instance;
  }

  /**
   * @param {Window} window
   */
  static init(window) {
    PanicButtonNotifier.forWindow(window).init();
  }

  #window;
  #initialized;

  /**
   * @param {Window} window The browser window that shows the notification.
   */
  constructor(window) {
    this.#window = window;
  }

  init() {
    this.#initialized = true;
    if (this.#window.PanicButtonNotifierShouldNotify) {
      delete this.#window.PanicButtonNotifierShouldNotify;
      this.notify();
    }
  }

  createPanelIfNeeded() {
    let { document } = this.#window;
    // Lazy load the panic-button-success-notification panel the first time we need to display it.
    if (!document.getElementById("panic-button-success-notification")) {
      let template = document.getElementById("panicButtonNotificationTemplate");
      template.replaceWith(template.content);
    }
  }

  notify() {
    let win = this.#window;
    if (!this.#initialized) {
      win.PanicButtonNotifierShouldNotify = true;
      return;
    }
    // Display notification panel here...
    try {
      let { document } = win;
      this.createPanelIfNeeded();
      let popup = document.getElementById("panic-button-success-notification");
      popup.hidden = false;

      // To close the popup in 3 seconds after the popup is shown but left uninteracted.
      let closePopup = () => {
        popup.hidePopup();
      };
      popup.addEventListener("popupshown", () => {
        this.timer = win.setTimeout(closePopup, 3000);
      });

      let closeButton = document.getElementById(
        "panic-button-success-closebutton"
      );
      closeButton.addEventListener("command", closePopup);

      // To prevent the popup from closing when user tries to interact with the
      // popup using mouse or keyboard.
      let onUserInteractsWithPopup = () => {
        win.clearTimeout(this.timer);
      };
      popup.addEventListener("mouseover", onUserInteractsWithPopup);
      win.addEventListener("keydown", onUserInteractsWithPopup);

      let removeListeners = () => {
        popup.removeEventListener("mouseover", onUserInteractsWithPopup);
        win.removeEventListener("keydown", onUserInteractsWithPopup);
        popup.removeEventListener("popuphidden", removeListeners);
        closeButton.removeEventListener("command", closePopup);
        win.clearTimeout(this.timer);
      };
      popup.addEventListener("popuphidden", removeListeners);

      let widget = lazy.CustomizableUI.getWidget("panic-button").forWindow(win);
      let anchor = widget.anchor.icon;
      popup.openPopup(anchor, popup.getAttribute("position"));
    } catch (ex) {
      console.error(ex);
    }
  }
}
