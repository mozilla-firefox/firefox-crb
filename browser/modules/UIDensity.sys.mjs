/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

import { AppConstants } from "resource://gre/modules/AppConstants.sys.mjs";
import { XPCOMUtils } from "resource://gre/modules/XPCOMUtils.sys.mjs";

const lazy = XPCOMUtils.declareLazy({
  UIDensityTelemetry: "moz-src:///browser/modules/UIDensityTelemetry.sys.mjs",
  WindowsUIUtils: {
    service: "@mozilla.org/windows-ui-utils;1",
    iid: Ci.nsIWindowsUIUtils,
  },
});

// Updates the UI density (for touch and compact mode) based on the uidensity pref.
export class UIDensity {
  static #instances = new WeakMap();

  /**
   * @param {Window} window
   * @returns {UIDensity} The window's instance.
   */
  static forWindow(window) {
    let instance = UIDensity.#instances.get(window);
    if (!instance) {
      instance = new UIDensity(window);
      UIDensity.#instances.set(window, instance);
    }
    return instance;
  }

  /**
   * @param {Window} window
   */
  static init(window) {
    UIDensity.forWindow(window).init();
  }

  /**
   * @param {Window} window
   */
  static uninit(window) {
    UIDensity.#instances.get(window)?.uninit();
    UIDensity.#instances.delete(window);
  }

  #window;
  #sidebarShownHandler;
  #sidebarStateObserver;
  #appliedMode;

  MODE_NORMAL = 0;
  MODE_COMPACT = 1;
  MODE_TOUCH = 2;
  uiDensityPref = "browser.uidensity";
  autoTouchModePref = "browser.touchmode.auto";
  autoCompactThresholdPref = "browser.compactmode.auto.threshold";
  // Prefs that turn on RFP window-size protections. When any is set the content
  // area must stay a fixed, deterministic size, so auto-compact must bail (see
  // #shouldAutoCompact and bug 2054792).
  rfpWindowSizingPrefs = [
    "privacy.resistFingerprinting",
    "privacy.resistFingerprinting.pbmode",
    "privacy.resistFingerprinting.letterboxing",
  ];
  knownPrefs = new Set([
    "browser.uidensity",
    "browser.touchmode.auto",
    "browser.compactmode.auto.threshold",
    "privacy.resistFingerprinting",
    "privacy.resistFingerprinting.pbmode",
    "privacy.resistFingerprinting.letterboxing",
  ]);

  // Compact-mode tabstrip height in CSS pixels: compact tab min-height
  // (--tab-min-height, 28px) plus tab block margin on each side
  // (--tab-margin-block, 4px). Used as a fixed numerator of the auto-compact
  // ratio so the trigger doesn't flap as compact mode changes the live
  // tabstrip height (see tabs.css).
  AUTO_COMPACT_REFERENCE_TABSTRIP_HEIGHT = 36;

  // Natural (non-compact) collapsed sidebar.revamp launcher width in CSS
  // pixels: icon button width (--button-size-icon, 32px) plus outer inline
  // padding on each side (--space-medium, 12px). Used as the numerator of
  // the auto-compact width ratio so the trigger doesn't flap when compact
  // mode shrinks the launcher (see sidebar-main.css).
  AUTO_COMPACT_REFERENCE_SIDEBAR_LAUNCHER_WIDTH = 56;

  /**
   * @param {Window} window The browser window whose UI density this object
   *   applies.
   */
  constructor(window) {
    this.#window = window;
    XPCOMUtils.defineLazyPreferenceGetter(
      this,
      "novaEnabled",
      "browser.nova.enabled",
      false
    );
  }

