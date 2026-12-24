/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

import { AppConstants } from "resource://gre/modules/AppConstants.sys.mjs";
import { XPCOMUtils } from "resource://gre/modules/XPCOMUtils.sys.mjs";

const lazy = {};

ChromeUtils.defineESModuleGetters(lazy, {
  AsyncShutdown: "resource://gre/modules/AsyncShutdown.sys.mjs",
  AttributionCode:
    "moz-src:///browser/components/attribution/AttributionCode.sys.mjs",
  ClientID: "resource://gre/modules/ClientID.sys.mjs",
  ExperimentAPI: "resource://nimbus/ExperimentAPI.sys.mjs",
  ProfileAge: "resource://gre/modules/ProfileAge.sys.mjs",
  SearchService: "moz-src:///toolkit/components/search/SearchService.sys.mjs",
  ShellService: "moz-src:///browser/components/shell/ShellService.sys.mjs",
  TelemetryUtils: "resource://gre/modules/TelemetryUtils.sys.mjs",
  WindowsInstallsInfo:
    "moz-src:///toolkit/components/utils/WindowsInstallsInfo.sys.mjs",
  WindowsRegistry: "resource://gre/modules/WindowsRegistry.sys.mjs",
});

if (AppConstants.MOZ_UPDATER) {
  XPCOMUtils.defineLazyServiceGetter(
    lazy,
    "UpdateServiceStub",
    "@mozilla.org/updates/update-service-stub;1",
    Ci.nsIApplicationUpdateServiceStub
  );
}

ChromeUtils.defineLazyGetter(lazy, "log", () =>
  console.createInstance({
    prefix: "UninstallPing",
    logModule: "UninstallPing",
    maxLogLevel: "Warn",
  })
);

const UPLOAD_ENABLED_PREF = "datareporting.healthreport.uploadEnabled";
// ClientID writes this pref last when it resets both identifiers.
const CACHED_PROFILE_GROUP_ID_PREF = "toolkit.telemetry.cachedProfileGroupID";
const PING_TYPE = "uninstall";
const PING_FORMAT_VERSION = 4;
const MILLISECONDS_PER_DAY = 24 * 60 * 60 * 1000;

const MAX_ATTRIBUTION_STRING_LENGTH = 100;
const MAX_EXPERIMENT_ID_LENGTH = 100;
const MAX_EXPERIMENT_BRANCH_LENGTH = 100;

/**
 * Overridden in tests.
 */
export var Policy = {
  /**
   * Get the directory and file name for an uninstall ping.
   *
   * @param {string} id The ID of the ping that will be written into the file.
   *   Can be "*" to make a pattern to find all pings for this installation.
   * @returns {{directory: nsIFile, file: string}}
   */
  getUninstallPingPath: id => {
    // UpdRootD is e.g. C:\ProgramData\Mozilla\updates\<PATH HASH>
    let updateDirectory = Services.dirsvc.get("UpdRootD", Ci.nsIFile);
    let installPathHash = updateDirectory.leafName;

    return {
      // e.g. C:\ProgramData\Mozilla
      directory: updateDirectory.parent.parent.clone(),
      file: `uninstall_ping_${installPathHash}_${id}.json`,
    };
  },
};

function isUploadEnabled() {
  return Services.prefs.getBoolPref(UPLOAD_ENABLED_PREF, false);
}

function limitStringToLength(value, maxLength) {
  if (typeof value !== "string") {
    return null;
  }
  return value.substring(0, maxLength);
}

function getSysinfoProperty(name, defaultValue) {
  try {
    return Services.sysinfo.getProperty(name);
  } catch (e) {
    return defaultValue;
  }
}

function forceToStringOrNull(value) {
  return value === null ? null : String(value);
}

function getUpdateChannel() {
  try {
    return lazy.TelemetryUtils.getUpdateChannel();
  } catch (e) {
    return null;
  }
}

function getApplicationSection() {
  return {
    architecture: getSysinfoProperty("arch", null),
    buildId: Services.appinfo.appBuildID,
    name: Services.appinfo.name,
    version: Services.appinfo.version,
    displayVersion: AppConstants.MOZ_APP_VERSION_DISPLAY,
    vendor: Services.appinfo.vendor,
    platformVersion: Services.appinfo.platformVersion,
    xpcomAbi: Services.appinfo.XPCOMABI,
    channel: getUpdateChannel(),
  };
}

function getBuildSection() {
  // These are the values Legacy Telemetry has been sending for the fields the
  // schema requires.
  return {
    applicationId: "",
    applicationName: "",
    architecture: getSysinfoProperty("arch", null),
    buildId: Services.appinfo.appBuildID || null,
    version: "00.",
    vendor: null,
    platformVersion: "00.",
    xpcomAbi: Services.appinfo.XPCOMABI,
  };
}

