/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this file,
 * You can obtain one at http://mozilla.org/MPL/2.0/. */

/**
 * Handles the indicator that displays the progress of ongoing downloads, which
 * is also used as the anchor for the downloads panel.
 *
 * This module includes the following constructors and global objects:
 *
 * DownloadsButton
 * Main entry point for the downloads indicator.  Depending on how the toolbars
 * have been customized, this object determines if we should show a fully
 * functional indicator, a placeholder used during customization and in the
 * customization palette, or a neutral view as a temporary anchor for the
 * downloads panel.
 *
 * DownloadsIndicatorView
 * Builds and updates the actual downloads status widget, responding to changes
 * in the global status data, or provides a neutral view if the indicator is
 * removed from the toolbars and only used as a temporary anchor.  In addition,
 * handles the user interaction events raised by the widget.
 */

import { XPCOMUtils } from "resource://gre/modules/XPCOMUtils.sys.mjs";

const lazy = XPCOMUtils.declareLazy({
  AppConstants: "resource://gre/modules/AppConstants.sys.mjs",
  CustomizableUI:
    "moz-src:///browser/components/customizableui/CustomizableUI.sys.mjs",
  DownloadsCommon:
    "moz-src:///browser/components/downloads/DownloadsCommon.sys.mjs",
});

// DownloadsButton

/**
 * Main entry point for the downloads indicator.  Depending on how the toolbars
 * have been customized, this object determines if we should show a fully
 * functional indicator, a placeholder used during customization and in the
 * customization palette, or a neutral view as a temporary anchor for the
 * downloads panel.
 */
export class DownloadsButton {
  static #instances = new WeakMap();

  /**
   * @param {Window} window
   * @returns {DownloadsButton} The window's instance.
   */
  static forWindow(window) {
    let instance = DownloadsButton.#instances.get(window);
    if (!instance) {
      instance = new DownloadsButton(window);
      DownloadsButton.#instances.set(window, instance);
    }
    return instance;
  }

  /**
   * @param {Window} window
   */
  static init(window) {
    DownloadsButton.forWindow(window).init();
  }

  /**
   * @param {Window} window
   */
  static initializeIndicator(window) {
    DownloadsButton.forWindow(window).initializeIndicator();
  }

  /**
   * @param {Window} window
   */
  static uninit(window) {
    let instance = DownloadsButton.#instances.get(window);
    if (instance) {
      instance.uninit();
      DownloadsButton.#instances.delete(window);
    }
  }

  #window;

  /**
   * Indicates whether toolbar customization is in progress.
   */
  #customizing = false;

  /**
   * Indicates whether we should try and show the indicator temporarily as an
   * anchor for the panel, even if the indicator would be hidden by default.
   */
  #anchorRequested = false;

  #navBarElement = null;

  /**
   * @param {Window} window The browser window whose downloads button this
   *   manages.
   */
  constructor(window) {
    this.#window = window;
  }

  /**
   * Returns a reference to the downloads button position placeholder, or null
   * if not available because it has been removed from the toolbars.
   */
  get _placeholder() {
    return this.#window.document.getElementById("downloads-button");
  }