  init() {
    this.update();
    lazy.UIDensityTelemetry.init(this.#window);
    Services.obs.addObserver(this, "tablet-mode-change");
    Services.prefs.addObserver(this.uiDensityPref, this);
    Services.prefs.addObserver(this.autoTouchModePref, this);
    Services.prefs.addObserver(this.autoCompactThresholdPref, this);
    for (let pref of this.rfpWindowSizingPrefs) {
      Services.prefs.addObserver(pref, this);
    }
    this.#window.addEventListener("resize", this);

    this.#sidebarShownHandler = () => this.update();
    this.#window.addEventListener("SidebarShown", this.#sidebarShownHandler);

    // Re-evaluate auto-compact when the sidebar.revamp launcher opens,
    // closes, or toggles between collapsed and expanded, since the
    // collapsed launcher width feeds into the auto-compact ratio. Both
    // attributes are set on #sidebar-container (the parent of the
    // <sidebar-main> element) by SidebarState.
    let sidebarContainer =
      this.#window.document.getElementById("sidebar-container");
    if (sidebarContainer) {
      this.#sidebarStateObserver = new this.#window.MutationObserver(() =>
        this.update()
      );
      this.#sidebarStateObserver.observe(sidebarContainer, {
        attributes: true,
        attributeFilter: ["hidden", "sidebar-launcher-expanded"],
      });
    }
  }

  uninit() {
    Services.obs.removeObserver(this, "tablet-mode-change");
    Services.prefs.removeObserver(this.uiDensityPref, this);
    Services.prefs.removeObserver(this.autoTouchModePref, this);
    Services.prefs.removeObserver(this.autoCompactThresholdPref, this);
    for (let pref of this.rfpWindowSizingPrefs) {
      Services.prefs.removeObserver(pref, this);
    }
    this.#window.removeEventListener("resize", this);
    if (this.#sidebarShownHandler) {
      this.#window.removeEventListener(
        "SidebarShown",
        this.#sidebarShownHandler
      );
      this.#sidebarShownHandler = null;
    }
    if (this.#sidebarStateObserver) {
      this.#sidebarStateObserver.disconnect();
      this.#sidebarStateObserver = null;
    }
  }

  handleEvent(event) {
    if (event.type == "resize") {
      // Window size only affects the resolved density through auto-compact,
      // which applies only under nova when the user hasn't explicitly chosen a
      // uidensity value. When it can't apply, a resize can't change the
      // density, so skip update() entirely: this listener runs on every resize
      // event, and doing per-resize work there regressed tresize (bug
      // 2049353).
      if (
        !this.novaEnabled ||
        Services.prefs.prefHasUserValue(this.uiDensityPref)
      ) {
        return;
      }
      this.update();
    }
  }

  observe(aSubject, aTopic, aPrefName) {
    const ok = (() => {
      if (aTopic == "tablet-mode-change") {
        return true;
      }
      if (aTopic == "nsPref:changed" && this.knownPrefs.has(aPrefName)) {
        return true;
      }
      return false;
    })();
    if (!ok) {
      return;
    }

    this.update();
  }

  #shouldAutoCompact() {
    // Auto-compact reclaims some of the space taken by the chrome in small
    // windows. Popups (window.open without toolbar features) hide the tabstrip,
    // so the heuristic is less valuable. And we end up changing density
    // mid-flight as the window gets resized during opening, which throws off
    // the content area sizing, inflating it past the requested dimensions (bug 2050255).
    if (!this.#window.toolbar.visible) {
      return false;
    }
    // RFP window-size protections (letterboxing, and the maxInner* rounding
    // enabled by resistFingerprinting) quantize the content area to a fixed
    // size that must be deterministic regardless of the chrome. Auto-compact
    // reclaims chrome space in response to resizes, which shifts the content
    // area by a few pixels mid-flight and races with those size updates (bug
    // 2054792). Bail so the two don't fight.
    if (
      this.rfpWindowSizingPrefs.some(pref =>
        Services.prefs.getBoolPref(pref, false)
      )
    ) {
      return false;
    }
    const threshold = parseFloat(
      Services.prefs.getCharPref(this.autoCompactThresholdPref, "0.05")
    );
    if (!(threshold > 0)) {
      return false;
    }
    const { width, height } = this._densityReferenceSize();
    if (
      height &&
      this.AUTO_COMPACT_REFERENCE_TABSTRIP_HEIGHT / height > threshold
    ) {
      return true;
    }
    if (
      width &&
      this._isSidebarLauncherCollapsed() &&
      this.AUTO_COMPACT_REFERENCE_SIDEBAR_LAUNCHER_WIDTH / width > threshold
    ) {
      return true;
    }
    return false;
  }

  // This function returns our window size, for the purpose of judging whether we
  // should auto-compact. If we're maximized (as indicated by "sizemode"), we don't
  // trust window.inner{Width,Height} as authoritative, because we might be a
  // newly-spawned window, waiting on the OS to tell us our correct size. Hence: for
  // maximized windows, we use the screen size (if it's larger), since it doesn't
  // change as often and is likely to be close to the maximized window-size.
  _densityReferenceSize() {
    if (
      this.#window.document.documentElement.getAttribute("sizemode") ==
      "maximized"
    ) {
      let { screen, innerWidth, innerHeight } = this.#window;
      return {
        width: Math.max(screen.availWidth, innerWidth),
        height: Math.max(screen.availHeight, innerHeight),
      };
    }
    let { innerWidth, innerHeight } = this.#window;
    return { width: innerWidth, height: innerHeight };
  }

  // Whether the sidebar.revamp launcher is currently visible (sidebar is
  // "open") and only reserves its collapsed width in the layout.
  _isSidebarLauncherCollapsed() {
    if (!Services.prefs.getBoolPref("sidebar.revamp", false)) {
      return false;
    }
    let { SidebarController } = this.#window;
    if (!SidebarController.initialized) {
      return false;
    }
    const state = SidebarController._state;
    if (!state?.launcherVisible) {
      return false;
    }
    // In expand-on-hover mode the expanded launcher is absolutely positioned
    // and floats over the content area (see sidebar.css), so the width it
    // reserves in the layout stays collapsed. Treating the hover expansion as
    // expanded here would flip the density back and forth as the pointer
    // enters and leaves the launcher.
    if (SidebarController.sidebarRevampVisibility === "expand-on-hover") {
      return true;
    }
    return !state.launcherExpanded;
  }

  // Whether the device is currently in a tablet mode that should influence the
  // UI density. Only Windows (Win10 or Win11) exposes such a signal.
  _inTabletMode() {
    if (AppConstants.platform != "win") {
      return false;
    }
    return (
      lazy.WindowsUIUtils.inWin10TabletMode ||
      lazy.WindowsUIUtils.inWin11TabletMode
    );
  }

  getCurrentDensity() {
    // Automatically override the uidensity to touch in tablet mode. This
    // happens when the density is automatic (the nova "Automatic" option, i.e.
    // no explicit uidensity value) regardless of the browser.touchmode.auto
    // pref, or when browser.touchmode.auto is set and the configured density is
    // normal. The pref is the standard density's "use touch spacing for tablet
    // mode" checkbox, so it must not override an explicit compact or touch
    // choice.
    if (this._inTabletMode()) {
      const isAutomatic =
        this.novaEnabled &&
        !Services.prefs.prefHasUserValue(this.uiDensityPref);
      const normalWithAutoTouch =
        Services.prefs.getIntPref(this.uiDensityPref) == this.MODE_NORMAL &&
        Services.prefs.getBoolPref(this.autoTouchModePref);
      if (isAutomatic || normalWithAutoTouch) {
        return { mode: this.MODE_TOUCH, overridden: true };
      }
    }
    // Under nova, auto-compact in small windows, but only when the user
    // hasn't explicitly chosen a uidensity value.
    if (
      this.novaEnabled &&
      !Services.prefs.prefHasUserValue(this.uiDensityPref) &&
      this.#shouldAutoCompact()
    ) {
      return { mode: this.MODE_COMPACT, overridden: true };
    }
    return {
      mode: Services.prefs.getIntPref(this.uiDensityPref),
      overridden: false,
    };
  }

  update(mode) {
    let { SidebarController } = this.#window;
    if (mode == null) {
      mode = this.getCurrentDensity().mode;
    }

    let docs = [this.#window.document.documentElement];
    // The sidebar's content document may have no documentElement yet while it
    // is loading or being swapped, even though SidebarController reports it as
    // open. update() can now run during those transitions (e.g. from the
    // resize listener or sidebar-state observer), so guard against a null root.
    let sidebarContentDoc =
      SidebarController.initialized && SidebarController.isOpen
        ? SidebarController.browser.contentDocument
        : null;
    if (sidebarContentDoc?.documentElement) {
      docs.push(sidebarContentDoc.documentElement);
    }
    for (let doc of docs) {
      switch (mode) {
        case this.MODE_COMPACT:
          doc.setAttribute("uidensity", "compact");
          break;
        case this.MODE_TOUCH:
          doc.setAttribute("uidensity", "touch");
          break;
        default:
          doc.removeAttribute("uidensity");
          break;
      }
    }
    // The attribute-setting above must run on every call: update() also fires
    // when the sidebar opens with a fresh content document that needs the
    // uidensity attribute applied even when the window's resolved mode is
    // unchanged. Only the change-dependent work below is gated on an actual
    // density change. update() now runs on every window resize (and on
    // sidebar-state changes) to evaluate auto-compact; dispatching
    // uidensitychanged on every resize made the urlbar view and tabstrip
    // flicker continuously while resizing the window (bug 2047330).
    if (mode == this.#appliedMode) {
      return;
    }
    // The first call applies the density the window opened with, which isn't
    // a change worth reporting to telemetry.
    let isInitialUpdate = this.#appliedMode === undefined;
    this.#appliedMode = mode;

    if (sidebarContentDoc) {
      let tree = sidebarContentDoc.querySelector(".sidebar-placesTree");
      if (tree) {
        // Tree items don't update their styles without changing some property on the
        // parent tree element, like background-color or border. See bug 1407399.
        tree.style.border = "1px";
        tree.style.border = "";
      }
    }

    this.#window.dispatchEvent(
      new this.#window.CustomEvent("uidensitychanged")
    );

    if (!isInitialUpdate) {
      lazy.UIDensityTelemetry.onDensityChanged(this.#window);
    }
  }
}