function getPartnerSection() {
  let defaults = Services.prefs.getDefaultBranch(null);
  return {
    distributionId: defaults.getStringPref("distribution.id", null),
    distributionVersion: defaults.getCharPref("distribution.version", null),
    partnerId: defaults.getCharPref("mozilla.partner.id", null),
    distributor: defaults.getCharPref("app.distributor", null),
    distributorChannel: defaults.getCharPref("app.distributor.channel", null),
    partnerNames: Services.prefs
      .getDefaultBranch("app.partner.")
      .getChildList(""),
  };
}

async function getSystemSection() {
  let memoryMB = getSysinfoProperty("memsize", null);
  if (memoryMB) {
    memoryMB = Math.round(memoryMB / 1024 / 1024);
  }

  let os = {
    name: forceToStringOrNull(getSysinfoProperty("name", null)),
    version: forceToStringOrNull(getSysinfoProperty("version", null)),
  };
  let build = Number(
    lazy.WindowsRegistry.readRegKey(
      Ci.nsIWindowsRegKey.ROOT_KEY_LOCAL_MACHINE,
      "SOFTWARE\\Microsoft\\Windows NT\\CurrentVersion",
      "CurrentBuild",
      Ci.nsIWindowsRegKey.WOW64_64
    )
  );
  os.windowsBuildNumber = Number.isInteger(build) ? build : null;

  let system = { memoryMB, cpu: {}, os };
  try {
    let processInfo = await Services.sysinfo.processInfo;
    for (let key of [
      "count",
      "cores",
      "family",
      "model",
      "name",
      "stepping",
      "vendor",
    ]) {
      if (key in processInfo) {
        system.cpu[key] = processInfo[key];
      }
    }
    system.isWow64 = processInfo.isWow64;
  } catch (e) {
    lazy.log.warn("getSystemSection - processInfo failed", e);
  }
  return system;
}

async function isDefaultBrowser() {
  try {
    return await lazy.ShellService.isDefaultBrowserAsync(false, true);
  } catch (e) {
    lazy.log.warn("isDefaultBrowser - failed", e);
    return null;
  }
}

async function getAttribution() {
  let data;
  try {
    data = await lazy.AttributionCode.getAttrDataAsync();
  } catch (e) {
    lazy.log.warn("getAttribution - failed", e);
    return null;
  }
  if (!data || !Object.keys(data).length) {
    return null;
  }
  let attribution = {};
  for (let [key, value] of Object.entries(data)) {
    attribution[key] =
      typeof value === "string"
        ? limitStringToLength(value, MAX_ATTRIBUTION_STRING_LENGTH)
        : value;
  }
  return attribution;
}

async function getSettingsSection() {
  let locale = null;
  try {
    locale = Services.locale.appLocale;
  } catch (e) {}

  let settings = {
    locale,
    update: {
      channel: getUpdateChannel(),
      enabled:
        AppConstants.MOZ_UPDATER && !lazy.UpdateServiceStub.updateDisabled,
    },
  };

  let attribution = await getAttribution();
  if (attribution) {
    settings.attribution = attribution;
  }

  settings.isDefaultBrowser = await isDefaultBrowser();

  try {
    await lazy.SearchService.init();
    let engineInfo = lazy.SearchService.getDefaultEngineInfo();
    settings.defaultSearchEngine = engineInfo.defaultSearchEngine;
    settings.defaultSearchEngineData = {
      ...engineInfo.defaultSearchEngineData,
    };
  } catch (e) {
    lazy.log.warn("getSettingsSection - search engine failed", e);
  }

  return settings;
}

async function getProfileSection() {
  let profile = {};
  try {
    let profileAge = await lazy.ProfileAge();
    profile.creationDate = Math.floor(
      (await profileAge.created) / MILLISECONDS_PER_DAY
    );
    let recoveredFromBackup = await profileAge.recoveredFromBackup;
    if (recoveredFromBackup) {
      profile.recoveredFromBackup = Math.floor(
        recoveredFromBackup / MILLISECONDS_PER_DAY
      );
    }
  } catch (e) {
    lazy.log.warn("getProfileSection - failed", e);
  }
  return profile;
}

function getExperimentsSection() {
  let experiments = {};
  try {
    for (let enrollment of lazy.ExperimentAPI.manager.store.getAll()) {
      if (!enrollment.active) {
        continue;
      }
      let id = limitStringToLength(enrollment.slug, MAX_EXPERIMENT_ID_LENGTH);
      let branch = limitStringToLength(
        enrollment.branch?.slug,
        MAX_EXPERIMENT_BRANCH_LENGTH
      );
      if (!id || !branch) {
        continue;
      }
      experiments[id] = {
        branch,
        type: `nimbus-${enrollment.isRollout ? "rollout" : "nimbus"}`,
      };
    }
  } catch (e) {
    lazy.log.warn("getExperimentsSection - failed", e);
  }
  return experiments;
}

