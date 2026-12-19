/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

const lazy = {};

ChromeUtils.defineESModuleGetters(lazy, {
  AddonManager: "resource://gre/modules/AddonManager.sys.mjs",
  RemoteSettings: "resource://services-settings/remote-settings.sys.mjs",
});

ChromeUtils.defineLazyGetter(lazy, "logger", () =>
  console.createInstance({
    prefix: "RedirectAdSupport",
    logModule: "RedirectAdSupport",
    maxLogLevel: "Warn",
    maxLogLevelPref: "browser.ads.redirectAdSupport.loglevel",
  })
);

export const RS_COLLECTION = "ads-config";
export const REDIRECT_BLOCKER_RECORD_TYPE = "redirect-blocker";

/**
 * Tells whether the client can show ads whose path to the landing page
 * includes redirects. Some add-ons (for example uBlock Origin) block these
 * redirects. The list of these add-ons comes from the `ads-config` Remote
 * Settings collection, in records like this:
 *
 *   { type: "redirect-blocker", "redirect-blocker": { addon_id: "..." } }
 *
 * The check fails closed: if the list or the add-on state is not available,
 * the value is false.
 */
class _RedirectAdSupport {
  /**
   * @returns {Promise<boolean>}
   *   True only if the add-on list is loaded and no add-on on the list is
   *   active. False in all other cases. Never rejects.
   */
  async supportsRedirectAds() {
    let startTime = ChromeUtils.now();
    let value = false;
    try {
      value = await this.#check();
    } catch (error) {
      lazy.logger.error("Add-on check failed", error);
    }
    lazy.logger.debug("supportsRedirectAds", {
      value,
      durationMs: ChromeUtils.now() - startTime,
    });
    return value;
  }

  /**
   * Clears all state. For tests only.
   */
  _resetForTesting() {
    if (this.#client) {
      this.#client.off("sync", this.#onSync);
    }
    this.#client = null;
    this.#addonIds = null;
    this.#loadPromise = null;
    this.#addonManagerOverride = null;
  }

  /**
   * Replaces the Add-ons Manager. For tests only.
   *
   * @param {?object} addonManager
   *   An object with `isReady` and `getAddonsByIDs()`, or null to use the real
   *   Add-ons Manager.
   */
  _setAddonManagerForTesting(addonManager) {
    this.#addonManagerOverride = addonManager;
  }

  async #check() {
    let addonIds = await this.#ensureLoaded();
    if (!addonIds) {
      return false;
    }
    if (!addonIds.size) {
      return true;
    }
    let addonManager = this.#addonManagerOverride ?? lazy.AddonManager;
    if (!addonManager.isReady) {
      lazy.logger.debug("Add-ons Manager is not ready");
      return false;
    }
    let addons = await addonManager.getAddonsByIDs([...addonIds]);
    return !addons.some(addon => addon?.isActive);
  }

  /**
   * @returns {Promise<?Set<string>>}
   *   The add-on IDs, or null if the list cannot be loaded.
   */
  #ensureLoaded() {
    if (this.#addonIds) {
      return Promise.resolve(this.#addonIds);
    }
    if (!this.#loadPromise) {
      this.#loadPromise = this.#load().finally(() => {
        this.#loadPromise = null;
      });
    }
    return this.#loadPromise;
  }

  async #load() {
    let records;
    try {
      // Without `emptyListFallback: false`, `get()` gives an empty list when
      // the collection cannot be synced and has no dump. That list is not
      // valid here, because an empty list means that no add-on blocks
      // redirects.
      records = await this.#getClient().get({ emptyListFallback: false });
    } catch (error) {
      lazy.logger.error("Cannot get records", error);
      return null;
    }
    let addonIds = this.#parseRecords(records);
    // A sync can set the list while the load runs. That list is newer.
    if (addonIds && !this.#addonIds) {
      this.#addonIds = addonIds;
    }
    return this.#addonIds;
  }

  #getClient() {
    if (!this.#client) {
      this.#client = lazy.RemoteSettings(RS_COLLECTION);
      this.#client.on("sync", this.#onSync);
    }
    return this.#client;
  }

  #onSync = ({ data: { current } = {} } = {}) => {
    let addonIds = this.#parseRecords(current);
    if (addonIds) {
      this.#addonIds = addonIds;
    } else {
      lazy.logger.warn("Sync data is not valid, keeping the previous list");
    }
  };

  /**
   * @param {any} records
   * @returns {?Set<string>}
   *   The add-on IDs, or null if `records` is not an array.
   */
  #parseRecords(records) {
    if (!Array.isArray(records)) {
      lazy.logger.warn("Records are not an array", records);
      return null;
    }
    let addonIds = new Set();
    for (let record of records) {
      if (record?.type != REDIRECT_BLOCKER_RECORD_TYPE) {
        continue;
      }
      let id = record[REDIRECT_BLOCKER_RECORD_TYPE]?.addon_id;
      if (typeof id != "string" || !id) {
        lazy.logger.warn("Ignoring record with bad addon_id", record);
        continue;
      }
      addonIds.add(id);
    }
    return addonIds;
  }

  #client = null;
  /** @type {?Set<string>} */
  #addonIds = null;
  /** @type {?Promise<?Set<string>>} */
  #loadPromise = null;
  #addonManagerOverride = null;
}

export const RedirectAdSupport = new _RedirectAdSupport();
