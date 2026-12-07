/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

import { AppConstants } from "resource://gre/modules/AppConstants.sys.mjs";
import { XPCOMUtils } from "resource://gre/modules/XPCOMUtils.sys.mjs";

const lazy = XPCOMUtils.declareLazy({
  BrowserUtils: "resource://gre/modules/BrowserUtils.sys.mjs",
  ToolbarIconColor: "moz-src:///browser/themes/ToolbarIconColor.sys.mjs",
  BrowserHandler: {
    service: "@mozilla.org/browser/clh;1",
    iid: Ci.nsIBrowserHandler,
  },
});

/**
 * Timeout object for managing timeout request. If it is started when
 * the previous call hasn't finished, it would automatically cancelled
 * the previous one.
 */
class PointerlockFsWarningTimeout {
  #window;
  #id = 0;
  #func;
  #delay;

  /**
   * @param {Window} window The window whose timers this uses.
   * @param {Function} func
   * @param {number} delay
   */
  constructor(window, func, delay) {
    this.#window = window;
    this.#func = func;
    this.#delay = delay;
  }
  start() {
    this.cancel();
    this.#id = this.#window.setTimeout(() => this.#handle(), this.#delay);
  }
  cancel() {
    if (this.#id) {
      this.#window.clearTimeout(this.#id);
      this.#id = 0;
    }
  }
  #handle() {
    this.#id = 0;
    this.#func();
  }
  get delay() {
    return this.#delay;
  }
}

export class PointerlockFsWarning {
  static #instances = new WeakMap();

  /**
   * @param {Window} window
   * @returns {PointerlockFsWarning} The window's instance.
   */
  static forWindow(window) {
    let instance = PointerlockFsWarning.#instances.get(window);
    if (!instance) {
      instance = new PointerlockFsWarning(window);
      PointerlockFsWarning.#instances.set(window, instance);
    }
    return instance;
  }

  #window;
  #element = null;
  #origin = null;
  #timeoutHide;
  #timeoutShow;

  /**
   * @param {Window} window The browser window whose warning this shows.
   */
  constructor(window) {
    this.#window = window;
  }

  showPointerLock(aOrigin) {
    if (!this.#window.document.fullscreenElement) {
      let timeout = Services.prefs.getIntPref(
        "pointer-lock-api.warning.timeout"
      );
      this.show(aOrigin, "pointerlock-warning", timeout, 0, false);
    }
  }

