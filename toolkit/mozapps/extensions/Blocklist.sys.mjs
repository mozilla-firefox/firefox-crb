/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

import { AppConstants } from "resource://gre/modules/AppConstants.sys.mjs";

const lazy = {};
ChromeUtils.defineESModuleGetters(lazy, {
  AddonManager: "resource://gre/modules/AddonManager.sys.mjs",
  AddonManagerPrivate: "resource://gre/modules/AddonManager.sys.mjs",
  RemoteSettings: "resource://services-settings/remote-settings.sys.mjs",
  jexlFilterCreator: "resource://services-settings/remote-settings.sys.mjs",
});

const CascadeFilter = Components.Constructor(
  "@mozilla.org/cascade-filter;1",
  "nsICascadeFilter",
  "setFilterData"
);

// In order to block add-ons, their type should be part of this list. There
// may be additional requirements such as requiring the add-on to be signed.
// See the uses of kXPIAddonTypes before introducing new addon types or
// providers that differ from the existing types.
ChromeUtils.defineLazyGetter(lazy, "kXPIAddonTypes", () => {
  // In practice, this result is equivalent to ALL_XPI_TYPES in
  // XPIProvider.sys.mjs.
  // "plugin" (from GMPProvider.sys.mjs) is intentionally omitted, as we decided to
  // not support blocklisting of GMP plugins in bug 1086668.
  return lazy.AddonManagerPrivate.getAddonTypesByProvider("XPIProvider");
});

const PREF_BLOCKLIST_ADDONITEM_URL = "extensions.blocklist.addonItemURL";
const PREF_BLOCKLIST_ENABLED = "extensions.blocklist.enabled";
const PREF_BLOCKLIST_SOFTBLOCK_ENABLED =
  "extensions.blocklist.softblock.enabled";
const PREF_EM_LOGGING_ENABLED = "extensions.logging.enabled";

const BLOCKLIST_BUCKET = "blocklists";

const BlocklistTelemetry = {
  /**
   * Record the RemoteSettings Blocklist lastModified server time into the
   * "blocklist.lastModified_rs keyed scalar (or "Missing Date" when unable
   * to retrieve a valid timestamp).
   *
   * @param {string} blocklistType
   *        The blocklist type that has been updated ("addons_mlbf");
   *        the "gfx" blocklist is not covered by this telemetry).
   * @param {RemoteSettingsClient} remoteSettingsClient
   *        The RemoteSettings client to retrieve the lastModified timestamp from.
   */
  async recordRSBlocklistLastModified(blocklistType, remoteSettingsClient) {
    // In some tests overrides ensureInitialized and remoteSettingsClient
    // can be undefined, and in that case we don't want to record any
    // telemetry scalar.
    if (!remoteSettingsClient) {
      return;
    }

    let lastModified = await remoteSettingsClient.getLastModified();
    if (blocklistType === "addons_mlbf") {
      BlocklistTelemetry.recordGleanDateTime(
        Glean.blocklist.lastModifiedRsAddonsMblf,
        lastModified
      );
    }
  },

  /**
   * Records a glean datetime if time is > than 0, otherwise 0 is submitted.
   *
   * @param {nsIGleanDatetime} gleanTelemetry
   *        A glean telemetry datetime object.
   * @param {number} time
   *        A timestamp to record.
   */
  recordGleanDateTime(gleanTelemetry, time) {
    if (time > 0) {
      // Glean date times are provided in nanoseconds, `getTime()` yields
      // milliseconds (after the Unix epoch).
      gleanTelemetry.set(time * 1000);
    } else {
      gleanTelemetry.set(0);
    }
  },

  /**
   * Record whether an add-on is blocked and the parameters that guided the
   * decision to block or unblock the add-on.
   *
   * @param {AddonWrapper|object} addon
   *        The blocked or unblocked add-on. Not necessarily installed.
   *        Could be an object with the id, version and blocklistState
   *        properties when the AddonWrapper is not available (e.g. during
   *        update checks).
   * @param {string} reason
   *        The reason for recording the event,
   *        "addon_install", "addon_update", "addon_update_check",
   *        "addon_db_modified", "blocklist_update".
   */
  recordAddonBlockChangeTelemetry(addon, reason) {
    // Reduce the timer resolution for anonymity.
    let hoursSinceInstall = -1;
    if (reason === "blocklist_update" || reason === "addon_db_modified") {
      hoursSinceInstall = Math.round(
        (Date.now() - addon.installDate.getTime()) / 3600000
      );
    }

    Glean.blocklist.addonBlockChange.record({
      value: addon.id,
      object: reason,
      blocklist_state: addon.blocklistState,
      addon_version: addon.version,
      signed_date: addon.signedDate?.getTime() || 0,
      hours_since: hoursSinceInstall,

      ...ExtensionBlocklistMLBF.getBlocklistMetadataForTelemetry(),
    });
  },
};

