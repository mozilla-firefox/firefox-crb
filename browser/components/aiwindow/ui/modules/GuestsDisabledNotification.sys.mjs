/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

import { XPCOMUtils } from "resource://gre/modules/XPCOMUtils.sys.mjs";

const lazy = XPCOMUtils.declareLazy({
  AccessService:
    "moz-src:///browser/components/aiwindow/models/AccessService.sys.mjs",
  AccessStates:
    "moz-src:///browser/components/aiwindow/models/AccessService.sys.mjs",
  AIWindow:
    "moz-src:///browser/components/aiwindow/ui/modules/AIWindow.sys.mjs",
  AuthProvider:
    "moz-src:///browser/components/aiwindow/models/AuthProvider.sys.mjs",
  GuestRefusals:
    "moz-src:///browser/components/aiwindow/models/MLPAErrors.sys.mjs",
});

const NOTIFICATION_VALUE = "smartwindow-guests-disabled";

/**
 * Shows an infobar in every Smart Window window when access without an
 * account is turned off for everyone while a guest is using Smart Window,
 * offering to sign in with a Mozilla account. The infobar goes away once the
 * user can use Smart Window again.
 */
export const GuestsDisabledNotification = {
  init() {
    lazy.AuthProvider.addEventListener("AuthProvider:ImplSwitched", this);
    lazy.AccessService.addEventListener("AccessService:StateChanged", this);
  },

  uninit() {
    lazy.AuthProvider.removeEventListener("AuthProvider:ImplSwitched", this);
    lazy.AccessService.removeEventListener("AccessService:StateChanged", this);
  },

  handleEvent(event) {
    switch (event.type) {
      case "AuthProvider:ImplSwitched":
        if (
          event.detail.from === "guest" &&
          lazy.AuthProvider.guestRefusal === lazy.GuestRefusals.GUESTS_DISABLED
        ) {
          this.showAll();
        }
        break;
      case "AccessService:StateChanged":
        if (event.detail.state === lazy.AccessStates.READY) {
          this.removeAll();
        }
        break;
    }
  },

  *aiWindows() {
    for (const win of Services.wm.getEnumerator("navigator:browser")) {
      if (!win.closed && lazy.AIWindow.isAIWindowActive(win)) {
        yield win;
      }
    }
  },

  showAll() {
    for (const win of this.aiWindows()) {
      this.show(win).catch(console.error);
    }
  },

  removeAll() {
    for (const win of Services.wm.getEnumerator("navigator:browser")) {
      win.gNotificationBox
        ?.getNotificationWithValue(NOTIFICATION_VALUE)
        ?.close();
    }
  },

  /**
   * @param {Window} win A browser window in Smart Window mode
   */
  async show(win) {
    const box = win.gNotificationBox;
    if (box.getNotificationWithValue(NOTIFICATION_VALUE)) {
      return;
    }
    const notification = await box.appendNotification(
      NOTIFICATION_VALUE,
      { priority: box.PRIORITY_INFO_MEDIUM },
      [
        {
          "l10n-id": "smartwindow-guests-disabled-notification-sign-in",
          primary: true,
          callback: () => {
            lazy.AuthProvider.promptMozillaAccountSignIn(
              win.gBrowser.selectedBrowser
            ).catch(console.error);
            // Stays until the user can use Smart Window again.
            return true;
          },
        },
      ]
    );
    // appendNotification takes no heading, so the bar is localized here.
    const { l10n } = notification.ownerDocument;
    l10n.setAttributes(
      notification,
      "smartwindow-guests-disabled-notification"
    );
    await l10n.translateElements([notification]);
  },
};