  #getTimeout(keyboardLockEnabled) {
    if (keyboardLockEnabled) {
      return Services.prefs.getIntPref(
        "full-screen-api.keyboardlock-warning.timeout"
      );
    }
    return Services.prefs.getIntPref("full-screen-api.warning.timeout");
  }

  // Show info that top level has entered fullscreen. Ultimately, it is always
  // ancestors who are in control of what is displayed on screen.
  // By always displaying the top level, we try to make that clear to the user.
  showFullScreen(browsingContext, keyboardLockEnabled) {
    const origin =
      browsingContext.top.currentWindowGlobal.documentPrincipal.originNoSuffix;
    const timeout = this.#getTimeout(keyboardLockEnabled);
    let delay = Services.prefs.getIntPref("full-screen-api.warning.delay");
    this.show(
      origin,
      "fullscreen-warning",
      timeout,
      delay,
      keyboardLockEnabled
    );
  }

  // Shows a warning that the site has entered fullscreen or
  // pointer lock for a short duration.
  show(aOrigin, elementId, timeout, delay, keyboardLockEnabled) {
    let { document } = this.#window;
    if (!this.#element) {
      this.#element = document.getElementById(elementId);
      // Setup event listeners
      this.#element.addEventListener("transitionend", this);
      this.#element.addEventListener("transitioncancel", this);
      this.#window.addEventListener("mousemove", this, true);
      // If the user explicitly disables the prompt, there's no need to detect
      // activation.
      if (timeout > 0) {
        this.#window.addEventListener("activate", this);
        this.#window.addEventListener("deactivate", this);
      }
      // The timeout to hide the warning box after a while.
      this.#timeoutHide = new PointerlockFsWarningTimeout(
        this.#window,
        () => {
          this.#window.removeEventListener("activate", this);
          this.#window.removeEventListener("deactivate", this);
          this.#state = "hidden";
        },
        timeout
      );
      // The timeout to show the warning box when the pointer is at the top
      this.#timeoutShow = new PointerlockFsWarningTimeout(
        this.#window,
        () => {
          this.#state = "ontop";
          this.#timeoutHide.start();
        },
        delay
      );
    }

    // Set the strings on the warning UI.
    if (aOrigin) {
      this.#origin = aOrigin;
    }
    let uri = Services.io.newURI(this.#origin);
    let host = null;
    // Make an exception for PDF.js - we'll show "This document" instead.
    if (this.#origin != "resource://pdf.js") {
      try {
        host = uri.host;
      } catch (e) {}
    }
    let textElem = this.#element.querySelector(
      ".pointerlockfswarning-domain-text"
    );
    if (!host) {
      textElem.hidden = true;
    } else {
      textElem.removeAttribute("hidden");
      // Document's principal's URI has a host. Display a warning including it.
      let displayHost = lazy.BrowserUtils.formatURIForDisplay(uri, {
        onlyBaseDomain: true,
      });
      let l10nString = {
        "fullscreen-warning": "fullscreen-warning-domain",
        "pointerlock-warning": "pointerlock-warning-domain",
      }[elementId];
      document.l10n.setAttributes(textElem, l10nString, {
        domain: displayHost,
      });
    }

    let buttonElement = this.#element.querySelector("#fullscreen-exit-button");
    if (buttonElement) {
      if (AppConstants.platform == "macosx") {
        document.l10n.setAttributes(
          buttonElement,
          keyboardLockEnabled
            ? "fullscreen-keyboardlock-exit-mac-button"
            : "fullscreen-exit-mac-button"
        );
      } else {
        document.l10n.setAttributes(
          buttonElement,
          keyboardLockEnabled
            ? "fullscreen-keyboardlock-exit-button"
            : "fullscreen-exit-button"
        );
      }
    }

    this.#element.dataset.identity =
      this.#window.gIdentityHandler.pointerlockFsWarningClassName;

    // User should be allowed to explicitly disable
    // the prompt if they really want.
    if (this.#timeoutHide.delay <= 0) {
      return;
    }

    if (Services.focus.activeWindow == this.#window) {
      this.#state = "onscreen";
      this.#timeoutHide.start();
    }
  }

  /**
   * Close the full screen or pointerlock warning.
   *
   * @param {('fullscreen-warning'|'pointerlock-warning')} elementId - Id of the
   * warning element to close. If the id does not match the currently shown
   * warning this is a no-op.
   */
  close(elementId) {
    if (!elementId) {
      throw new Error("Must pass id of warning element to close");
    }
    if (!this.#element || this.#element.id != elementId) {
      return;
    }
    // Cancel any pending timeout
    this.#timeoutHide.cancel();
    this.#timeoutShow.cancel();
    // Reset state of the warning box
    this.#state = "hidden";
    this.#doHide();
    // Reset state of the text so we don't persist or retranslate it.
    this.#element
      .querySelector(".pointerlockfswarning-domain-text")
      .removeAttribute("data-l10n-id");
    let buttonElement = this.#element.querySelector("#fullscreen-exit-button");
    if (buttonElement) {
      buttonElement.removeAttribute("data-l10n-id");
    }
    // Remove all event listeners
    this.#element.removeEventListener("transitionend", this);
    this.#element.removeEventListener("transitioncancel", this);
    this.#window.removeEventListener("mousemove", this, true);
    this.#window.removeEventListener("activate", this);
    this.#window.removeEventListener("deactivate", this);
    // Clear fields
    this.#element = null;
    this.#timeoutHide = null;
    this.#timeoutShow = null;

    // Ensure focus switches away from the (now hidden) warning box.
    // If the user clicked buttons in the warning box, it would have
    // been focused, and any key events would be directed at the (now
    // hidden) chrome document instead of the target document.
    this.#window.gBrowser.selectedBrowser.focus();
  }

  // State could be one of "onscreen", "ontop", "hiding", and
  // "hidden". Setting the state to "onscreen" and "ontop" takes
  // effect immediately, while setting it to "hidden" actually
  // turns the state to "hiding" before the transition finishes.
  #lastState = null;
  static #STATES = ["hidden", "ontop", "onscreen"];
  get #state() {
    for (let state of PointerlockFsWarning.#STATES) {
      if (this.#element.hasAttribute(state)) {
        return state;
      }
    }
    return "hiding";
  }

  #doHide() {
    try {
      this.#element.hidePopover();
    } catch (e) {}
    this.#element.hidden = true;
  }

  set #state(newState) {
    let currentState = this.#state;
    if (currentState == newState) {
      return;
    }
    if (currentState != "hiding") {
      this.#lastState = currentState;
      this.#element.removeAttribute(currentState);
    }
    if (currentState == "hidden") {
      this.#element.showPopover();
    }
    // hidden is dealt with on transitionend or close(), see #doHide().
    if (newState != "hidden") {
      this.#element.setAttribute(newState, "");
    }
  }

  handleEvent(event) {
    switch (event.type) {
      case "mousemove": {
        let state = this.#state;
        if (state == "hidden") {
          // If the warning box is currently hidden, show it after
          // a short delay if the pointer is at the top.
          if (event.clientY != 0) {
            this.#timeoutShow.cancel();
          } else if (this.#timeoutShow.delay >= 0) {
            this.#timeoutShow.start();
          }
        } else if (state != "onscreen") {
          let elemRect = this.#element.getBoundingClientRect();
          if (state == "hiding" && this.#lastState != "hidden") {
            // If we are on the hiding transition, and the pointer
            // moved near the box, restore to the previous state.
            if (event.clientY <= elemRect.bottom + 50) {
              this.#state = this.#lastState;
              this.#timeoutHide.start();
            }
          } else if (state == "ontop" || this.#lastState != "hidden") {
            // State being "ontop" or the previous state not being
            // "hidden" indicates this current warning box is shown
            // in response to user's action. Hide it immediately when
            // the pointer leaves that area.
            if (event.clientY > elemRect.bottom + 50) {
              this.#state = "hidden";
              this.#timeoutHide.cancel();
            }
          }
        }
        break;
      }
      case "transitionend":
      case "transitioncancel": {
        if (this.#state == "hiding") {
          this.#doHide();
        }
        if (this.#state == "onscreen") {
          this.#window.dispatchEvent(
            new this.#window.CustomEvent("FullscreenWarningOnScreen")
          );
        }
        break;
      }
      case "activate": {
        this.#state = "onscreen";
        this.#timeoutHide.start();
        break;
      }
      case "deactivate": {
        this.#state = "hidden";
        this.#timeoutHide.cancel();
        break;
      }
    }
  }
}

export class PointerLock {
  static #instances = new WeakMap();

  /**
   * @param {Window} window
   * @returns {PointerLock} The window's instance.
   */
  static forWindow(window) {
    let instance = PointerLock.#instances.get(window);
    if (!instance) {
      instance = new PointerLock(window);
      PointerLock.#instances.set(window, instance);
    }
    return instance;
  }

  #window;
  #isActive = false;

  /**
   * @param {Window} window The browser window whose pointer lock state this
   *   tracks.
   */
  constructor(window) {
    this.#window = window;
  }

  /**
   * @returns {boolean} - true if pointer lock is currently active for the
   * associated window.
   */
  get isActive() {
    return this.#isActive;
  }

  entered(originNoSuffix) {
    this.#isActive = true;
    Services.obs.notifyObservers(null, "pointer-lock-entered");
    PointerlockFsWarning.forWindow(this.#window).showPointerLock(
      originNoSuffix
    );
  }