/**
 * This custom filter is used to limit the entries returned
 * by `RemoteSettings("...").get()` depending on the target app information
 * defined on entries.
 */
class TargetAppFilter {
  constructor(jexlFilter) {
    this._jexlFilter = jexlFilter;
  }

  /**
   * Filter the entry.
   *
   * @param {object} entry
   *    A Remote Settings record. If it has a filter_expression, we'll pass it
   *    straight to the default JEXL filter. Otherwise, we'll check the
   *    gfx-style versionRange (if any) against the app version.
   * @returns {?object} The entry if it matches, `null` otherwise.
   */
  async filterEntry(entry) {
    // If the entry has a JEXL filter expression, it should prevail.
    // The legacy target app mechanism will be kept in place for old entries.
    // See https://bugzilla.mozilla.org/show_bug.cgi?id=1463377
    const { filter_expression } = entry;
    if (filter_expression) {
      return this._jexlFilter.filterEntry(entry);
    }

    // Keep entries without target information.
    if (!("versionRange" in entry)) {
      return entry;
    }

    const { versionRange } = entry;

    // Everywhere in this method, we avoid checking the minVersion, because
    // we want to retain items whose minVersion is higher than the current
    // app version, so that we have the items around for app updates.

    // Only the gfx blocklist uses this filter, and its entries have a
    // versionRange object with an optional maxVersion.
    const { maxVersion = "*" } = versionRange;
    const matchesRange =
      Services.vc.compare(lazy.gApp.version, maxVersion) <= 0;
    return matchesRange ? entry : null;
  }
}

/**
 * This custom filter function is used to limit the entries returned
 * by `RemoteSettings("...").get()` depending on the target app information
 * defined on entries.
 *
 * Note that this is async because `jexlFilterCreator` is async.
 *
 * @param {ClientEnvironment} environment Forarded as-is to the JEXL filter
 * @param {string}            collectionName Forarded as-is to the JEXL filter
 * @returns {object} The entry if it matches, `null` otherwise.
 */
async function createTargetAppFilter(environment, collectionName) {
  const jexlFilter = await lazy.jexlFilterCreator(environment, collectionName);
  return new TargetAppFilter(jexlFilter);
}

/**
 * The Graphics blocklist implementation. The JSON objects for graphics blocks look
 * something like:
 *
 * {
 *  "blockID": "g35",
 *  "os": "WINNT 6.1",
 *  "vendor": "0xabcd",
 *  "devices": [
 *    "0x2783",
 *    "0x1234",
 *  ],
 *  "feature": " DIRECT2D ",
 *  "featureStatus": " BLOCKED_DRIVER_VERSION ",
 *  "driverVersion": " 8.52.322.2202 ",
 *  "driverVersionComparator": " LESS_THAN ",
 *  "versionRange": {"minVersion": "5.0", "maxVersion: "25.0"},
 * }
 *
 * The RemoteSetttings client takes care of filtering out versions that don't apply.
 * The code here stores entries in memory and sends them to the gfx component in
 * serialized text form, using ',', '\t' and '\n' as separators.
 */
