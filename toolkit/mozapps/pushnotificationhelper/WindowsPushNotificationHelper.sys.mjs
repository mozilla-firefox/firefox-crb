/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

const BINARY_NAME = "notification-helper.exe";

const lazy = {};

ChromeUtils.defineESModuleGetters(lazy, {
  PushNotificationHelperRegistry:
    "resource://gre/modules/PushNotificationHelperRegistry.sys.mjs",
  WindowsLaunchOnLogin:
    "resource://gre/modules/launchonlogin/WindowsLaunchOnLogin.sys.mjs",
});

// Windows does not run a Run value longer than this many characters.
const MAX_RUN_COMMAND_LENGTH = 260;

ChromeUtils.defineLazyGetter(lazy, "log", () =>
  console.createInstance({
    maxLogLevel: "Error",
    maxLogLevelPref: "app.backgroundNotifications.helper.loglevel",
    logModule: "PushNotificationHelper",
  })
);

/**
 * Launches the helper.
 *
 * @param {string[]} args - full argument list for the helper.
 * @returns {boolean} whether the helper was launched.
 */
function launch(args) {
  const exe = Services.dirsvc.get("GreBinD", Ci.nsIFile);
  exe.append(BINARY_NAME);

  const process = createProcess(exe);
  if (!process) {
    return false;
  }

  process.runw(false, args, args.length);

  return true;
}

/**
 * Prepares to run the helper at `exe`.
 *
 * @param {nsIFile} exe - Helper executable.
 * @returns {nsIProcess|null} The process, or null when the helper is missing.
 */
function createProcess(exe) {
  if (!exe.exists()) {
    lazy.log.error(`${exe.path} is not installed`);
    return null;
  }

  const process = Cc["@mozilla.org/process/util;1"].createInstance(
    Ci.nsIProcess
  );

  process.init(exe);
  process.startHidden = true;
  process.noShell = true;

  return process;
}

/**
 * Runs the helper of the install at `installDir` and waits for it to exit.
 *
 * @param {string} installDir - Install directory holding the helper.
 * @param {string[]} args - Full argument list for the helper.
 * @returns {Promise<boolean>} Whether the helper ran and exited.
 */
function launchAndWait(installDir, args) {
  const exe = Cc["@mozilla.org/file/local;1"].createInstance(Ci.nsIFile);
  exe.initWithPath(installDir);
  exe.append(BINARY_NAME);

  const process = createProcess(exe);
  if (!process) {
    return Promise.resolve(false);
  }

  return new Promise(resolve => {
    process.runwAsync(args, args.length, {
      observe(subject, topic) {
        resolve(topic == "process-finished");
      },
    });
  });
}

/**
 * Windows implementation of the push notification helper. Whether a helper
 * should be running is decided by PushNotificationHelper.sys.mjs; this module
 * only knows how to act on that decision.
 */
export const WindowsPushNotificationHelper = {
  get installDir() {
    return Services.dirsvc.get("GreBinD", Ci.nsIFile).path;
  },

  get profileDir() {
    return Services.dirsvc.get("ProfD", Ci.nsIFile).path;
  },

  /**
   * Names the profile a helper serves. A helper is per profile, so this is the
   * whole of its identity.
   *
   * @returns {string[]} arguments naming the profile.
   */
  get profileArgs() {
    return ["--profile", this.profileDir];
  },

  /**
   * Starts the push notification helper for the current running profile and
   * records it in the registry.
   */
  start() {
    if (launch(this.profileArgs)) {
      lazy.PushNotificationHelperRegistry.add(this.installDir, this.profileDir);
      this.addStartupEntry().catch(e =>
        lazy.log.error("Failed to add the startup entry", e)
      );
    }
    lazy.PushNotificationHelperRegistry.prune(this.installDir);
  },

  /**
   * Asks this profile's helper to exit, including one left behind by an
   * earlier Firefox session, and removes it from the registry. Does nothing
   * when no helper was recorded, so a profile that never had one does not
   * launch a --stop process on every startup. After stopping a recorded helper,
   * removes the startup entry if no other helper of this install is recorded.
   */
  stop() {
    const recorded = lazy.PushNotificationHelperRegistry.has(
      this.installDir,
      this.profileDir
    );
    if (recorded) {
      launch(["--stop", ...this.profileArgs]);
      lazy.PushNotificationHelperRegistry.remove(
        this.installDir,
        this.profileDir
      );
    }
    lazy.PushNotificationHelperRegistry.prune(this.installDir);
    if (recorded) {
      this.removeStartupEntryIfUnused();
    }
  },

  /**
   * Makes Windows run the helper with --start at login, which starts a
   * helper for every profile recorded for this install. Does nothing on MSIX
   * installs, which cannot write a Run value, or when the user turned the
   * entry off in Windows Startup Apps. When policy disables launch on login,
   * removes the entry instead, so one written before the policy was set does
   * not keep running.
   *
   * @returns {Promise<boolean>} whether the entry was written.
   */
  async addStartupEntry() {
    if (Services.sysinfo.getProperty("hasWinPackageId")) {
      return false;
    }
    if (Services.policies && !Services.policies.isAllowed("launchOnLogin")) {
      await this.removeStartupEntry();
      return false;
    }

    const exe = Services.dirsvc.get("GreBinD", Ci.nsIFile);
    exe.append(BINARY_NAME);
    const command =
      lazy.WindowsLaunchOnLogin.quoteString(exe.path) + " --start";
    if (command.length > MAX_RUN_COMMAND_LENGTH) {
      lazy.log.error(`The startup command is too long: ${command.length}`);
      return false;
    }

    return lazy.WindowsLaunchOnLogin.writeRunValue(
      lazy.WindowsLaunchOnLogin.getPushNotificationHelperRegistryName(),
      command
    );
  },

  /**
   * Removes the startup entry, unless the user turned it off in Windows
   * Startup Apps.
   *
   * @returns {Promise<boolean>} whether the entry is gone.
   */
  async removeStartupEntry() {
    if (Services.sysinfo.getProperty("hasWinPackageId")) {
      return false;
    }
    return lazy.WindowsLaunchOnLogin.removeRunValue(
      lazy.WindowsLaunchOnLogin.getPushNotificationHelperRegistryName()
    );
  },

  /**
   * Removes the startup entry once no helper of this install is recorded.
   * Never rejects: a failure is logged.
   *
   * @returns {Promise<boolean>} whether the entry was removed.
   */
  async removeStartupEntryIfUnused() {
    if (lazy.PushNotificationHelperRegistry.hasAnyForInstall(this.installDir)) {
      return false;
    }
    try {
      return await this.removeStartupEntry();
    } catch (e) {
      lazy.log.error("Failed to remove the startup entry", e);
      return false;
    }
  },

  /**
   * Stops all helpers for a profile, from any installation, and removes them
   * from the registry.
   *
   * Intended for a profile that is about to be removed, so this must run before
   * any of its files are deleted.
   *
   * A helper is found using the profile's path, which can no longer be resolved
   * once the directory is deleted.
   *
   * @param {string} profileDir - Profile directory.
   */
  async stopForProfile(profileDir) {
    const installDirs =
      lazy.PushNotificationHelperRegistry.getInstallDirsForProfile(profileDir);

    for (const installDir of installDirs) {
      try {
        await launchAndWait(installDir, ["--stop", "--profile", profileDir]);
      } catch (e) {
        lazy.log.error("Failed to stop the helper", e);
      }
      lazy.PushNotificationHelperRegistry.remove(installDir, profileDir);
    }
    await this.removeStartupEntryIfUnused();
  },
};
