/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

import { XPCOMUtils } from "resource://gre/modules/XPCOMUtils.sys.mjs";

const lazy = {};

ChromeUtils.defineESModuleGetters(lazy, {
  UpdateListener: "resource://gre/modules/UpdateListener.sys.mjs",
});

XPCOMUtils.defineLazyServiceGetter(
  lazy,
  "timerManager",
  "@mozilla.org/updates/timer-manager;1",
  Ci.nsIUpdateTimerManager
);

const PREF_ENABLED = "app.update.storeUpdateCheck.enabled";
const PREF_INTERVAL = "app.update.interval";
const TIMER_ID = "store-update-check";

XPCOMUtils.defineLazyPreferenceGetter(
  lazy,
  "isPrefEnabled",
  PREF_ENABLED,
  false
);

// The publisher ID in the package family name of the package that the
// Microsoft Store signs. Packages we sign ourselves have a different one.
const STORE_PUBLISHER_ID = "n80bbvh6b1yt2";

/**
 * Checks the Microsoft Store for updates when Firefox runs from the Store
 * package, which has our updater turned off, and shows the update notification
 * when the Store has one.
 */
export const StoreUpdateChecker = {
  _pendingCheck: null,

  /**
   * The update that the last successful check found, or null.
   *
   * @type {nsIStoreUpdate|null}
   */
  latestUpdate: null,

  get isStoreInstall() {
    let familyName = "";
    try {
      familyName = Services.sysinfo.getProperty("winPackageFamilyName");
    } catch (e) {}
    return familyName.endsWith(`_${STORE_PUBLISHER_ID}`);
  },

  get isEnabled() {
    return (
      lazy.isPrefEnabled &&
      (!Services.policies || Services.policies.isAllowed("appUpdate")) &&
      this.isStoreInstall
    );
  },

  init() {
    if (!this.isEnabled) {
      return;
    }
    lazy.timerManager.registerTimer(
      TIMER_ID,
      () => this.check(),
      Services.prefs.getIntPref(PREF_INTERVAL, 28800),
      true
    );
    this.check();
  },

  async check() {
    let update;
    try {
      update = await this.checkForUpdate();
    } catch (e) {
      console.error(e);
      return;
    }
    if (update) {
      lazy.UpdateListener.showStoreUpdateNotification(update.storeProductId);
    }
  },

  /**
   * Asks the Microsoft Store whether it has an update for this package.
   * Callers that ask while a check is running get the result of that check.
   *
   * @returns {Promise<nsIStoreUpdate|null>}
   *   The update, or null if there is none or the check is turned off. Rejects
   *   if the check failed.
   */
  checkForUpdate() {
    if (!this.isEnabled) {
      return Promise.resolve(null);
    }
    if (this._pendingCheck) {
      return this._pendingCheck;
    }
    this._pendingCheck = new Promise((resolve, reject) => {
      Cc["@mozilla.org/store-update-service;1"]
        .getService(Ci.nsIStoreUpdateService)
        .checkForUpdate((storeUpdate, status) => {
          if (!Components.isSuccessCode(status)) {
            reject(
              Components.Exception(
                "Microsoft Store update check failed",
                status
              )
            );
            return;
          }
          this.latestUpdate = storeUpdate;
          resolve(storeUpdate);
        });
    }).finally(() => {
      this._pendingCheck = null;
    });
    return this._pendingCheck;
  },
};
