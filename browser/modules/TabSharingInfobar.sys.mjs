/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

const lazy = {};
ChromeUtils.defineESModuleGetters(lazy, {
  webrtcUI: "resource:///modules/webrtcUI.sys.mjs",
});

const NOTIFICATION_VALUE = "webrtc-sharing-tab";

/**
 * Shows a notification bar in a browser window while a tab is being shared, in
 * whichever window that tab is. webrtcUI creates one for every browser window
 * when tab sharing starts, and destroys them when it ends.
 */
export class TabSharingInfobar {
  #window;
  #destroyed = false;
  #notification = null;
  // Lets update() notice that it was superseded while appending the bar.
  #updateCount = 0;
  #onTabShareChanged = () => this.update();

  /**
   * @param {Window} window - The browser window to show the bar in.
   */
  constructor(window) {
    this.#window = window;
    lazy.webrtcUI.on("tab-share-changed", this.#onTabShareChanged);
    window.gBrowser.tabContainer.addEventListener("TabSelect", this);
    this.update();
  }

  destroy() {
    this.#destroyed = true;
    lazy.webrtcUI.off("tab-share-changed", this.#onTabShareChanged);
    this.#window.gBrowser?.tabContainer.removeEventListener("TabSelect", this);
    this.#updateCount++;
    this.#removeNotification();
  }

  // The tab share the bar is about, which is the oldest one. Its browsers
  // change when a tab moves to another window, so this isn't cached.
  get #share() {
    return lazy.webrtcUI.getTabShares()[0];
  }

  handleEvent(event) {
    switch (event.type) {
      case "TabSelect":
        this.update();
        break;
      case "click": {
        let link = event.target.closest("a[href]");
        let share = this.#share;
        if (link && share) {
          event.preventDefault();
          this.#selectTab(
            link.dataset.l10nName == "shared-tab"
              ? share.sharedBrowser
              : share.sharingBrowser
          );
        }
        break;
      }
    }
  }

  /**
   * Appends, updates or removes the notification bar to match the current tab
   * shares.
   */
  async update() {
    if (this.#destroyed) {
      return;
    }
    let updateCount = ++this.#updateCount;
    let share = this.#share;
    if (!share) {
      this.#removeNotification();
      return;
    }
    let { sharedBrowser, sharingBrowser } = share;
    let { document, gBrowser, gNotificationBox } = this.#window;

    if (!this.#notification) {
      let notification = await gNotificationBox.appendNotification(
        NOTIFICATION_VALUE,
        { priority: gNotificationBox.PRIORITY_INFO_MEDIUM },
        [
          {
            "l10n-id": "webrtc-sharing-tab-stop-button",
            primary: true,
            callback: () => {
              this.stopSharing();
              // The bar is removed once the share has actually ended.
              return true;
            },
          },
        ],
        false,
        false
      );
      if (updateCount != this.#updateCount) {
        notification.close();
        return;
      }
      notification.append(this.#createMessage());
      this.#notification = notification;
    }

    let message = this.#notification.querySelector("[slot='message']");
    document.l10n.setAttributes(message, "webrtc-sharing-tab", {
      sharedTab: lazy.webrtcUI.getHostOrExtensionName(sharedBrowser.currentURI),
      sharingTab: lazy.webrtcUI.getHostOrExtensionName(
        sharingBrowser.currentURI
      ),
    });
    let { selectedBrowser } = gBrowser;
    // Each website links to its tab, unless that's the tab the user is on.
    for (let [name, browser] of [
      ["shared-tab", sharedBrowser],
      ["sharing-tab", sharingBrowser],
    ]) {
      // A localization may have left a website out of the message.
      let link = message.querySelector(`a[data-l10n-name='${name}']`);
      if (!link) {
        continue;
      }
      if (browser == selectedBrowser) {
        link.removeAttribute("href");
      } else {
        link.setAttribute("href", "#");
      }
    }
  }

  #selectTab(browser) {
    let win = browser.documentGlobal;
    let tab = win.gBrowser?.getTabForBrowser(browser);
    if (tab) {
      win.gBrowser.selectedTab = tab;
      win.focus();
    }
  }

  #createMessage() {
    let message = this.#window.document.createElement("span");
    message.slot = "message";
    message.addEventListener("click", this);
    for (let name of ["shared-tab", "sharing-tab"]) {
      let link = this.#window.document.createElement("a");
      link.dataset.l10nName = name;
      message.append(link);
    }
    return message;
  }

  /**
   * Ends the tab share the notification bar is about, without switching to
   * the tab doing the sharing.
   */
  stopSharing() {
    let share = this.#share;
    if (share) {
      lazy.webrtcUI.clearPermissionsAndStopSharing(
        ["screen"],
        share.sharingBrowser
      );
    }
  }

  #removeNotification() {
    this.#notification?.close();
    this.#notification = null;
  }
}
