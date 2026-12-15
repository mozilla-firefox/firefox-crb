/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

import { XPCOMUtils } from "resource://gre/modules/XPCOMUtils.sys.mjs";

const lazy = XPCOMUtils.declareLazy({
  BrowserWindowTracker: "resource:///modules/BrowserWindowTracker.sys.mjs",
  PrivateBrowsingUtils: "resource://gre/modules/PrivateBrowsingUtils.sys.mjs",
});

/**
 * Shows the captive portal notification and login tab in a browser window.
 * Each window has its own instance, which `forWindow` creates on first use and
 * `init` sets up.
 */
export class CaptivePortalWatcher {
  static #instances = new WeakMap();

  /**
   * @param {Window} window
   * @returns {CaptivePortalWatcher} The window's instance.
   */
  static forWindow(window) {
    let instance = CaptivePortalWatcher.#instances.get(window);
    if (!instance) {
      instance = new CaptivePortalWatcher(window);
      CaptivePortalWatcher.#instances.set(window, instance);
    }
    return instance;
  }

  /**
   * @param {Window} window
   */
  static init(window) {
    CaptivePortalWatcher.forWindow(window).init();
  }

  /**
   * @param {Window} window
   */
  static delayedStartup(window) {
    CaptivePortalWatcher.forWindow(window).delayedStartup();
  }

  /**
   * @param {Window} window
   */
  static uninit(window) {
    let instance = CaptivePortalWatcher.#instances.get(window);
    if (instance) {
      instance.uninit();
      CaptivePortalWatcher.#instances.delete(window);
    }
  }

  // This is the value used to identify the captive portal notification.
  static #PORTAL_NOTIFICATION_VALUE = "captive-portal-detected";

  #window;

  #cps;

  // This holds a weak reference to the captive portal tab so that we
  // don't leak it if the user closes it.
  #captivePortalTab = null;

  /**
   * If a portal is detected when we don't have focus, we first wait for focus
   * and then add the tab if, after a recheck, the portal is still active. This
   * is set to true while we wait so that in the unlikely event that we receive
   * another notification while waiting, we don't do things twice.
   */
  #delayedCaptivePortalDetectedInProgress = false;

  // In the situation above, this is set to true while we wait for the recheck.
  // This flag exists so that tests can appropriately simulate a recheck.
  _waitingForRecheck = false;

  // The "captive-portal-check-complete" observer added while we wait for the
  // recheck, removed when the window closes so that it doesn't leak it.
  #recheckObserver = null;

  // This holds a weak reference to the captive portal tab so we can close the tab
  // after successful login if we're redirected to the canonicalURL.
  #previousCaptivePortalTab = null;

  // Stores the time at which the banner was displayed
  #bannerDisplayTime = Date.now();

  // Set by init when the portal state is unknown, so that delayedStartup
  // triggers a recheck.
  #delayedRecheckPending = false;

  #notificationPromise = null;

  /**
   * @param {Window} window The browser window whose captive portal
   *   notification and tab this manages.
   */
  constructor(window) {
    this.#window = window;
  }