  /**
   * This function is called asynchronously just after window initialization.
   *
   * NOTE: This function should limit the input/output it performs to improve
   *       startup time.
   */
  initializeIndicator() {
    DownloadsIndicatorView.forWindow(this.#window).ensureInitialized();
  }

  /**
   * Determines the position where the indicator should appear, and moves its
   * associated element to the new position.
   *
   * @return Anchor element, or null if the indicator is not visible.
   */
  #getAnchorInternal() {
    let { isElementVisible } = this.#window;
    let view = DownloadsIndicatorView.forWindow(this.#window);
    let indicator = view.indicator;
    if (!indicator) {
      // Exit now if the button is not in the document.
      return null;
    }

    indicator.open = this.#anchorRequested;

    let widget = lazy.CustomizableUI.getWidget("downloads-button");
    // Determine if the indicator is located on an invisible toolbar.
    if (
      !isElementVisible(indicator.parentNode) &&
      widget.areaType == lazy.CustomizableUI.TYPE_TOOLBAR
    ) {
      return null;
    }

    return view.indicatorAnchor;
  }

  /**
   * Ensures that there is an anchor available for the panel.
   *
   * @return Anchor element where the panel should be anchored, or null if an
   *         anchor is not available (for example because both the tab bar and
   *         the navigation bar are hidden).
   */
  getAnchor() {
    // Do not allow anchoring the panel to the element while customizing.
    if (this.#customizing) {
      return null;
    }

    this.#anchorRequested = true;
    return this.#getAnchorInternal();
  }

  /**
   * Allows the temporary anchor to be hidden.
   */
  releaseAnchor() {
    this.#anchorRequested = false;
    this.#getAnchorInternal();
  }

  /**
   * Unhide the button. Generally, this only needs to use the placeholder.
   * However, when starting customize mode, if the button is in the palette,
   * we need to unhide it before customize mode is entered, otherwise it
   * gets ignored by customize mode. To do this, we pass true for
   * `includePalette`. We don't always look in the palette because it's
   * inefficient (compared to getElementById), shouldn't be necessary, and
   * if _placeholder returned the node even if in the palette, other checks
   * would break.
   *
   * @param includePalette  whether to search the palette, too. Defaults to false.
   */
  unhide(includePalette = false) {
    let button = this._placeholder;
    let wasHidden = false;
    if (!button && includePalette) {
      button =
        this.#window.gNavToolbox.palette.querySelector("#downloads-button");
    }
    if (button && button.hasAttribute("hidden")) {
      button.removeAttribute("hidden");
      if (this.#navBar.contains(button)) {
        this.#navBar.setAttribute("downloadsbuttonshown", "true");
      }
      wasHidden = true;
    }
    return wasHidden;
  }

  hide() {
    let button = this._placeholder;
    if (this.autoHideDownloadsButton && button && button.closest("toolbar")) {
      this.#window.DownloadsPanel.hidePanel();
      button.hidden = true;
      this.#navBar.removeAttribute("downloadsbuttonshown");
    }
  }

  startAutoHide() {
    if (DownloadsIndicatorView.forWindow(this.#window).hasDownloads) {
      this.unhide();
    } else {
      this.hide();
    }
  }

  checkForAutoHide() {
    let button = this._placeholder;
    if (
      !this.#customizing &&
      this.autoHideDownloadsButton &&
      button &&
      button.closest("toolbar")
    ) {
      this.startAutoHide();
    } else {
      this.unhide();
    }
  }

  // Callback from CustomizableUI when nodes get moved around.
  // We use this to track whether our node has moved somewhere
  // where we should (not) autohide it.
  onWidgetAfterDOMChange(node) {
    if (node == this._placeholder) {
      this.checkForAutoHide();
    }
  }

  /**
   * This function is called when toolbar customization starts.
   *
   * During customization, we never show the actual download progress indication
   * or the event notifications, but we show a neutral placeholder.  The neutral
   * placeholder is an ordinary button defined in the browser window that can be
   * moved freely between the toolbars and the customization palette.
   */
  onCustomizeStart(win) {
    if (win == this.#window) {
      // Prevent the indicator from being displayed as a temporary anchor
      // during customization, even if requested using the getAnchor method.
      this.#customizing = true;
      this.#anchorRequested = false;
      this.unhide(true);
    }
  }

  onCustomizeEnd(win) {
    if (win == this.#window) {
      this.#customizing = false;
      this.checkForAutoHide();
      DownloadsIndicatorView.forWindow(this.#window).afterCustomize();
    }
  }

  init() {
    XPCOMUtils.defineLazyPreferenceGetter(
      this,
      "autoHideDownloadsButton",
      "browser.download.autohideButton",
      true,
      this.checkForAutoHide.bind(this)
    );

    lazy.CustomizableUI.addListener(this);
    this.checkForAutoHide();
  }

  uninit() {
    lazy.CustomizableUI.removeListener(this);
  }

  get #navBar() {
    if (!this.#navBarElement) {
      this.#navBarElement = this.#window.document.getElementById("nav-bar");
    }
    return this.#navBarElement;
  }
}

// DownloadsIndicatorView

/**
 * Builds and updates the actual downloads status widget, responding to changes
 * in the global status data, or provides a neutral view if the indicator is
 * removed from the toolbars and only used as a temporary anchor.  In addition,
 * handles the user interaction events raised by the widget.
 */
export class DownloadsIndicatorView {
  static #instances = new WeakMap();

  /**
   * @param {Window} window
   * @returns {DownloadsIndicatorView} The window's instance.
   */
  static forWindow(window) {
    let instance = DownloadsIndicatorView.#instances.get(window);
    if (!instance) {
      instance = new DownloadsIndicatorView(window);
      DownloadsIndicatorView.#instances.set(window, instance);
    }
    return instance;
  }

  #window;

  /**
   * True when the view is connected with the underlying downloads data.
   */
  #initialized = false;

  /**
   * True when the user interface elements required to display the indicator
   * have finished loading in the browser window, and can be referenced.
   */
  #operational = false;

  /**
   * Set to the type ("start" or "finish") when display of a notification is in-progress
   */
  #currentNotificationType = null;

  /**
   * Set to the type ("start" or "finish") when a notification arrives while we
   * are waiting for the timeout of the previous notification
   */
  #nextNotificationType = null;

  #wasHidden = false;

  #hasDownloads = false;

  #percentComplete = -1;

  #progressRaf = null;

  #attention = lazy.DownloadsCommon.ATTENTION_NONE;

  #indicator = null;

  #progressIconElement = null;

  /**
   * @param {Window} window The browser window whose downloads indicator this
   *   updates.
   */
  constructor(window) {
    this.#window = window;
  }

  /**
   * Prepares the downloads indicator to be displayed.
   */
  ensureInitialized() {
    if (this.#initialized) {
      return;
    }
    this.#initialized = true;

    this.#window.addEventListener("unload", this);
    this.#window.addEventListener("visibilitychange", this);
    lazy.DownloadsCommon.getIndicatorData(this.#window).addView(this);
  }

  /**
   * Frees the internal resources related to the indicator.
   */
  ensureTerminated() {
    if (!this.#initialized) {
      return;
    }
    this.#initialized = false;

    this.#window.removeEventListener("unload", this);
    this.#window.removeEventListener("visibilitychange", this);
    lazy.DownloadsCommon.getIndicatorData(this.#window).removeView(this);

    // Reset the view properties, so that a neutral indicator is displayed if we
    // are visible only temporarily as an anchor.
    this.percentComplete = 0;
    this.attention = lazy.DownloadsCommon.ATTENTION_NONE;
  }

  /**
   * Ensures that the user interface elements required to display the indicator
   * are loaded.
   */
  #ensureOperational() {
    if (this.#operational) {
      return;
    }

    // If we don't have a _placeholder, there's no chance that everything
    // will load correctly: bail (and don't set #operational to true!)
    if (!DownloadsButton.forWindow(this.#window)._placeholder) {
      return;
    }

    this.#operational = true;

    // If the view is initialized, we need to update the elements now that
    // they are finally available in the document.
    if (this.#initialized) {
      lazy.DownloadsCommon.getIndicatorData(this.#window).refreshView(this);
    }
  }

  // Direct control functions

  /**
   * Display or enqueue a visual notification of a relevant event, like a new download.
   *
   * @param aType
   *        Set to "start" for new downloads, "finish" for completed downloads.
   */
  showEventNotification(aType) {
    if (!this.#initialized) {
      return;
    }

    // enqueue this notification while the current one is being displayed
    if (this.#currentNotificationType) {
      // only queue up the notification if it is different to the current one
      if (this.#currentNotificationType != aType) {
        this.#nextNotificationType = aType;
      }
    } else {
      this.#showNotification(aType);
    }
  }

  /**
   * If the status indicator is visible in its assigned position, shows for a
   * brief time a visual notification of a relevant event, like a new download.
   *
   * @param aType
   *        Set to "start" for new downloads, "finish" for completed downloads.
   */
  #showNotification(aType) {
    let { isElementVisible, requestAnimationFrame } = this.#window;
    let anchor = DownloadsButton.forWindow(this.#window)._placeholder;
    if (!anchor || !isElementVisible(anchor.parentNode)) {
      // Our container isn't visible, so can't show the animation:
      return;
    }

    if (anchor.documentGlobal.matchMedia("(prefers-reduced-motion)").matches) {
      // User has prefers-reduced-motion enabled, so we shouldn't show the animation.
      return;
    }

    anchor.setAttribute("notification", aType);
    anchor.setAttribute("animate", "");

    // are we animating from an initially-hidden state?
    anchor.toggleAttribute("washidden", !!this.#wasHidden);
    this.#wasHidden = false;

    this.#currentNotificationType = aType;

    let finalized = false;
    let fallbackTimer = 0;

    const finalize = () => {
      if (finalized) {
        return;
      }
      finalized = true;
      anchor.removeEventListener("animationend", onNotificationAnimEnd);
      anchor.documentGlobal.clearTimeout(fallbackTimer);

      requestAnimationFrame(() => {
        anchor.removeAttribute("notification");
        anchor.removeAttribute("animate");

        requestAnimationFrame(() => {
          let nextType = this.#nextNotificationType;
          this.#currentNotificationType = null;
          this.#nextNotificationType = null;
          if (nextType && isElementVisible(anchor.parentNode)) {
            this.#showNotification(nextType);
          }
        });
      });
    };

    const onNotificationAnimEnd = event => {
      if (
        event.animationName !== "downloadsButtonNotification" &&
        event.animationName !== "downloadsButtonFinishedNotification"
      ) {
        return;
      }
      finalize();
    };
    anchor.addEventListener("animationend", onNotificationAnimEnd);

    // Fallback in case "animationend" never fires and leaves the button stuck.
    // When changed, also update the animation duration in indicator.css.
    let durationMs = aType == "finish" ? 2150 : 700;
    fallbackTimer = anchor.documentGlobal.setTimeout(
      finalize,
      durationMs + 250
    );
  }

  // Callback functions from DownloadsIndicatorData

  /**
   * Indicates whether the indicator should be shown because there are some
   * downloads to be displayed.
   */
  set hasDownloads(aValue) {
    let button = DownloadsButton.forWindow(this.#window);
    if (this.#hasDownloads != aValue || (!this.#operational && aValue)) {
      this.#hasDownloads = aValue;

      // If there is at least one download, ensure that the view elements are
      // operational
      if (aValue) {
        this.#wasHidden = button.unhide();
        this.#ensureOperational();
      } else {
        button.checkForAutoHide();
      }
    }
  }
  get hasDownloads() {
    return this.#hasDownloads;
  }

  /**
   * Progress indication to display, from 0 to 100, or -1 if unknown.
   * Progress is not visible if the current progress is unknown.
   */
  set percentComplete(aValue) {
    if (!this.#operational) {
      return;
    }
    aValue = Math.min(100, aValue);
    if (this.#percentComplete !== aValue) {
      // Initial progress may fire before the start event gets to us.
      // To avoid flashing, trip the start event first.
      if (this.#percentComplete < 0 && aValue >= 0) {
        this.showEventNotification("start");
      }
      this.#percentComplete = aValue;
      this.#refreshAttention();
      this.#maybeScheduleProgressUpdate();
    }
  }

  #maybeScheduleProgressUpdate() {
    if (
      this.indicator &&
      !this.#progressRaf &&
      this.#window.document.visibilityState == "visible"
    ) {
      this.#progressRaf = this.#window.requestAnimationFrame(() => {
        // indeterminate downloads (unknown content-length) will show up as aValue = 0
        if (this.#percentComplete >= 0) {
          if (!this.indicator.hasAttribute("progress")) {
            this.indicator.setAttribute("progress", "true");
          }
          // For arrow type only: Set the % complete on the pie-chart.
          // We use a minimum of 10% to ensure something is always visible
          this.#progressIcon.style.setProperty(
            "--download-progress-pcent",
            `${Math.max(10, this.#percentComplete)}%`
          );
        } else {
          this.indicator.removeAttribute("progress");
          this.#progressIcon.style.setProperty(
            "--download-progress-pcent",
            "0%"
          );
        }
        this.#progressRaf = null;
      });
    }
  }

  /**
   * Set when the indicator should draw user attention to itself.
   */
  set attention(aValue) {
    if (!this.#operational) {
      return;
    }
    if (this.#attention != aValue) {
      this.#attention = aValue;
      this.#refreshAttention();
    }
  }

  #refreshAttention() {
    // Check if the downloads button is in the menu panel, to determine which
    // button needs to get a badge.
    let widgetGroup = lazy.CustomizableUI.getWidget("downloads-button");
    let inMenu = widgetGroup.areaType == lazy.CustomizableUI.TYPE_PANEL;

    // For arrow-Styled indicator, suppress success attention if we have
    // progress in toolbar
    let suppressAttention =
      !inMenu &&
      this.#attention == lazy.DownloadsCommon.ATTENTION_SUCCESS &&
      this.#percentComplete >= 0;

    if (
      suppressAttention ||
      this.#attention == lazy.DownloadsCommon.ATTENTION_NONE
    ) {
      this.indicator.removeAttribute("attention");
    } else {
      this.indicator.setAttribute("attention", this.#attention);
    }
  }

  // User interface event functions
  handleEvent(aEvent) {
    switch (aEvent.type) {
      case "unload":
        this.ensureTerminated();
        break;

      case "visibilitychange":
        this.#maybeScheduleProgressUpdate();
        break;
    }
  }

  onCommand(aEvent) {
    if (
      // On Mac, ctrl-click will send a context menu event from the widget, so
      // we don't want to bring up the panel when ctrl key is pressed.
      (aEvent.type == "mousedown" &&
        (aEvent.button != 0 ||
          (lazy.AppConstants.platform == "macosx" && aEvent.ctrlKey))) ||
      (aEvent.type == "keypress" && aEvent.key != " " && aEvent.key != "Enter")
    ) {
      return;
    }

    this.#window.DownloadsPanel.showPanel(
      /* openedManually */ true,
      aEvent.type.startsWith("key")
    );
    aEvent.stopPropagation();
  }

  onDragOver(aEvent) {
    this.#window.ToolbarDropHandler.onDragOver(aEvent);
  }

  onDrop(aEvent) {
    let dt = aEvent.dataTransfer;
    // If dragged item is from our source, do not try to
    // redownload already downloaded file.
    if (dt.mozGetDataAt("application/x-moz-file", 0)) {
      return;
    }

    let { document, saveURL } = this.#window;
    let links = Services.droppedLinkHandler.dropLinks(aEvent);
    if (!links.length) {
      return;
    }
    let sourceDoc = dt.mozSourceNode
      ? dt.mozSourceNode.ownerDocument
      : document;
    let handled = false;
    for (let link of links) {
      if (link.url.startsWith("about:")) {
        continue;
      }
      saveURL(
        link.url,
        null,
        link.name,
        null,
        true,
        true,
        null,
        null,
        sourceDoc
      );
      handled = true;
    }
    if (handled) {
      aEvent.preventDefault();
    }
  }

  /**
   * Returns a reference to the main indicator element, or null if the element
   * is not present in the browser window yet.
   */
  get indicator() {
    if (!this.#indicator) {
      this.#indicator =
        this.#window.document.getElementById("downloads-button");
    }

    return this.#indicator;
  }

  get indicatorAnchor() {
    let widgetGroup = lazy.CustomizableUI.getWidget("downloads-button");
    if (widgetGroup.areaType == lazy.CustomizableUI.TYPE_PANEL) {
      let overflowIcon = widgetGroup.forWindow(this.#window).anchor;
      return overflowIcon.icon;
    }

    return this.indicator.badgeStack;
  }

  get #progressIcon() {
    if (!this.#progressIconElement) {
      this.#progressIconElement = this.#window.document.getElementById(
        "downloads-indicator-progress-inner"
      );
    }
    return this.#progressIconElement;
  }

  #onCustomizedAway() {
    this.#indicator = null;
    this.#progressIconElement = null;
  }

  afterCustomize() {
    // If the cached indicator is not the one currently in the document,
    // invalidate our references
    if (
      this.#indicator !=
      this.#window.document.getElementById("downloads-button")
    ) {
      this.#onCustomizedAway();
      this.#operational = false;
      this.ensureTerminated();
      this.ensureInitialized();
    }
  }
}