  exited() {
    this.#isActive = false;
    PointerlockFsWarning.forWindow(this.#window).close("pointerlock-warning");
  }
}

/*
 * So that the PiP doesn't interfere with the fullscreen notification,
 * move and resize it to a safe place.
 */
function moveDocumentPiPForFullscreen(win) {
  const { availLeft, availTop, availHeight, availWidth } = win.screen;

  // This is less than the limit for documentPictureInPicture.requestWindow(),
  // but let's limit extent to 50% screen size when in fullscreen.
  const maxWidth = availWidth * 0.5;
  const maxHeight = availHeight * 0.5;

  const newWidth = Math.min(win.outerWidth, maxWidth);
  const newHeight = Math.min(win.outerHeight, maxHeight);

  win.resizeTo(newWidth, newHeight);

  // Move to lower right, see DocumentPictureInPicture::CalcInitialPos
  // With the difference, that we use the outer size here.
  const xMost = availLeft + availWidth;
  const yMost = availTop + availHeight;

  const offset = 100;
  const newX = Math.max(availLeft, xMost - newWidth - offset);
  const newY = Math.max(availTop, yMost - newHeight - offset);

  win.moveTo(newX, newY);
}

function moveAllDocumentPiPForFullscreen() {
  const windowList = Services.wm.getEnumerator("navigator:browser");
  for (const win of windowList) {
    if (win.browsingContext?.isDocumentPiP) {
      moveDocumentPiPForFullscreen(win);
    }
  }
}

export class FullScreen {
  static #instances = new WeakMap();

  /**
   * @param {Window} window
   * @returns {FullScreen} The window's instance.
   */
  static forWindow(window) {
    let instance = FullScreen.#instances.get(window);
    if (!instance) {
      instance = new FullScreen(window);
      FullScreen.#instances.set(window, instance);
    }
    return instance;
  }

  /**
   * @param {Window} window
   */
  static init(window) {
    FullScreen.forWindow(window).init();
  }

  /**
   * @param {Window} window
   */
  static uninit(window) {
    FullScreen.#instances.get(window)?.uninit();
    FullScreen.#instances.delete(window);
  }

  #window;
  #cachedFullScreenToggler;
  #cachedPermissionNotificationIDs;

  /**
   * @param {Window} window The browser window whose fullscreen mode this
   *   manages.
   */
  constructor(window) {
    this.#window = window;
  }

  init() {
    let { document } = this.#window;
    XPCOMUtils.defineLazyPreferenceGetter(
      this,
      "permissionsFullScreenAllowed",
      "permissions.fullscreen.allowed"
    );

    let notificationExitButton = document.getElementById(
      "fullscreen-exit-button"
    );
    notificationExitButton.addEventListener("click", this.exitDomFullScreen);

    // Called when the Firefox window go into fullscreen.
    this.#window.addEventListener("fullscreen", this, true);

    // Called only when fullscreen is requested
    // by the parent (eg: via the browser-menu).
    // Should not be called when the request comes from
    // the content.
    this.#window.addEventListener("willenterfullscreen", this, true);
    this.#window.addEventListener("willexitfullscreen", this, true);
    this.#window.addEventListener(
      "MacFullscreenMenubarRevealUpdate",
      this,
      true
    );

    if (this.#window.fullScreen) {
      this.toggle();
    }
  }

  uninit() {
    this.cleanup();
  }

  willToggle(aWillEnterFullscreen) {
    let { document } = this.#window;
    if (aWillEnterFullscreen) {
      document.documentElement.setAttribute("inFullscreen", true);
    } else {
      document.documentElement.removeAttribute("inFullscreen");
    }
  }

  get fullScreenToggler() {
    if (this.#cachedFullScreenToggler === undefined) {
      this.#cachedFullScreenToggler =
        this.#window.document.getElementById("fullscr-toggler");
    }
    return this.#cachedFullScreenToggler;
  }