const GfxBlocklistRS = {
  _ensureInitialized() {
    if (this._initialized || !gBlocklistEnabled) {
      return;
    }
    this._initialized = true;
    this._client = lazy.RemoteSettings("gfx", {
      bucketName: BLOCKLIST_BUCKET,
      filterCreator: createTargetAppFilter,
    });
    this.checkForEntries = this.checkForEntries.bind(this);
    this._client.on("sync", this.checkForEntries);
  },

  shutdown() {
    if (this._client) {
      this._client.off("sync", this.checkForEntries);
    }
  },

  sync() {
    this._ensureInitialized();
    return this._client.sync();
  },

  async checkForEntries() {
    this._ensureInitialized();
    if (!gBlocklistEnabled) {
      return []; // return value expected by tests.
    }
    let entries = await this._client.get().catch(ex => Cu.reportError(ex));
    // Handle error silently. This can happen if our request to fetch data is aborted,
    // e.g. by application shutdown.
    if (!entries) {
      return [];
    }
    // Trim helper (spaces, tabs, no-break spaces..)
    const trim = s =>
      (s || "").replace(/(^[\s\uFEFF\xA0]+)|([\s\uFEFF\xA0]+$)/g, "");

    entries = entries.map(entry => {
      let props = [
        "adapterMatch",
        "blockID",
        "devices",
        "driverVendor",
        "driverVersion",
        "driverVersionMax",
        "driverVersionComparator",
        "feature",
        "featureStatus",
        "hardware",
        "manufacturer",
        "model",
        "os",
        "osVersionEx",
        "osVersionExComparator",
        "osVersionExMax",
        "refreshRateStatus",
        "maxRefreshRate",
        "maxRefreshRateComparator",
        "maxRefreshRateMax",
        "minRefreshRate",
        "minRefreshRateComparator",
        "minRefreshRateMax",
        "vendor",
        "windowProtocol",
      ];
      let rv = {};
      for (let p of props) {
        let val = entry[p];
        // Ignore falsy values or empty arrays.
        if (!val || (Array.isArray(val) && !val.length)) {
          continue;
        }
        if (typeof val == "string") {
          val = trim(val);
        } else if (p == "devices") {
          let invalidDevices = [];
          let validDevices = [];
          // We serialize the array of devices as a comma-separated string, so
          // we need to ensure that none of the entries contain commas, also in
          // the future.
          val.forEach(v =>
            v.includes(",") ? invalidDevices.push(v) : validDevices.push(v)
          );
          for (let dev of invalidDevices) {
            const e = new Error(
              `Block ${entry.blockID} contains unsupported device: ${dev}`
            );
            Cu.reportError(e);
          }
          if (!validDevices) {
            continue;
          }
          val = validDevices;
        }
        rv[p] = val;
      }
      if (entry.versionRange) {
        rv.versionRange = {
          minVersion: trim(entry.versionRange.minVersion) || "0",
          maxVersion: trim(entry.versionRange.maxVersion) || "*",
        };
      }
      return rv;
    });
    if (entries.length) {
      let sortedProps = [
        "adapterMatch",
        "blockID",
        "devices",
        "driverVendor",
        "driverVersion",
        "driverVersionComparator",
        "driverVersionMax",
        "feature",
        "featureStatus",
        "hardware",
        "manufacturer",
        "model",
        "os",
        "osversion",
        "osVersionEx",
        "osVersionExComparator",
        "osVersionExMax",
        "product",
        "refreshRateStatus",
        "maxRefreshRate",
        "maxRefreshRateComparator",
        "maxRefreshRateMax",
        "minRefreshRate",
        "minRefreshRateComparator",
        "minRefreshRateMax",
        "vendor",
        "versionRange",
        "windowProtocol",
      ];
      // Notify `GfxInfoBase`, by passing a string serialization.
      let payload = [];
      for (let gfxEntry of entries) {
        let entryLines = [];
        for (let key of sortedProps) {
          if (gfxEntry[key]) {
            let value = gfxEntry[key];
            if (Array.isArray(value)) {
              value = value.join(",");
            } else if (value.maxVersion) {
              // Both minVersion and maxVersion are always set on each entry.
              value = value.minVersion + "," + value.maxVersion;
            }
            entryLines.push(key + ":" + value);
          }
        }
        payload.push(entryLines.join("\t"));
      }
      Services.obs.notifyObservers(
        null,
        "blocklist-data-gfxItems",
        payload.join("\n")
      );
    }
    // The return value is only used by tests.
    return entries;
  },
};

/**
 * The extensions blocklist implementation.
 *
 * The current blocklist is represented by a multi-level bloom filter (MLBF)
 * (aka "Cascade Bloom Filter") that works like a set, i.e. supports a has()
 * operation, except it is probabilistic. The MLBF is 100% accurate for known
 * entries and unreliable for unknown entries.  When the backend generates the
 * MLBF, all known add-ons are recorded, including their block state. Unknown
 * add-ons are identified by their signature date being newer than the MLBF's
 * generation time, and they are considered to not be blocked.
 *
 * Legacy blocklists used to distinguish between "soft-block" and "hard-block",
 * but the current blocklist only supports one type of block ("hard-block").
 * After checking the blocklist states, any previous "soft-blocked" addons will
 * either be (hard) blocked or unblocked based on the blocklist.
 *
 * The MLBF is attached to a RemoteSettings record, as follows:
 *
 * {
 *   "generation_time": 1585692000000,
 *   "attachment": { ... RemoteSettings attachment ... }
 *   "attachment_type": "bloomfilter-base",
 * }
 *
 * The collection can also contain stashes:
 *
 * {
 *   "stash_time": 1585692000001,
 *   "stash": {
 *     "blocked": [ "addonid:1.0", ... ],
 *     "unblocked": [ "addonid:1.0", ... ]
 *  }
 *
 * Stashes can be used to update the blocklist without forcing the whole MLBF
 * to be downloaded again. These stashes are applied on top of the base MLBF.
 */