  get #captivePortalNotification() {
    return this.#window.gNotificationBox.getNotificationWithValue(
      CaptivePortalWatcher.#PORTAL_NOTIFICATION_VALUE
    );
  }

  get canonicalURL() {
    return Services.prefs.getCharPref("captivedetect.canonicalURL");
  }

  init() {
    Services.obs.addObserver(this, "captive-portal-login");
    Services.obs.addObserver(this, "captive-portal-login-abort");
    Services.obs.addObserver(this, "captive-portal-login-success");

    this.#cps = Cc["@mozilla.org/network/captive-portal-service;1"].getService(
      Ci.nsICaptivePortalService
    );

    if (this.#cps.state == this.#cps.LOCKED_PORTAL) {
      // A captive portal has already been detected.
      this.#captivePortalDetected();

      // Automatically open a captive portal tab if there's no other browser window.
      if (lazy.BrowserWindowTracker.windowCount == 1) {
        this.ensureCaptivePortalTab();
      }
    } else if (this.#cps.state == this.#cps.UNKNOWN) {
      // We trigger a portal check after delayed startup to avoid doing a network
      // request before first paint.
      this.#delayedRecheckPending = true;
    }

    // This constant is chosen to be large enough for a portal recheck to complete,
    // and small enough that the delay in opening a tab isn't too noticeable.
    // Please see comments for #delayedCaptivePortalDetected for more details.
    XPCOMUtils.defineLazyPreferenceGetter(
      this,
      "PORTAL_RECHECK_DELAY_MS",
      "captivedetect.portalRecheckDelayMS",
      500
    );
  }

  uninit() {
    Services.obs.removeObserver(this, "captive-portal-login");
    Services.obs.removeObserver(this, "captive-portal-login-abort");
    Services.obs.removeObserver(this, "captive-portal-login-success");

    this.#cancelDelayedCaptivePortal();
    this.#removeRecheckObserver();
  }

  delayedStartup() {
    if (this.#delayedRecheckPending) {
      this.#delayedRecheckPending = false;
      this.#cps.recheckCaptivePortal();
    }
  }

  observe(aSubject, aTopic) {
    switch (aTopic) {
      case "captive-portal-login":
        this.#captivePortalDetected();
        break;
      case "captive-portal-login-abort":
        this.#captivePortalGone(false);
        break;
      case "captive-portal-login-success":
        this.#captivePortalGone(true);
        break;
      case "delayed-captive-portal-handled":
        this.#cancelDelayedCaptivePortal();
        break;
    }
  }

  onLocationChange(browser) {
    if (!this.#previousCaptivePortalTab) {
      return;
    }

    let tab = this.#previousCaptivePortalTab.get();
    if (!tab || !tab.linkedBrowser) {
      return;
    }

    if (browser != tab.linkedBrowser) {
      return;
    }

    // There is a race between the release of captive portal i.e.
    // the time when success/abort events are fired and the time when
    // the captive portal tab redirects to the canonicalURL. We check for
    // both conditions to be true and also check that we haven't already removed
    // the captive portal tab in the success/abort event handlers before we remove
    // it in the callback below. A tick is added to avoid removing the tab before
    // onLocationChange handlers across browser code are executed.
    Services.tm.dispatchToMainThread(() => {
      if (!this.#previousCaptivePortalTab) {
        return;
      }

      tab = this.#previousCaptivePortalTab.get();
      let canonicalURI = Services.io.newURI(this.canonicalURL);
      if (
        tab &&
        (tab.linkedBrowser.currentURI.equalsExceptRef(canonicalURI) ||
          tab.linkedBrowser.currentURI.host == "support.mozilla.org") &&
        (this.#cps.state == this.#cps.UNLOCKED_PORTAL ||
          this.#cps.state == this.#cps.UNKNOWN)
      ) {
        this.#window.gBrowser.removeTab(tab);
      }
    });
  }

  #captivePortalDetected() {
    if (this.#delayedCaptivePortalDetectedInProgress) {
      return;
    }

    let { gBrowser } = this.#window;

    // Add an explicit permission for the last detected URI such that https-only / https-first do not
    // attempt to upgrade the URI to https when following the "open network login page" button.
    // We set explicit permissions for regular and private browsing windows to keep permissions
    // separate.
    let canonicalURI = Services.io.newURI(this.canonicalURL);
    let isPrivate = lazy.PrivateBrowsingUtils.isWindowPrivate(this.#window);
    let principal = Services.scriptSecurityManager.createContentPrincipal(
      canonicalURI,
      {
        userContextId: gBrowser.contentPrincipal.userContextId,
        privateBrowsingId: isPrivate ? 1 : 0,
      }
    );
    Services.perms.addFromPrincipal(
      principal,
      "https-only-load-insecure",
      Ci.nsIPermissionManager.ALLOW_ACTION,
      Ci.nsIPermissionManager.EXPIRE_SESSION
    );
    let win = lazy.BrowserWindowTracker.getTopWindow();
    // Used by tests: ignore the main test window in order to enable testing of
    // the case where we have no open windows.
    if (win?.document.documentElement.getAttribute("ignorecaptiveportal")) {
      win = null;
    }

    // If no browser window has focus, open and show the tab when we regain focus.
    // This is so that if a different application was focused, when the user
    // (re-)focuses a browser window, we open the tab immediately in that window
    // so they can log in before continuing to browse.
    if (win != Services.focus.activeWindow) {
      this.#delayedCaptivePortalDetectedInProgress = true;
      this.#window.addEventListener("activate", this, { once: true });
      Services.obs.addObserver(this, "delayed-captive-portal-handled");
    }

    this.#showNotification();
  }

  /**
   * Called after we regain focus if we detect a portal while a browser window
   * doesn't have focus. Triggers a portal recheck to reaffirm state, and adds
   * the tab if needed after a short delay to allow the recheck to complete.
   */
  #delayedCaptivePortalDetected() {
    if (!this.#delayedCaptivePortalDetectedInProgress) {
      return;
    }

    // Used by tests: ignore the main test window in order to enable testing of
    // the case where we have no open windows.
    if (
      this.#window.document.documentElement.getAttribute("ignorecaptiveportal")
    ) {
      return;
    }

    Services.obs.notifyObservers(null, "delayed-captive-portal-handled");

    this.#removeRecheckObserver();

    // Trigger a portal recheck. The user may have logged into the portal via
    // another client, or changed networks.
    this.#cps.recheckCaptivePortal();
    this._waitingForRecheck = true;
    let requestTime = Date.now();

    this.#recheckObserver = () => {
      let time = Date.now() - requestTime;
      this.#removeRecheckObserver();
      if (this.#cps.state != this.#cps.LOCKED_PORTAL) {
        // We're free of the portal!
        return;
      }

      if (time <= this.PORTAL_RECHECK_DELAY_MS) {
        // The amount of time elapsed since we requested a recheck (i.e. since
        // the browser window was focused) was small enough that we can add and
        // focus a tab with the login page with no noticeable delay.
        this.ensureCaptivePortalTab();
      }
    };
    Services.obs.addObserver(
      this.#recheckObserver,
      "captive-portal-check-complete"
    );
  }

  #removeRecheckObserver() {
    if (!this.#recheckObserver) {
      return;
    }
    Services.obs.removeObserver(
      this.#recheckObserver,
      "captive-portal-check-complete"
    );
    this.#recheckObserver = null;
    this._waitingForRecheck = false;
  }

  #captivePortalGone(aSuccess) {
    this.#cancelDelayedCaptivePortal();
    this.#removeNotification();

    let durationInSeconds = Math.round(
      (Date.now() - this.#bannerDisplayTime) / 1000
    );

    if (aSuccess) {
      Glean.networking.captivePortalBannerDisplayTime.success.add(
        durationInSeconds
      );
    } else {
      Glean.networking.captivePortalBannerDisplayTime.abort.add(
        durationInSeconds
      );
    }

    if (!this.#captivePortalTab) {
      return;
    }

    let tab = this.#captivePortalTab.get();
    let canonicalURI = Services.io.newURI(this.canonicalURL);
    if (
      tab &&
      tab.linkedBrowser &&
      (tab.linkedBrowser.currentURI.equalsExceptRef(canonicalURI) ||
        tab.linkedBrowser.currentURI.host == "support.mozilla.org")
    ) {
      this.#previousCaptivePortalTab = null;
      this.#window.gBrowser.removeTab(tab);
    }
    this.#captivePortalTab = null;
  }

  #cancelDelayedCaptivePortal() {
    if (this.#delayedCaptivePortalDetectedInProgress) {
      this.#delayedCaptivePortalDetectedInProgress = false;
      Services.obs.removeObserver(this, "delayed-captive-portal-handled");
      this.#window.removeEventListener("activate", this);
    }
  }

  async handleEvent(aEvent) {
    switch (aEvent.type) {
      case "activate":
        this.#delayedCaptivePortalDetected();
        break;
      case "TabSelect": {
        if (this.#notificationPromise) {
          await this.#notificationPromise;
        }
        if (!this.#captivePortalTab || !this.#captivePortalNotification) {
          break;
        }

        let tab = this.#captivePortalTab.get();
        let n = this.#captivePortalNotification;
        if (!tab || !n) {
          break;
        }

        let doc = tab.ownerDocument;
        let button = n.buttonContainer.querySelector(".notification-button");
        if (doc.defaultView.gBrowser.selectedTab == tab) {
          button.style.visibility = "hidden";
        } else {
          button.style.visibility = "visible";
        }
        break;
      }
    }
  }

  #showNotification() {
    if (this.#captivePortalNotification) {
      return;
    }

    let { gBrowser, gNotificationBox } = this.#window;

    Glean.networking.captivePortalBannerDisplayed.add(1);
    this.#bannerDisplayTime = Date.now();

    let buttons = [
      {
        "l10n-id": "captive-portal-show-login-page-button",
        callback: () => {
          this.ensureCaptivePortalTab();

          // Returning true prevents the notification from closing.
          return true;
        },
      },
    ];

    let closeHandler = aEventName => {
      if (aEventName == "dismissed") {
        let durationInSeconds = Math.round(
          (Date.now() - this.#bannerDisplayTime) / 1000
        );

        Glean.networking.captivePortalBannerDisplayTime.dismiss.add(
          durationInSeconds
        );
      }

      if (aEventName != "removed") {
        return;
      }
      gBrowser.tabContainer.removeEventListener("TabSelect", this);
    };

    this.#notificationPromise = gNotificationBox.appendNotification(
      CaptivePortalWatcher.#PORTAL_NOTIFICATION_VALUE,
      {
        label: { "l10n-id": "captive-portal-info-message" },
        priority: gNotificationBox.PRIORITY_INFO_MEDIUM,
        eventCallback: closeHandler,
      },
      buttons
    );

    gBrowser.tabContainer.addEventListener("TabSelect", this);
  }

  #removeNotification() {
    let n = this.#captivePortalNotification;
    if (!n || !n.parentNode) {
      return;
    }
    n.close();
  }

  ensureCaptivePortalTab() {
    let { gBrowser } = this.#window;
    let tab;
    if (this.#captivePortalTab) {
      tab = this.#captivePortalTab.get();
    }

    // If the tab is gone or going, we need to open a new one.
    if (!tab || tab.closing || !tab.parentNode) {
      tab = gBrowser.addWebTab(this.canonicalURL, {
        ownerTab: gBrowser.selectedTab,
        triggeringPrincipal: Services.scriptSecurityManager.createNullPrincipal(
          {
            userContextId: gBrowser.contentPrincipal.userContextId,
          }
        ),
        isCaptivePortalTab: true,
      });
      this.#captivePortalTab = Cu.getWeakReference(tab);
      this.#previousCaptivePortalTab = Cu.getWeakReference(tab);
    }

    gBrowser.selectedTab = tab;
  }
}