function getOtherInstallsCount() {
  return lazy.WindowsInstallsInfo.getInstallPaths(
    UninstallPing.MAX_OTHER_INSTALLS,
    new Set([Services.dirsvc.get("GreBinD", Ci.nsIFile).path])
  ).size;
}

/**
 * The "uninstall" ping. Firefox writes it to disk, and the Windows uninstaller
 * submits it from there to the "telemetry" namespace.
 */
export var UninstallPing = {
  /**
   * Maximum number of other installs to count (see
   * toolkit/components/telemetry/docs/data/uninstall-ping.md for motivation)
   */
  MAX_OTHER_INSTALLS: 11,

  _pendingUpdate: Promise.resolve(),

  /**
   * Write or remove the ping now, and again whenever the data upload pref, the
   * Telemetry identifiers or the Nimbus enrollments change. Called from the
   * "browser-idle-startup" category.
   */
  init() {
    if (
      Services.startup.isInOrBeyondShutdownPhase(
        Ci.nsIAppStartup.SHUTDOWN_PHASE_APPSHUTDOWN
      )
    ) {
      return;
    }
    lazy.AsyncShutdown.profileBeforeChange.addBlocker(
      "UninstallPing: removing the ping after data upload was disabled",
      async () => {
        if (!isUploadEnabled()) {
          await this._pendingUpdate;
        }
      }
    );

    Services.prefs.addObserver(UPLOAD_ENABLED_PREF, this);
    Services.prefs.addObserver(CACHED_PROFILE_GROUP_ID_PREF, this);
    Services.obs.addObserver(this, lazy.ExperimentAPI.ENROLLMENTS_UPDATED);
    this.update();
  },

  observe() {
    this.update();
  },

  /**
   * Write the ping if data upload is enabled, otherwise remove it.
   *
   * @returns {Promise}
   */
  update() {
    this._pendingUpdate = this._pendingUpdate.then(() => this._update());
    return this._pendingUpdate;
  },

  async _update() {
    try {
      if (!isUploadEnabled()) {
        await this.remove();
        return;
      }
      let ping = await this.assemble();
      // Telemetry replaces canary identifiers during its delayed init or when
      // upload is re-enabled, and that triggers another update.
      if (
        !isUploadEnabled() ||
        ping.clientId == lazy.TelemetryUtils.knownClientID ||
        ping.profileGroupId == lazy.TelemetryUtils.knownProfileGroupID
      ) {
        return;
      }
      await this.save(ping);
    } catch (e) {
      lazy.log.error(e);
    }
  },

  /**
   * Assemble the ping in the format the uninstaller submits.
   *
   * @returns {Promise<object>}
   */
  async assemble() {
    let payload = {};
    try {
      payload.otherInstalls = getOtherInstallsCount();
    } catch (e) {
      lazy.log.warn("assemble - getOtherInstallsCount failed", e);
    }

    let [clientId, profileGroupId, system, settings, profile, experiments] =
      await Promise.all([
        lazy.ClientID.getClientID(),
        lazy.ClientID.getProfileGroupID(),
        getSystemSection(),
        getSettingsSection(),
        getProfileSection(),
        getExperimentsSection(),
      ]);

    return {
      type: PING_TYPE,
      id: Services.uuid.generateUUID().toString().slice(1, -1),
      creationDate: new Date().toISOString(),
      version: PING_FORMAT_VERSION,
      application: getApplicationSection(),
      payload,
      clientId,
      profileGroupId,
      environment: {
        build: getBuildSection(),
        partner: getPartnerSection(),
        system,
        settings,
        profile,
        experiments,
      },
    };
  },

  /**
   * Write a new uninstall ping to disk, replacing any ping from this
   * installation.
   *
   * @param {object} ping The ping returned by assemble().
   * @returns {Promise}
   */
  async save(ping) {
    await this.remove();

    let { directory: pingFile, file } = Policy.getUninstallPingPath(ping.id);
    pingFile.append(file);
    lazy.log.trace("save - writing", pingFile.path);
    await IOUtils.writeJSON(pingFile.path, ping, {
      mode: "overwrite",
      tmpPath: `${pingFile.path}.tmp`,
    });
  },

  /**
   * Remove all uninstall pings from this installation.
   *
   * @returns {Promise}
   */
  async remove() {
    let { directory, file } = Policy.getUninstallPingPath("*");
    let [prefix, suffix] = file.split("*");

    for (let path of await IOUtils.getChildren(directory.path)) {
      let filename = PathUtils.filename(path);
      if (!filename.startsWith(prefix) || !filename.endsWith(suffix)) {
        continue;
      }

      lazy.log.trace("remove - removing", path);
      try {
        await IOUtils.remove(path);
      } catch (e) {
        lazy.log.error("remove - error removing ping", e);
      }
    }
  },
};