const ExtensionBlocklistMLBF = {
  // ID to identify cached or bundled attachment. Supersedes the id from
  // the record to ensure that there is only one cached entry, and enables
  // lookup of cached attachments even without record.
  RS_ATTACHMENT_ID: "addons-mlbf.bin",
  RS_ATTACHMENT_TYPE: "bloomfilter-base",
  RS_SOFTBLOCKS_ATTACHMENT_ID: "softblocks-addons-mlbf.bin",
  RS_SOFTBLOCKS_ATTACHMENT_TYPE: "softblocks-bloomfilter-base",

  async _getMLBFData(record, attachmentId, mlbfData) {
    // |record| may be unset. In that case, the MLBF dump is used instead
    // (provided that the client has been built with it included).
    let hash = record?.attachment.hash;
    if (mlbfData && hash && mlbfData.cascadeHash === hash) {
      // MLBF not changed, save the efforts of downloading the data again.

      // Although the MLBF has not changed, the time in the record has. This
      // means that the MLBF is known to provide accurate results for add-ons
      // that were signed after the previously known date (but before the newly
      // given date). To ensure that add-ons in this time range are also blocked
      // as expected, update the cached generationTime.
      if (record.generation_time > mlbfData.generationTime) {
        mlbfData.generationTime = record.generation_time;
      }
      return mlbfData;
    }
    const {
      buffer,
      record: actualRecord,
      _source: rsAttachmentSource,
    } = await this._client.attachments.download(record, {
      attachmentId,
      fallbackToCache: true,
      fallbackToDump: true,
    });
    return {
      cascadeHash: actualRecord.attachment.hash,
      cascadeFilter: new CascadeFilter(new Uint8Array(buffer)),
      // Note: generation_time is semantically distinct from last_modified.
      // generation_time is compared with the signing date of the add-on, so it
      // should be in sync with the signing service's clock.
      // In contrast, last_modified does not have such strong requirements.
      generationTime: actualRecord.generation_time,
      // Used for telemetry.
      rsAttachmentSource,
    };
  },

  async _fetchMLBF(recordHardBlocks, recordSoftBlocks) {
    const [mlbfRes, mlbfSoftBlocksRes] = await Promise.allSettled([
      this._getMLBFData(
        recordHardBlocks,
        this.RS_ATTACHMENT_ID,
        this._mlbfData
      ),
      gBlocklistSoftBlockEnabled
        ? this._getMLBFData(
            recordSoftBlocks,
            this.RS_SOFTBLOCKS_ATTACHMENT_ID,
            this._mlbfDataSoftBlocks
          )
        : undefined,
    ]);

    if (mlbfRes.reason) {
      throw mlbfRes.reason;
    }

    if (mlbfSoftBlocksRes.reason) {
      // Allow the soft-blocks mlbf attachment to fail to be retrieved.
      Cu.reportError(mlbfSoftBlocksRes.reason);
    }
    return {
      mlbf: mlbfRes.value,
      mlbfSoftBlocks: mlbfSoftBlocksRes.value,
    };
  },

  async _updateMLBF(forceUpdate = false) {
    // The update process consists of fetching the collection, followed by
    // potentially multiple network requests. As long as the collection has not
    // been changed, repeated update requests can be coalesced. But when the
    // collection has been updated, all pending update requests should await the
    // new update request instead of the previous one.
    if (!forceUpdate && this._updatePromise) {
      return this._updatePromise;
    }
    const isUpdateReplaced = () => this._updatePromise != updatePromise;
    const updatePromise = (async () => {
      if (!gBlocklistEnabled) {
        this._mlbfData = null;
        this._mlbfDataSoftBlocks = null;
        this._stashes = null;
        return;
      }
      if (!gBlocklistSoftBlockEnabled) {
        this._mlbfDataSoftBlocks = null;
      }
      let records = await this._client.get();
      if (isUpdateReplaced()) {
        return;
      }

      let mlbfRecords = records
        .filter(r => r.attachment)
        // Newest attachments first.
        .sort((a, b) => b.generation_time - a.generation_time);
      const mlbfRecord = mlbfRecords.find(
        r => r.attachment_type == this.RS_ATTACHMENT_TYPE
      );
      const mlbfRecordSoftBlocks = gBlocklistSoftBlockEnabled
        ? mlbfRecords.find(
            r => r.attachment_type == this.RS_SOFTBLOCKS_ATTACHMENT_TYPE
          )
        : undefined;

      this._stashes = records
        .filter(({ stash }) => {
          return (
            // Exclude non-stashes, e.g. MLBF attachments.
            stash &&
            // Sanity check for type.
            Array.isArray(stash.blocked) &&
            Array.isArray(stash.unblocked) &&
            // NOTE: `softblocked` property is expected to not be
            // available for old existing records.
            (!stash.softblocked || Array.isArray(stash.softblocked))
          );
        })
        // Sort by stash time - newest first.
        .sort((a, b) => b.stash_time - a.stash_time)
        .map(({ stash, stash_time }) => ({
          blocked: new Set(stash.blocked),
          unblocked: new Set(stash.unblocked),
          softblocked: new Set(
            (gBlocklistSoftBlockEnabled && stash.softblocked) || []
          ),
          stash_time,
        }));

      let { mlbf, mlbfSoftBlocks } = await this._fetchMLBF(
        mlbfRecord,
        mlbfRecordSoftBlocks
      );
      // When a MLBF dump is packaged with the browser, mlbf will always be
      // non-null at this point.
      if (isUpdateReplaced()) {
        return;
      }
      this._mlbfData = mlbf;
      this._mlbfDataSoftBlocks = mlbfSoftBlocks;
    })()
      .catch(e => {
        Cu.reportError(e);
      })
      .then(() => {
        if (!isUpdateReplaced()) {
          this._updatePromise = null;
          this._recordPostUpdateTelemetry();
        }
        return this._updatePromise;
      });
    this._updatePromise = updatePromise;
    return updatePromise;
  },

  // Update the telemetry of the blocklist. This is always called, even if
  // the update request failed (e.g. due to network errors or data corruption).
  _recordPostUpdateTelemetry() {
    BlocklistTelemetry.recordRSBlocklistLastModified(
      "addons_mlbf",
      this._client
    );
    Glean.blocklist.mlbfSource.set(
      this._mlbfData?.rsAttachmentSource || "unknown"
    );
    Glean.blocklist.mlbfSoftblocksSource.set(
      this._mlbfDataSoftBlocks?.rsAttachmentSource || "unknown"
    );
    BlocklistTelemetry.recordGleanDateTime(
      Glean.blocklist.mlbfGenerationTime,
      this._mlbfData?.generationTime
    );
    BlocklistTelemetry.recordGleanDateTime(
      Glean.blocklist.mlbfSoftblocksGenerationTime,
      this._mlbfDataSoftBlocks?.generationTime
    );
    // stashes has conveniently already been sorted by stash_time, newest first.
    let stashes = this._stashes || [];
    BlocklistTelemetry.recordGleanDateTime(
      Glean.blocklist.mlbfStashTimeOldest,
      stashes[stashes.length - 1]?.stash_time
    );
    BlocklistTelemetry.recordGleanDateTime(
      Glean.blocklist.mlbfStashTimeNewest,
      stashes[0]?.stash_time
    );
  },

  // Used by BlocklistTelemetry.recordAddonBlockChangeTelemetry.
  getBlocklistMetadataForTelemetry() {
    // Blocklist telemetry can only be reported when a blocklist decision
    // has been made. That implies that the blocklist has been loaded, so
    // ExtensionBlocklistMLBF should have been initialized.
    // (except when the blocklist is disabled)
    const generationTime = this._mlbfData?.generationTime ?? 0;
    const softblocksGenerationTime =
      this._mlbfDataSoftBlocks?.generationTime ?? 0;

    // Keys to include in the blocklist.addonBlockChange telemetry event.
    return {
      mlbf_last_time:
        // stashes are sorted, newest first. Stashes are newer than the MLBF.
        `${this._stashes?.[0]?.stash_time ?? generationTime}`,
      mlbf_generation: `${generationTime}`,
      mlbf_source: this._mlbfData?.rsAttachmentSource ?? "unknown",
      mlbf_softblocks_generation: `${softblocksGenerationTime}`,
      mlbf_softblocks_source:
        this._mlbfDataSoftBlocks?.rsAttachmentSource ?? "unknown",
    };
  },

  ensureInitialized() {
    if (!gBlocklistEnabled || this._initialized) {
      return;
    }
    this._initialized = true;
    this._client = lazy.RemoteSettings("addons-bloomfilters", {
      bucketName: BLOCKLIST_BUCKET,
      // Prevent the attachment for being pruned, since its ID does
      // not match any record.
      keepAttachmentsIds: [
        this.RS_ATTACHMENT_ID,
        this.RS_SOFTBLOCKS_ATTACHMENT_ID,
      ],
    });
    this._onUpdate = this._onUpdate.bind(this);
    this._client.on("sync", this._onUpdate);
  },

  shutdown() {
    if (this._client) {
      this._client.off("sync", this._onUpdate);
    }
  },

  async _onUpdate() {
    this.ensureInitialized();
    await this._updateMLBF(true);

    let addons = await lazy.AddonManager.getAddonsByTypes(lazy.kXPIAddonTypes);
    for (let addon of addons) {
      let oldState = addon.blocklistState;
      await addon.updateBlocklistState(true /* applySoftBlock */);
      let state = addon.blocklistState;

      LOG(
        "Blocklist state for " +
          addon.id +
          " changed from " +
          oldState +
          " to " +
          state
      );

      if (state == oldState) {
        continue;
      }

      BlocklistTelemetry.recordAddonBlockChangeTelemetry(
        addon,
        "blocklist_update"
      );
    }

    lazy.AddonManagerPrivate.updateAddonAppDisabledStates();
  },

  async getState(addon) {
    let state = await this.getEntry(addon);
    return state ? state.state : Ci.nsIBlocklistService.STATE_NOT_BLOCKED;
  },

  async getEntry(addon) {
    if (!this._stashes) {
      this.ensureInitialized();
      await this._updateMLBF(false);
    } else if (this._updatePromise) {
      // _stashes has been initialized, but the initialization of _mlbfData is
      // still pending.
      await this._updatePromise;
    }

    let blockKey = addon.id + ":" + addon.version;

    let blockTimestamp = -Infinity;
    let blockState;
    let blockSource;

    // _stashes will be unset if !gBlocklistEnabled.
    if (this._stashes) {
      // Stashes are ordered by newest first.
      for (let stash of this._stashes) {
        // hard-blocked and soft-blocked/not-blocked do not have overlapping entries.
        if (stash.blocked.has(blockKey)) {
          blockState = Ci.nsIBlocklistService.STATE_BLOCKED;
          blockTimestamp = stash.stash_time;
          blockSource = "stash";
          break;
        }
        if (stash.softblocked.has(blockKey)) {
          blockState = Ci.nsIBlocklistService.STATE_SOFTBLOCKED;
          blockTimestamp = stash.stash_time;
          blockSource = "stash";
          break;
        }
        if (stash.unblocked.has(blockKey)) {
          blockState = Ci.nsIBlocklistService.STATE_NOT_BLOCKED;
          blockTimestamp = stash.stash_time;
          blockSource = "stash";
          break;
        }
      }
    }

    // Determine if the hard-blocks MLBF data has a more recent
    // STATE_BLOCKED blocklist state.
    if (
      this._mlbfData?.generationTime > blockTimestamp &&
      this._isAddonInMLBFData(addon, this._mlbfData)
    ) {
      blockState = Ci.nsIBlocklistService.STATE_BLOCKED;
      blockSource = this.RS_ATTACHMENT_TYPE;
      blockTimestamp = this._mlbfData.generationTime;
    }

    // Determine if the soft-blocks MLBF data has a more recent
    // STATE_SOFTBLOCKED blocklist state.
    if (
      this._mlbfDataSoftBlocks?.generationTime > blockTimestamp &&
      this._isAddonInMLBFData(addon, this._mlbfDataSoftBlocks)
    ) {
      blockState = Ci.nsIBlocklistService.STATE_SOFTBLOCKED;
      blockSource = this.RS_SOFTBLOCKS_ATTACHMENT_TYPE;
      blockTimestamp = this._mlbfDataSoftBlocks.generationTime;
    }

    if (blockSource) {
      LOG(
        `ExtensionBlocklistMLBF.getEntry: block entry for ${blockKey} - ` +
          `state ${blockState}, source ${blockSource}, timestamp ${blockTimestamp}`
      );
    }

    if (blockState === Ci.nsIBlocklistService.STATE_BLOCKED) {
      return this._createBlockEntry({ addon });
    }

    if (blockState === Ci.nsIBlocklistService.STATE_SOFTBLOCKED) {
      return this._createBlockEntry({ addon, softBlock: true });
    }

    return null;
  },

  _isAddonInMLBFData(addon, mlbfData) {
    // signedDate is a Date if the add-on is signed, null if not signed,
    // undefined if it's an addon update descriptor instead of an addon wrapper.
    let { signedDate } = addon;
    if (!signedDate) {
      // The MLBF does not apply to unsigned add-ons.
      return false;
    }

    if (!mlbfData) {
      // This could happen in theory in any of the following cases:
      // - the blocklist is disabled.
      // - The RemoteSettings backend served a malformed MLBF.
      // - The RemoteSettings backend is unreachable, and this client was built
      //   without including a dump of the MLBF.
      //
      // ... in other words, this is unlikely to happen for hard-blocks in practice.
      //
      // For soft-blocks MLBF data may be missing if the volume of the soft-blocks
      // is being low enough to fit into the stashes.
      return false;
    }

    let blockKey = addon.id + ":" + addon.version;
    let { cascadeFilter, generationTime } = mlbfData;
    if (!cascadeFilter.has(blockKey)) {
      // Add-on was not blocked when this MLBF was generated,
      // or add-on unknown at generation time of this MLBF.
      return false;
    }

    // Add-on blocked, or unknown add-on inadvertently labeled as blocked.
    let { signedState } = addon;
    if (
      signedState !== lazy.AddonManager.SIGNEDSTATE_PRELIMINARY &&
      signedState !== lazy.AddonManager.SIGNEDSTATE_SIGNED
    ) {
      // The block decision can only be relied upon for known add-ons, i.e.
      // signed via AMO. Anything else is unknown and ignored:
      //
      // - SIGNEDSTATE_SYSTEM and SIGNEDSTATE_PRIVILEGED are signed
      //   independently of AMO.
      //
      // - SIGNEDSTATE_NOT_REQUIRED already has an early return above due to
      //   signedDate being unset for these kinds of add-ons.
      //
      // - SIGNEDSTATE_BROKEN, SIGNEDSTATE_UNKNOWN and SIGNEDSTATE_MISSING
      //   means that the signature cannot be relied upon. It is equivalent to
      //   removing the signature from the XPI file, which already causes them
      //   to be disabled on release builds (where MOZ_REQUIRE_SIGNING=true).
      return false;
    }

    if (signedDate.getTime() > generationTime) {
      // The bloom filter only reports 100% accurate results for known add-ons.
      // Since the add-on was unknown when the bloom filter was generated, the
      // block decision is incorrect and should be treated as unblocked.
      return false;
    }

    if (AppConstants.NIGHTLY_BUILD && addon.type === "locale") {
      // Only Mozilla can create langpacks with a valid signature.
      // Langpacks for Release, Beta and ESR are submitted to AMO.
      // DevEd does not support external langpacks (bug 1563923), only builtins.
      //   (and built-in addons are not subjected to the blocklist).
      // Langpacks for Nightly are not known to AMO, so the MLBF cannot be used.
      return false;
    }

    // Addon found in the mlbfData and not exempted from blocks due to
    // signature type and datetime, nor a langpack xpi installed on Nightly builds.
    return true;
  },

  _createBlockEntry({ addon, softBlock = false }) {
    return {
      state: softBlock
        ? Ci.nsIBlocklistService.STATE_SOFTBLOCKED
        : Ci.nsIBlocklistService.STATE_BLOCKED,
      url: this.createBlocklistURL(addon.id, addon.version),
    };
  },

  createBlocklistURL(id, version) {
    let url = Services.urlFormatter.formatURLPref(PREF_BLOCKLIST_ADDONITEM_URL);
    return url.replace(/%addonID%/g, id).replace(/%addonVersion%/g, version);
  },
};