  toggle() {
    let { document } = this.#window;
    var enterFS = this.#window.fullScreen;

    // Toggle the View:FullScreen command, which controls elements like the
    // fullscreen menuitem, and menubars.
    let fullscreenCommand = document.getElementById("View:FullScreen");
    fullscreenCommand.toggleAttribute("checked", enterFS);

    if (AppConstants.platform == "macosx") {
      // Make sure the menu items are adjusted.
      document.getElementById("enterFullScreenItem").hidden = enterFS;
      document.getElementById("exitFullScreenItem").hidden = !enterFS;
      this.shiftMacToolbarDown(0);
    }

    let fstoggler = this.fullScreenToggler;
    fstoggler.addEventListener("mouseover", this.#expandCallback);
    fstoggler.addEventListener("dragenter", this.#expandCallback);
    fstoggler.addEventListener("touchmove", this.#expandCallback, {
      passive: true,
    });

    document.documentElement.toggleAttribute("inFullscreen", enterFS);
    document.documentElement.toggleAttribute(
      "macOSNativeFullscreen",
      enterFS &&
        AppConstants.platform == "macosx" &&
        // A locked down kiosk window opts out of native fullscreen, see
        // gBrowserInit.onBeforeInitialXULLayout().
        document.documentElement.getAttribute("macnativefullscreen") !=
          "false" &&
        (Services.prefs.getBoolPref(
          "full-screen-api.macos-native-full-screen"
        ) ||
          !document.fullscreenElement)
    );

    if (!document.fullscreenElement) {
      lazy.ToolbarIconColor.inferFromText("fullscreen", enterFS);
    }

    if (enterFS) {
      document.addEventListener("keypress", this.#keyToggleCallback);
      document.addEventListener("popupshown", this.#setPopupOpen);
      document.addEventListener("popuphidden", this.#setPopupOpen);
      this.#window.gURLBar.controller.addListener(this);

      // In DOM fullscreen mode, we hide toolbars with CSS
      if (!document.fullscreenElement) {
        this.hideNavToolbox(true);
      }

      moveAllDocumentPiPForFullscreen();
    } else {
      this.showNavToolbox(false);
      // This is needed if they use the context menu to quit fullscreen
      this.#isPopupOpen = false;
      this.cleanup();
    }
    this.#toggleShortcutKeys();
  }

  exitDomFullScreen = () => {
    let { document } = this.#window;
    if (document.fullscreenElement) {
      document.exitFullscreen();
    }
  };

  #menubarShift = 0;

  /**
   * Shifts the browser toolbar down when it is moused over on macOS in
   * fullscreen.
   *
   * @param {number} shiftSize
   *   A distance, in pixels, by which to shift the browser toolbar down.
   */
  shiftMacToolbarDown(shiftSize) {
    if (typeof shiftSize !== "number") {
      console.error("Tried to shift the toolbar by a non-numeric distance.");
      return;
    }

    let wasRevealed = this.#menubarShift > 0;
    this.#menubarShift = shiftSize;

    // Only the frame that starts the slide reveals the toolbox, in case the
    // mouse tracking missed the fullScreenToggler: taking every frame as a
    // reveal would pull it back right after the pointer returning to the
    // content sent it away, which reads as the content jumping (bug 2064638).
    if (shiftSize > 0 && !wasRevealed && !this.fullScreenToggler.hidden) {
      this.showNavToolbox();
    }

    this.updateMacToolbarShift();
  }

  /**
   * Apply the menubar's shift, unless the toolbar is collapsed: it is parked
   * offscreen by exactly its own height, so shifting it down would leave that
   * much of it hanging over the content. Collapsing and revealing both come
   * through here, since either can happen with the menubar already down.
   */
  updateMacToolbarShift() {
    let { document, gNavToolbox, gURLBar } = this.#window;
    let shiftSize = this._isChromeCollapsed ? 0 : this.#menubarShift;
    // #menubarShift originates from Cocoa widget code as a very precise
    // double. We don't need that kind of precision in our CSS.
    shiftSize = shiftSize.toFixed(2);
    let translate = shiftSize > 0 ? `0 ${shiftSize}px` : "";
    gNavToolbox.classList.toggle("fullscreen-floating-toolbox", shiftSize > 0);
    gNavToolbox.style.setProperty(
      "--fullscreen-menubar-shift",
      shiftSize > 0 ? `${shiftSize}px` : ""
    );
    let elementsToTranslate = [
      gNavToolbox,
      document.getElementById("vertical-tabs"),
    ];
    if (
      !Services.prefs.getBoolPref(
        "layout.css.anchor-positioning.follows-transforms.enabled"
      )
    ) {
      let searchbar = document.getElementById("searchbar-new");
      elementsToTranslate.push(gURLBar.panel, searchbar?.panel);
    }
    for (let element of elementsToTranslate) {
      if (element) {
        element.style.translate = translate;
      }
    }
  }

  handleEvent(event) {
    switch (event.type) {
      case "willenterfullscreen":
        this.willToggle(true);
        break;
      case "willexitfullscreen":
        this.willToggle(false);
        break;
      case "fullscreen":
        this.toggle();
        break;
      case "MacFullscreenMenubarRevealUpdate":
        this.shiftMacToolbarDown(event.detail);
        break;
      case "mouseout":
        this.#onWindowMouseOut(event);
        break;
    }
  }

  async #logWarningPermissionPromptFS(l10nId) {
    let { document, gBrowser } = this.#window;
    let uri = gBrowser.currentURI.spec;
    let innerWindowID = gBrowser.selectedBrowser.innerWindowID;
    let message = await document.l10n.formatValue(l10nId);
    let consoleMsg = Cc["@mozilla.org/scripterror;1"].createInstance(
      Ci.nsIScriptError
    );
    consoleMsg.initWithWindowID(
      message,
      uri,
      0,
      0,
      Ci.nsIScriptError.warningFlag,
      "FullScreen",
      innerWindowID
    );
    Services.console.logMessage(consoleMsg);
  }

  #handlePermPromptShow() {
    if (
      !this.permissionsFullScreenAllowed &&
      this.#window.fullScreen &&
      this.#window.PopupNotifications.getNotification(
        this.#permissionNotificationIDs
      ).filter(n => !n.dismissed).length
    ) {
      this.exitDomFullScreen();
      this.#logWarningPermissionPromptFS("perm-fullscreen-exited");
    }
  }

  enterDomFullscreen(aBrowser, aActor) {
    let { document } = this.#window;
    if (!document.fullscreenElement) {
      aActor.requestOrigin = null;
      return;
    }

    // If we have a current pointerlock warning shown then hide it
    // before transition.
    PointerlockFsWarning.forWindow(this.#window).close("pointerlock-warning");

    // If it is a remote browser, send a message to ask the content
    // to enter fullscreen state. We don't need to do so if it is an
    // in-process browser, since all related document should have
    // entered fullscreen state at this point.
    // Additionally, in Fission world, we may need to notify the
    // frames in the middle (content frames that embbed the oop iframe where
    // the element requesting fullscreen lives) to enter fullscreen
    // first.
    // This should be done before the active tab check below to ensure
    // that the content document handles the pending request. Doing so
    // before the check is fine since we also check the activeness of
    // the requesting document in content-side handling code.
    if (this.#isRemoteBrowser(aBrowser)) {
      // The cached message recipient in actor is used for fullscreen state
      // cleanup, we should not use it while entering fullscreen.
      let [targetActor, inProcessBC] = this.#getNextMsgRecipientActor(
        aActor,
        false /* aUseCache */
      );
      if (!targetActor) {
        // If there is no appropriate actor to send the message we have
        // no way to complete the transition and should abort by exiting
        // fullscreen.
        this.#abortEnterFullscreen(aActor);
        return;
      }
      // Record that the actor is waiting for its child to enter
      // fullscreen so that if it dies we can abort.
      targetActor.waitingForChildEnterFullscreen = true;
      targetActor.sendAsyncMessage("DOMFullscreen:Entered", {
        remoteFrameBC: inProcessBC,
      });

      if (inProcessBC) {
        // We aren't messaging the request origin yet, skip this time.
        return;
      }
    }

    // If we've received a fullscreen notification, we have to ensure that the
    // element that's requesting fullscreen belongs to the browser that's currently
    // active. If not, we exit fullscreen since the "full-screen document" isn't
    // actually visible now.
    if (
      !aBrowser ||
      this.#window.gBrowser.selectedBrowser != aBrowser ||
      // The top-level window has lost focus since the request to enter
      // full-screen was made. Cancel full-screen.
      Services.focus.activeWindow != this.#window
    ) {
      this.#abortEnterFullscreen(aActor);
      return;
    }

    // Remove permission prompts when entering full-screen.
    if (!this.permissionsFullScreenAllowed) {
      let notifications = this.#window.PopupNotifications.getNotification(
        this.#permissionNotificationIDs
      ).filter(n => !n.dismissed);
      this.#window.PopupNotifications.remove(
        notifications,
        /* withoutUserResponse = */ true
      );
      if (notifications.length) {
        this.#logWarningPermissionPromptFS("perm-fullscreen-prompt-canceled");
      }
    }
    document.documentElement.setAttribute("inDOMFullscreen", true);
    // DOM fullscreen hides the nav toolbox, so the sidebar should hide too.
    document.documentElement.toggleAttribute(
      "fullscreenNavToolboxHidden",
      true
    );

