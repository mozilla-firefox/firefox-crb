/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

import { XPCOMUtils } from "resource://gre/modules/XPCOMUtils.sys.mjs";

const lazy = XPCOMUtils.declareLazy({
  CustomizableUI:
    "moz-src:///browser/components/customizableui/CustomizableUI.sys.mjs",
  SyncedTabs: "resource://services-sync/SyncedTabs.sys.mjs",
  TabsSetupFlowManager:
    "resource:///modules/firefox-view-tabs-setup-manager.sys.mjs",
});

export class FirefoxViewHandler {
  static #instances = new WeakMap();

  /**
   * @param {Window} window
   * @returns {FirefoxViewHandler} The window's instance.
   */
  static forWindow(window) {
    let instance = FirefoxViewHandler.#instances.get(window);
    if (!instance) {
      instance = new FirefoxViewHandler(window);
      FirefoxViewHandler.#instances.set(window, instance);
    }
    return instance;
  }

  /**
   * @param {Window} window
   */
  static init(window) {
    FirefoxViewHandler.forWindow(window).init();
  }

  /**
   * @param {Window} window
   */
  static uninit(window) {
    FirefoxViewHandler.#instances.get(window)?.uninit();
    FirefoxViewHandler.#instances.delete(window);
  }

  #window;

  tab = null;
  BUTTON_ID = "firefox-view-button";

  /**
   * @param {Window} window The browser window whose Firefox View tab and
   *   toolbar button this object manages.
   */
  constructor(window) {
    this.#window = window;
  }

  get button() {
    return this.#window.document.getElementById(this.BUTTON_ID);
  }
  init() {
    lazy.CustomizableUI.addListener(this);
  }
  uninit() {
    lazy.CustomizableUI.removeListener(this);
  }
  onWidgetRemoved(aWidgetId) {
    if (aWidgetId == this.BUTTON_ID && this.tab) {
      this.#window.gBrowser.removeTab(this.tab);
    }
  }
  onWidgetAdded(aWidgetId) {
    if (aWidgetId === this.BUTTON_ID) {
      this.button.removeAttribute("open");
    }
  }
  openTab(section) {
    let { gBrowser } = this.#window;
    let viewURL = "about:firefoxview";
    if (section) {
      viewURL = `${viewURL}#${section}`;
    }
    // Need to account for navigation to Firefox View pages, but keep a tab
    // that hasn't committed its first load yet, e.g. when a click follows the
    // mousedown that opened it.
    if (
      this.tab &&
      !this.tab.linkedBrowser.browsingContext.currentWindowGlobal
        .isInitialDocument &&
      this.tab.linkedBrowser.currentURI.spec.split("#")[0] != viewURL
    ) {
      gBrowser.removeTab(this.tab);
      this.tab = null;
    }
    if (!this.tab) {
      this.tab = gBrowser.addTrustedTab(viewURL);
      this.tab.addEventListener("TabClose", this, { once: true });
      gBrowser.tabContainer.addEventListener("TabSelect", this);
      this.#window.addEventListener("activate", this);
      gBrowser.hideTab(this.tab);
      this.button?.setAttribute("aria-controls", this.tab.linkedPanel);
    }
    // we put this here to avoid a race condition that would occur
    // if this was called in response to "TabSelect"
    this.#closeDeviceConnectedTab();
    gBrowser.selectedTab = this.tab;
  }
  openToolbarMouseEvent(event, section) {
    if (event?.type == "mousedown" && event?.button != 0) {
      return;
    }
    this.openTab(section);
  }
  handleEvent(e) {
    switch (e.type) {
      case "TabSelect": {
        const selected = e.target == this.tab;
        this.button?.toggleAttribute("open", selected);
        this.button?.setAttribute("aria-pressed", selected);
        this.#recordViewIfTabSelected();
        this.#onTabForegrounded();
        // If Fx View is opened, add temporary style to make first available tab focusable
        // When Fx View is closed, remove temporary -moz-user-focus style from first available tab
        this.#window.gBrowser.visibleTabs[0].style.MozUserFocus =
          e.target == this.tab ? "normal" : "";
        break;
      }
      case "TabClose":
        this.tab = null;
        this.#window.gBrowser.tabContainer.removeEventListener(
          "TabSelect",
          this
        );
        this.button?.removeAttribute("aria-controls");
        break;
      case "activate":
        this.#onTabForegrounded();
        break;
    }
  }
  #closeDeviceConnectedTab() {
    if (!lazy.TabsSetupFlowManager.didFxaTabOpen) {
      return;
    }
    let { gBrowser } = this.#window;
    // close the tab left behind after a user pairs a device and
    // is redirected back to the Firefox View tab
    const fxaRoot = Services.prefs.getCharPref(
      "identity.fxaccounts.remote.root"
    );
    const fxDeviceConnectedTab = gBrowser.tabs.find(tab =>
      tab.linkedBrowser.currentURI.displaySpec.startsWith(
        `${fxaRoot}pair/auth/complete`
      )
    );

    if (!fxDeviceConnectedTab) {
      return;
    }

    if (gBrowser.tabs.length <= 2) {
      // if its the only tab besides the Firefox View tab,
      // open a new tab first so the browser doesn't close
      gBrowser.addTrustedTab("about:newtab");
    }
    gBrowser.removeTab(fxDeviceConnectedTab);
    lazy.TabsSetupFlowManager.didFxaTabOpen = false;
  }
  #onTabForegrounded() {
    if (this.tab?.selected) {
      lazy.SyncedTabs.syncTabs();
    }
  }
  #recordViewIfTabSelected() {
    if (this.tab?.selected) {
      const PREF_NAME = "browser.firefox-view.button-clicks";
      const MAX_DAYS_COUNT = 30 * 24 * 60 * 60 * 1000;
      let buttonClicksData = JSON.parse(
        Services.prefs.getStringPref(
          PREF_NAME,
          '{"count":0,"lastCountTime":""}'
        )
      );
      let { count, lastCountTime } = buttonClicksData;
      // Record telemetry
      Glean.firefoxviewNext.tabSelectedToolbarbutton.record();

      if (Math.round(Date.now()) - lastCountTime >= MAX_DAYS_COUNT) {
        // reset count every 30 days
        count = 0;
      } else {
        count++;
      }
      buttonClicksData.lastCountTime = Math.round(Date.now());
      buttonClicksData.count = count;
      Services.prefs.setStringPref(PREF_NAME, JSON.stringify(buttonClicksData));
    }
  }
}