var gLoggingEnabled = null;
var gBlocklistEnabled = true;
var gBlocklistSoftBlockEnabled = true;

// It is not possible to use the one in Services since it will not successfully
// QueryInterface nsIXULAppInfo in xpcshell tests due to other code calling
// Services.appinfo before the nsIXULAppInfo is created by the tests.
ChromeUtils.defineLazyGetter(lazy, "gApp", function () {
  // eslint-disable-next-line mozilla/use-services
  let appinfo = Cc["@mozilla.org/xre/app-info;1"].getService(Ci.nsIXULRuntime);
  try {
    appinfo.QueryInterface(Ci.nsIXULAppInfo);
  } catch (ex) {
    // Not all applications implement nsIXULAppInfo (e.g. xpcshell doesn't).
    if (
      !(ex instanceof Components.Exception) ||
      ex.result != Cr.NS_NOINTERFACE
    ) {
      throw ex;
    }
  }
  return appinfo;
});

/**
 * Logs a string to the error console.
 *
 * @param {string} string
 *        The string to write to the error console..
 */
function LOG(string) {
  if (gLoggingEnabled) {
    dump("*** " + string + "\n");
    Services.console.logStringMessage(string);
  }
}

export let Blocklist = {
  get isEnabled() {
    return gBlocklistEnabled;
  },

  get isSoftBlockEnabled() {
    return gBlocklistSoftBlockEnabled;
  },

  _init() {
    Services.obs.addObserver(this, "xpcom-shutdown");
    gLoggingEnabled = Services.prefs.getBoolPref(
      PREF_EM_LOGGING_ENABLED,
      false
    );
    gBlocklistSoftBlockEnabled = Services.prefs.getBoolPref(
      PREF_BLOCKLIST_SOFTBLOCK_ENABLED,
      true
    );
    gBlocklistEnabled = Services.prefs.getBoolPref(
      PREF_BLOCKLIST_ENABLED,
      true
    );
    Services.prefs.addObserver("extensions.blocklist.", this);
    Services.prefs.addObserver(PREF_EM_LOGGING_ENABLED, this);
  },
  isLoaded: true,

  shutdown() {
    GfxBlocklistRS.shutdown();
    ExtensionBlocklistMLBF.shutdown();

    Services.obs.removeObserver(this, "xpcom-shutdown");
    Services.prefs.removeObserver("extensions.blocklist.", this);
    Services.prefs.removeObserver(PREF_EM_LOGGING_ENABLED, this);
  },

  observe(subject, topic, prefName) {
    switch (topic) {
      case "xpcom-shutdown":
        this.shutdown();
        break;
      case "nsPref:changed":
        switch (prefName) {
          case PREF_EM_LOGGING_ENABLED:
            gLoggingEnabled = Services.prefs.getBoolPref(
              PREF_EM_LOGGING_ENABLED,
              false
            );
            break;
          case PREF_BLOCKLIST_ENABLED:
            gBlocklistEnabled = Services.prefs.getBoolPref(
              PREF_BLOCKLIST_ENABLED,
              true
            );
            this._blocklistUpdated();
            break;
          case PREF_BLOCKLIST_SOFTBLOCK_ENABLED:
            gBlocklistSoftBlockEnabled = Services.prefs.getBoolPref(
              PREF_BLOCKLIST_SOFTBLOCK_ENABLED,
              true
            );
            this._blocklistUpdated();
            break;
        }
        break;
    }
  },

  loadBlocklistAsync() {
    // Need to ensure we notify gfx of new stuff.
    // Geckoview calls this for each new tab (bug 1730026), so ensure we only
    // check for entries when first initialized.
    if (!GfxBlocklistRS._initialized) {
      GfxBlocklistRS.checkForEntries();
    }
    ExtensionBlocklistMLBF.ensureInitialized();
  },

  getAddonBlocklistState(addon, appVersion, toolkitVersion) {
    // NOTE: appVersion/toolkitVersion are only used by ExtensionBlocklistRS.
    return ExtensionBlocklistMLBF.getState(addon, appVersion, toolkitVersion);
  },

  getAddonBlocklistEntry(addon, appVersion, toolkitVersion) {
    // NOTE: appVersion/toolkitVersion are only used by ExtensionBlocklistRS.
    return ExtensionBlocklistMLBF.getEntry(addon, appVersion, toolkitVersion);
  },

  recordAddonBlockChangeTelemetry(addon, reason) {
    BlocklistTelemetry.recordAddonBlockChangeTelemetry(addon, reason);
  },

  _blocklistUpdated() {
    ExtensionBlocklistMLBF._onUpdate();
  },
};

Blocklist._init();

// Allow tests to reach implementation objects.
export const BlocklistPrivate = {
  BlocklistTelemetry,
  ExtensionBlocklistMLBF,
  GfxBlocklistRS,
};