    this.#window.XULBrowserWindow.onEnterDOMFullscreen();

    if (this.#window.gFindBarInitialized) {
      this.#window.gFindBar.close(true);
    }

    // Exit DOM full-screen mode when switching to a different tab.
    this.#window.gBrowser.tabContainer.addEventListener(
      "TabSelect",
      this.exitDomFullScreen
    );

    // Addon installation should be cancelled when entering DOM fullscreen for security and usability reasons.
    // Installation prompts in fullscreen can trick the user into installing unwanted addons.
    // In fullscreen the notification box does not have a clear visual association with its parent anymore.
    if (this.#window.gXPInstallObserver.removeAllNotifications(aBrowser)) {
      // If notifications have been removed, log a warning to the website console
      this.#window.gXPInstallObserver.logWarningFullScreenInstallBlocked();
    }

    this.#window.PopupNotifications.panel.addEventListener(
      "popupshowing",
      () => this.#handlePermPromptShow(),
      true
    );
  }

  cleanup() {
    let { document } = this.#window;
    if (!this.#window.fullScreen) {
      this.#expandedMouseTargetRect = null;
      this.#mouseTargetRectObserver?.disconnect();
      this.#collapsedToolboxObserver?.disconnect();
      this.#window.MousePosTracker.removeListener(this);
      this.#window.MousePosTracker.removeListener(this._launcherEdgeListener);
      this.#window.removeEventListener("mouseout", this);
      document.removeEventListener("keypress", this.#keyToggleCallback);
      document.removeEventListener("popupshown", this.#setPopupOpen);
      document.removeEventListener("popuphidden", this.#setPopupOpen);
      this.#window.gURLBar.controller.removeListener(this);
    }
  }

  #toggleShortcutKeys() {
    let { document } = this.#window;
    const kEnterKeyIds = [
      "key_enterFullScreen",
      "key_enterFullScreen_old",
      "key_enterFullScreen_compat",
    ];
    const kExitKeyIds = [
      "key_exitFullScreen",
      "key_exitFullScreen_old",
      "key_exitFullScreen_compat",
    ];
    for (let id of this.#window.fullScreen ? kEnterKeyIds : kExitKeyIds) {
      document.getElementById(id)?.setAttribute("disabled", "true");
    }
    for (let id of this.#window.fullScreen ? kExitKeyIds : kEnterKeyIds) {
      document.getElementById(id)?.removeAttribute("disabled");
    }
  }

  /**
   * Clean up full screen, starting from the request origin's first ancestor
   * frame that is OOP.
   *
   * If there are OOP ancestor frames, we notify the first of those and then bail to
   * be called again in that process when it has dealt with the change. This is
   * repeated until all ancestor processes have been updated. Once that has happened
   * we remove our handlers and attributes and notify the request origin to complete
   * the cleanup.
   */
  cleanupDomFullscreen(aActor) {
    let needToWaitForChildExit = false;
    // Use the message recipient cached in the actor if possible, especially for
    // the case that actor is destroyed, which we are unable to find it by
    // walking up the browsing context tree.
    let [target, inProcessBC] = this.#getNextMsgRecipientActor(
      aActor,
      true /* aUseCache */
    );
    if (target) {
      needToWaitForChildExit = true;
      // Record that the actor is waiting for its child to exit fullscreen so
      // that if it dies we can continue cleanup.
      target.waitingForChildExitFullscreen = true;
      target.sendAsyncMessage("DOMFullscreen:CleanUp", {
        remoteFrameBC: inProcessBC,
      });
      if (inProcessBC) {
        return needToWaitForChildExit;
      }
    }

    let { document } = this.#window;
    this.#window.PopupNotifications.panel.removeEventListener(
      "popupshowing",
      () => this.#handlePermPromptShow(),
      true
    );

    PointerlockFsWarning.forWindow(this.#window).close("fullscreen-warning");
    this.#window.gBrowser.tabContainer.removeEventListener(
      "TabSelect",
      this.exitDomFullScreen
    );

    document.documentElement.removeAttribute("inDOMFullscreen");
    // Leaving DOM fullscreen may return to F11 fullscreen with the nav toolbox
    // still collapsed, so only clear the attribute if the chrome is showing.
    document.documentElement.toggleAttribute(
      "fullscreenNavToolboxHidden",
      this._isChromeCollapsed
    );

    return needToWaitForChildExit;
  }

  #abortEnterFullscreen(aActor) {
    // This function is called synchronously in fullscreen change, so
    // we have to avoid calling exitFullscreen synchronously here.
    //
    // This could reject if we're not currently in fullscreen
    // so just ignore rejection.
    this.#window.setTimeout(
      () => this.#window.document.exitFullscreen().catch(() => {}),
      0
    );
    if (aActor.timerId) {
      // Cancel the stopwatch for any fullscreen change to avoid
      // errors if it is started again.
      Glean.fullscreen.change.cancel(aActor.timerId);
      aActor.timerId = null;
    }
  }

  /**
   * Search for the first ancestor of aActor that lives in a different process.
   * If found, that ancestor actor and the browsing context for its child which
   * was in process are returned. Otherwise [request origin, null].
   *
   * @param {JSWindowActorParent} aActor
   *        The actor that called this function.
   * @param {bool} aUseCache
   *        Use the recipient cached in the aActor if available.
   *
   * @return {[JSWindowActorParent, BrowsingContext]}
   *         The parent actor which should be sent the next msg and the
   *         in process browsing context which is its child. Will be
   *         [null, null] if there is no OOP parent actor and request origin
   *         is unset. [null, null] is also returned if the intended actor or
   *         the calling actor has been destroyed or its associated
   *         WindowContext is in BFCache.
   */
  #getNextMsgRecipientActor(aActor, aUseCache) {
    // Walk up the cached nextMsgRecipient to find the next available actor if
    // any.
    if (aUseCache && aActor.nextMsgRecipient) {
      let nextMsgRecipient = aActor.nextMsgRecipient;
      while (nextMsgRecipient) {
        let [actor] = nextMsgRecipient;
        if (
          !actor.hasBeenDestroyed() &&
          actor.windowContext &&
          !actor.windowContext.isInBFCache
        ) {
          return nextMsgRecipient;
        }
        nextMsgRecipient = actor.nextMsgRecipient;
      }
    }

    if (aActor.hasBeenDestroyed()) {
      return [null, null];
    }

    let childBC = aActor.browsingContext;
    let parentBC = childBC.parent;

    // Walk up the browsing context tree from aActor's browsing context
    // to find the first ancestor browsing context that's in a different process.
    while (parentBC) {
      if (!childBC.currentWindowGlobal || !parentBC.currentWindowGlobal) {
        break;
      }
      let childPid = childBC.currentWindowGlobal.osPid;
      let parentPid = parentBC.currentWindowGlobal.osPid;

      if (childPid == parentPid) {
        childBC = parentBC;
        parentBC = childBC.parent;
      } else {
        break;
      }
    }

    let target = null;
    let inProcessBC = null;

    if (parentBC && parentBC.currentWindowGlobal) {
      target = parentBC.currentWindowGlobal.getActor("DOMFullscreen");
      inProcessBC = childBC;
      aActor.nextMsgRecipient = [target, inProcessBC];
    } else {
      target = aActor.requestOrigin;
    }

    if (
      !target ||
      target.hasBeenDestroyed() ||
      target.windowContext?.isInBFCache
    ) {
      return [null, null];
    }
    return [target, inProcessBC];
  }

  #isRemoteBrowser(aBrowser) {
    return this.#window.gMultiProcessBrowser && aBrowser.hasAttribute("remote");
  }

  // The mouse-target rect measured while the chrome was last expanded. The
  // collapsed layout is not usable for this: the sidebar takes no space there.
  #expandedMouseTargetRect = null;

  // Reaching the launcher's edge of the screen brings the chrome back, since
  // the launcher collapses with the toolbox and its tabs would otherwise only
  // be reachable from the top (bug 2064638). Watching the pointer rather than
  // putting a hover target at the edge keeps a pointer that merely rests there
  // from reviving the chrome the moment it collapsed, and off the content.
  _launcherEdgeListener = {
    _suppressEnter: false,
    // Measured on demand, as SidebarController's own listener does: the
    // launcher can be moved to the other edge, or turned off, while the chrome
    // is collapsed. getBoundsWithoutFlushing never forces a flush, and the
    // collapsed launcher's own box only says which side it lives on.
    getMouseTargetRect: () => {
      let { document, windowUtils } = this.#window;
      let { width, height } = windowUtils.getBoundsWithoutFlushing(
        document.documentElement
      );
      let container = this.#window.SidebarController.sidebarContainer;
      if (!container || container.hidden) {
        // Nothing to reach for: a rect no pointer can be inside.
        return { top: 0, bottom: -1, left: 0, right: -1 };
      }
      let atStart =
        windowUtils.getBoundsWithoutFlushing(container).left < width / 2;
      return {
        top: 0,
        bottom: height,
        left: atStart ? 0 : width - 2,
        right: atStart ? 2 : width,
      };
    },
    onMouseEnter: () => {
      if (!this._launcherEdgeListener._suppressEnter) {
        this.showNavToolbox();
      }
    },
  };

  #watchLauncherEdge() {
    let { MousePosTracker } = this.#window;
    let listener = this._launcherEdgeListener;
    MousePosTracker.removeListener(listener);
    if (this.#window.document.documentElement.hasAttribute("inDOMFullscreen")) {
      return;
    }
    // Record where the pointer is without taking a pointer already at the edge
    // as an arrival, or the chrome would come straight back up.
    listener._suppressEnter = true;
    MousePosTracker.addListener(listener);
    listener._suppressEnter = false;
  }

  #mouseTargetRect;
  #mouseTargetRectObserver;
  #collapsedToolboxObserver;

  getMouseTargetRect() {
    return this.#mouseTargetRect;
  }

  // The region that hides the nav toolbox when the pointer enters it: the given
  // tabpanels bounds, minus a 50px band at the top so the toolbox stays up while
  // the pointer is near it.
  #mouseTargetRectFromBounds(rect) {
    return {
      top: rect.top + 50,
      bottom: rect.bottom,
      left: rect.left,
      right: rect.right,
    };
  }

  // Recompute the mouse-target region against the current layout. The sidebar
  // stays visible in fullscreen and reveals with an animation, so tabpanels
  // (which excludes the sidebar) resizes as it settles. A ResizeObserver drives
  // this update rather than recomputing in getMouseTargetRect, which would flush
  // layout on every mouse move. We wait for promiseDocumentFlushed and read
  // geometry with getBoundsWithoutFlushing so measuring never forces a
  // synchronous flush.
  _updateMouseTargetRect() {
    let window = this.#window;
    return window
      .promiseDocumentFlushed(() =>
        window.windowUtils.getBoundsWithoutFlushing(window.gBrowser.tabpanels)
      )
      .then(rect => {
        if (!window.fullScreen) {
          return;
        }
        this.#mouseTargetRect = this.#mouseTargetRectFromBounds(rect);
      })
      .catch(() => {});
  }

  // Event callbacks
  #expandCallback = () => {
    this.showNavToolbox();
  };

  onMouseEnter() {
    this.hideNavToolbox();
  }

  // The pointer can leave the window from the toolbox without crossing the
  // content area, e.g. onto a monitor above it. On macOS that is also how it
  // reaches the revealed menubar, which should keep the toolbox up. Mouseouts
  // from in-process subdocuments such as the sidebar panel also lack a
  // relatedTarget when the pointer moves into this document, so ignore them.
  #onWindowMouseOut(aEvent) {
    if (
      !aEvent.relatedTarget &&
      aEvent.originalTarget.ownerDocument == this.#window.document &&
      !this.#menubarShift
    ) {
      this.hideNavToolbox(true);
    }
  }

  #keyToggleCallback = aEvent => {
    // if we can use the keyboard (eg Ctrl+L or Ctrl+E) to open the toolbars, we
    // should provide a way to collapse them too.
    if (aEvent.keyCode == aEvent.DOM_VK_ESCAPE) {
      this.hideNavToolbox();
    } else if (aEvent.keyCode == aEvent.DOM_VK_F6) {
      // F6 is another shortcut to the address bar, but its not covered in OpenLocation()
      this.showNavToolbox();
    }
  };

  // Checks whether we are allowed to collapse the chrome
  #isPopupOpen = false;
  _isChromeCollapsed = false;

  #setPopupOpen = aEvent => {
    // Popups should only veto chrome collapsing if they were opened when the chrome was not collapsed.
    // Otherwise, they would not affect chrome and the user would expect the chrome to go away.
    // e.g. we wouldn't want the autoscroll icon firing this event, so when the user
    // toggles chrome when moving mouse to the top, it doesn't go away again.
    let target = aEvent.originalTarget;
    if (target.localName == "tooltip" || target.id == "tab-preview-panel") {
      return;
    }
    if (
      aEvent.type == "popupshown" &&
      !this._isChromeCollapsed &&
      target.getAttribute("nopreventnavboxhide") != "true"
    ) {
      this.#isPopupOpen = true;
    } else if (aEvent.type == "popuphidden") {
      this.#isPopupOpen = false;
      // Try again to hide toolbar when we close the popup.
      this.hideNavToolbox(true);
    }
  };

  // UrlbarChildController listener method
  onViewOpen() {
    if (!this._isChromeCollapsed) {
      this.#isPopupOpen = true;
    }
  }

  // UrlbarChildController listener method
  onViewClose() {
    this.#isPopupOpen = false;
    this.hideNavToolbox(true);
  }

  get navToolboxHidden() {
    return this._isChromeCollapsed;
  }

  // Autohide helpers for the context menu item
  updateAutohideMenuitem(aItem) {
    aItem.toggleAttribute(
      "checked",
      Services.prefs.getBoolPref("browser.fullscreen.autohide", false)
    );
  }
  setAutohide() {
    Services.prefs.setBoolPref(
      "browser.fullscreen.autohide",
      !Services.prefs.getBoolPref("browser.fullscreen.autohide", false)
    );
    // Try again to hide toolbar when we change the pref.
    this.hideNavToolbox(true);
  }

  // Pull the toolbox up by exactly its own height so it sits fully offscreen.
  // Skipping the write when the margin already matches keeps the
  // ResizeObserver below from scheduling another pass for our own mutation.
  #setCollapsedToolboxMargin(height) {
    let { gNavToolbox } = this.#window;
    let marginTop = `${-height}px`;
    if (gNavToolbox.style.marginTop != marginTop) {
      gNavToolbox.style.marginTop = marginTop;
    }
  }

  // Re-measure the collapsed toolbox once layout has settled. This is driven by
  // a ResizeObserver, so we go through promiseDocumentFlushed to debounce bursts
  // of resizes, and read the height with getBoundsWithoutFlushing so measuring
  // never forces a synchronous flush.
  #updateCollapsedToolboxMargin() {
    let window = this.#window;
    return window
      .promiseDocumentFlushed(
        () =>
          window.windowUtils.getBoundsWithoutFlushing(window.gNavToolbox).height
      )
      .then(height => {
        if (this._isChromeCollapsed) {
          this.#setCollapsedToolboxMargin(height);
        }
      })
      .catch(() => {});
  }

  showNavToolbox(trackMouse = true) {
    if (lazy.BrowserHandler.kiosk) {
      return;
    }
    let window = this.#window;
    let { document, gBrowser, gNavToolbox } = window;
    this.fullScreenToggler.hidden = true;
    gNavToolbox.removeAttribute("fullscreenShouldAnimate");
    this.#collapsedToolboxObserver?.disconnect();
    gNavToolbox.style.marginTop = "";

    if (!this._isChromeCollapsed) {
      return;
    }

    // Track whether the mouse moves into the content area. Observe tabpanels so
    // the target rect follows the sidebar reveal (and any later layout changes)
    // without flushing layout on every mouse move.
    if (trackMouse) {
      // Seed a synchronous initial value so MousePosTracker.addListener, which
      // reads getMouseTargetRect() immediately, always has a rect. Prefer the
      // one captured while the chrome was expanded, since showing it restores
      // that layout: measured now, the strip the vertical tabs are about to
      // reveal into would count as content and hide the chrome again as the
      // pointer reaches them (bug 2064638).
      this.#mouseTargetRect =
        this.#expandedMouseTargetRect ??
        this.#mouseTargetRectFromBounds(
          window.windowUtils.getBoundsWithoutFlushing(gBrowser.tabpanels)
        );
      this._updateMouseTargetRect();
      if (!this.#mouseTargetRectObserver) {
        this.#mouseTargetRectObserver = new window.ResizeObserver(() =>
          this._updateMouseTargetRect()
        );
      }
      this.#mouseTargetRectObserver.observe(gBrowser.tabpanels);
      // addListener calls back synchronously, so onMouseEnter can run here if
      // the pointer already sits in the target rect. Keep _isChromeCollapsed
      // set until after it so hideNavToolbox bails out instead of undoing the
      // toolbox we're showing.
      window.MousePosTracker.removeListener(this._launcherEdgeListener);
      window.MousePosTracker.addListener(this);
      // That enter bailed out but is recorded, and the tracker only reports
      // transitions, so leaving it be would keep the chrome up for good
      // (bug 2064638).
      this._hover = false;
      window.addEventListener("mouseout", this);
    }

    this._isChromeCollapsed = false;
    if (this.#menubarShift) {
      this.updateMacToolbarShift();
    }
    document.documentElement.removeAttribute("fullscreenNavToolboxHidden");
    Services.obs.notifyObservers(
      gNavToolbox,
      "fullscreen-nav-toolbox",
      "shown"
    );
  }

  hideNavToolbox(aAnimate = false) {
    if (this._isChromeCollapsed) {
      return;
    }
    let window = this.#window;
    let { document } = window;
    // showNavToolbox() returns early for a kiosk window, so toolbars left up
    // stay up for good. From lockdown level 1 the pref is therefore ignored.
    // It is off by default on macOS, where honoring it would leave the tab
    // strip and the URL bar on screen for the whole session.
    if (
      window.gBrowserInit.kioskLockdown < 1 &&
      !Services.prefs.getBoolPref("browser.fullscreen.autohide", false)
    ) {
      return;
    }
    // a popup menu is open in chrome: don't collapse chrome
    if (this.#isPopupOpen) {
      return;
    }

    // a textbox in chrome is focused (location bar anyone?): don't collapse chrome
    // unless we are kiosk mode
    let focused = document.commandDispatcher.focusedElement;
    if (
      focused &&
      focused.ownerDocument == document &&
      focused.localName == "input" &&
      !lazy.BrowserHandler.kiosk
    ) {
      // But try collapse the chrome again when anything happens which can make
      // it lose the focus. We cannot listen on "blur" event on focused here
      // because that event can be triggered by "mousedown", and hiding chrome
      // would cause the content to move. This combination may split a single
      // click into two actionless halves.
      let retryHideNavToolbox = () => {
        // Wait for at least a frame to give it a chance to be passed down to
        // the content.
        window.requestAnimationFrame(() => {
          window.setTimeout(() => {
            // In the meantime, it's possible that we exited fullscreen somehow,
            // so only hide the toolbox if we're still in fullscreen mode.
            if (window.fullScreen) {
              this.hideNavToolbox(aAnimate);
            }
          }, 0);
        });
        window.removeEventListener("keydown", retryHideNavToolbox);
        window.removeEventListener("click", retryHideNavToolbox);
      };
      window.addEventListener("keydown", retryHideNavToolbox);
      window.addEventListener("click", retryHideNavToolbox);
      return;
    }

    let { gBrowser, gNavToolbox } = window;
    if (!lazy.BrowserHandler.kiosk) {
      this.fullScreenToggler.hidden = false;
    }

    if (
      aAnimate &&
      window.matchMedia("(prefers-reduced-motion: no-preference)").matches &&
      !lazy.BrowserHandler.kiosk
    ) {
      gNavToolbox.setAttribute("fullscreenShouldAnimate", true);
    }

    // For the next reveal to seed its mouse-target rect from.
    this.#expandedMouseTargetRect = this.#mouseTargetRectFromBounds(
      window.windowUtils.getBoundsWithoutFlushing(gBrowser.tabpanels)
    );

    // Seed the margin synchronously so the collapse starts on this tick.
    // getBoundsWithoutFlushing never forces a flush, so this height can be
    // stale; the ResizeObserver set up below always delivers an initial
    // observation, which corrects it against settled layout.
    this.#setCollapsedToolboxMargin(
      window.windowUtils.getBoundsWithoutFlushing(gNavToolbox).height
    );
    this._isChromeCollapsed = true;
    if (this.#menubarShift) {
      this.updateMacToolbarShift();
    }
    document.documentElement.toggleAttribute(
      "fullscreenNavToolboxHidden",
      true
    );
    Services.obs.notifyObservers(
      gNavToolbox,
      "fullscreen-nav-toolbox",
      "hidden"
    );

    this.#mouseTargetRectObserver?.disconnect();
    window.MousePosTracker.removeListener(this);
    window.removeEventListener("mouseout", this);
    this.#watchLauncherEdge();

    // The toolbox can still change height after it has been collapsed, which
    // would leave the bottom of the toolbars peeking into view. On Windows the
    // "fullscreen" event that brings us here runs before the resize event that
    // makes automatic density re-evaluate, so entering fullscreen from compact
    // mode grows the toolbox right after we measured it (bug 2058900). Keep the
    // negative margin in sync with the measured height instead of relying on
    // that ordering.
    if (!this.#collapsedToolboxObserver) {
      this.#collapsedToolboxObserver = new window.ResizeObserver(() =>
        this.#updateCollapsedToolboxMargin()
      );
    }
    this.#collapsedToolboxObserver.observe(gNavToolbox);
  }

  get #permissionNotificationIDs() {
    if (this.#cachedPermissionNotificationIDs === undefined) {
      let { PermissionUI } = ChromeUtils.importESModule(
        "resource:///modules/PermissionUI.sys.mjs"
      );
      this.#cachedPermissionNotificationIDs = Object.values(PermissionUI)
        .filter(value => {
          let returnValue;
          try {
            returnValue = value.prototype.notificationID;
          } catch (err) {
            if (err.message === "Not implemented.") {
              returnValue = false;
            } else {
              throw err;
            }
          }
          return returnValue;
        })
        .map(value => value.prototype.notificationID)
        // Additionally include webRTC permission prompt which does not use PermissionUI
        .concat(["webRTC-shareDevices"]);
    }
    return this.#cachedPermissionNotificationIDs;
  }
}
