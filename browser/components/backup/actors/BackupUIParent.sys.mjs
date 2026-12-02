/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

const lazy = {};

ChromeUtils.defineESModuleGetters(lazy, {
  BackupService: "moz-src:///browser/components/backup/BackupService.sys.mjs",
  ERRORS: "chrome://browser/content/backup/backup-constants.mjs",
  E10SUtils: "resource://gre/modules/E10SUtils.sys.mjs",
});

ChromeUtils.defineLazyGetter(lazy, "logConsole", function () {
  return console.createInstance({
    logModule: "BackupUIParent",
    maxLogLevel: Services.prefs.getBoolPref("browser.backup.log", false)
      ? "Debug"
      : "Warn",
  });
});

const BACKUP_ERROR_CODE_PREF_NAME = "browser.backup.errorCode";

/**
 * A JSWindowActor that is responsible for marshalling information between
 * the BackupService singleton and any registered UI widgets that need to
 * represent data from that service.
 */
export class BackupUIParent extends JSWindowActorParent {
  /**
   * A reference to the BackupService singleton instance.
   *
   * @type {BackupService}
   */
  #bs;

  /**
   * Observer for "backup-service-status-updated" notifications.
   * We want each BackupUIParent actor instance to be notified separately and
   * to forward the state to its child.
   */
  #obs;

  /**
   * The folder picked in the turn on backup dialog. It is kept for as long as
   * this page is open, so that it is still shown across spotlight screens,
   * and is only saved as the backup location once scheduled backups are
   * enabled.
   *
   * @type {string|null}
   */
  #pendingParentDirPath = null;

  /**
   * Create a BackupUIParent instance. If a BackupUIParent is instantiated
   * before BrowserGlue has a chance to initialize the BackupService, this
   * constructor will cause it to initialize first.
   */
  constructor() {
    super();
    // We use init() rather than get(), since it's possible to load
    // about:preferences before the service has had a chance to init itself
    // via BrowserGlue.
    this.#bs = lazy.BackupService.init();

    // Define the observer function to capture our this.
    this.#obs = (_subject, topic) => {
      if (topic == "backup-service-status-updated") {
        this.sendState();
      }
    };
  }

  /**
   * Called once the BackupUIParent/BackupUIChild pair have been connected.
   */
  actorCreated() {
    this.#bs.addEventListener("BackupService:StateUpdate", this);
    Services.obs.addObserver(this.#obs, "backup-service-status-updated");
    // Note that loadEncryptionState is an async function.
    // This function is no-op if the encryption state was already loaded.
    this.#bs.loadEncryptionState();
  }

  /**
   * Called once the BackupUIParent/BackupUIChild pair have been disconnected.
   */
  didDestroy() {
    this.#bs.removeEventListener("BackupService:StateUpdate", this);
    Services.obs.removeObserver(this.#obs, "backup-service-status-updated");
  }

  /**
   * Handles events fired by the BackupService.
   *
   * @param {Event} event
   *   The event that the BackupService emitted.
   */
  handleEvent(event) {
    if (event.type == "BackupService:StateUpdate") {
      this.sendState();
    }
  }

  /**
   * Trigger a createBackup call.
   *
   * @param {...any} args
   *   Arguments to pass through to createBackup.
   * @returns {object} Result of the backup attempt.
   */
  async #triggerCreateBackup(...args) {
    try {
      await this.#bs.createBackup(...args);
      return { success: true };
    } catch (e) {
      lazy.logConsole.error(`Failed to retrigger backup`, e);
      return { success: false, errorCode: e.cause || lazy.ERRORS.UNKNOWN };
    }
  }

  #setPendingParentDirPath(path) {
    if (this.#pendingParentDirPath === path) {
      return;
    }
    this.#pendingParentDirPath = path;
    this.sendState();
  }

  /**
   * Returns the backup location set by an enterprise policy, if any. Policies
   * set it on the default branch, so it isn't affected by a user value left
   * behind while backups were off.
   *
   * @returns {string}
   */
  #getPolicyBackupDirPath() {
    return Services.prefs
      .getDefaultBranch("")
      .getStringPref(lazy.BackupService.BACKUP_DIR_PREF_NAME, "");
  }

  /**
   * Returns the backup location that turning on backups would use: the folder
   * picked on this page, or else the location set by an enterprise policy, or
   * else the default folder. A picked or default path is the folder that the
   * backups folder gets created in, while a policy path is the pref's value
   * as is.
   *
   * @param {object} [options]
   * @param {boolean} [options.includeDefault=true]
   *   Whether to fall back to the default folder. Looking it up can touch the
   *   disk, so callers that don't need it can skip it.
   * @returns {{source: "picked"|"policy"|"default", path: string}|null}
   */
  #getBackupLocationToUse({ includeDefault = true } = {}) {
    if (this.#pendingParentDirPath) {
      return { source: "picked", path: this.#pendingParentDirPath };
    }
    let policyPath = this.#getPolicyBackupDirPath();
    if (policyPath) {
      return { source: "policy", path: policyPath };
    }
    if (!includeDefault) {
      return null;
    }
    let defaultPath = lazy.BackupService.DEFAULT_PARENT_DIR_PATH;
    return defaultPath ? { source: "default", path: defaultPath } : null;
  }

  /**
   * Returns the location that the turn on backup dialog should show instead
   * of the default folder, which the dialog shows on its own.
   *
   * @returns {{path: string, label: string, iconURL: string}|null}
   */
  #getChosenBackupLocation() {
    let location = this.#getBackupLocationToUse({ includeDefault: false });
    if (!location) {
      return null;
    }
    let { path } = location;
    try {
      let label = PathUtils.filename(path);
      // A policy location may point at the backups folder itself, so show the
      // name of the folder it lives in, like for a picked folder.
      if (label == lazy.BackupService.BACKUP_DIR_NAME) {
        label = PathUtils.filename(PathUtils.parent(path));
      }
      return { path, label, iconURL: this.#bs.getIconFromFilePath(path) };
    } catch (e) {
      // This runs on every state update, so a malformed policy location must
      // not stop the backup UI from getting state.
      lazy.logConsole.error("Invalid backup location", path, e);
      return null;
    }
  }

  /**
   * Saves the location to pref from #getBackupLocationToUse when scheduled
   * backups are enabled.
   */
  async #saveBackupLocation() {
    let location = this.#getBackupLocationToUse();
    if (location?.source == "policy") {
      // Drop any location left behind while backups were off, so that the
      // location set by an enterprise policy is used. The policy already
      // wrote the pref, so setParentDirPath isn't needed.
      Services.prefs.clearUserPref(lazy.BackupService.BACKUP_DIR_PREF_NAME);
    } else if (location) {
      await this.#bs.setParentDirPath(location.path);
    }
  }

  /**
   * Returns the folder to check read access for before turning on backups,
   * based on #getBackupLocationToUse.
   *
   * @returns {Promise<string|undefined>}
   */
  async #getProbePath() {
    let location = this.#getBackupLocationToUse();
    if (location?.source != "policy") {
      return location?.path;
    }
    // A policy path is the backups folder itself. If it doesn't exist yet,
    // probe the folder it will be created in.
    try {
      return (await IOUtils.exists(location.path))
        ? location.path
        : PathUtils.parent(location.path);
    } catch (e) {
      lazy.logConsole.error("Invalid backup location", location.path, e);
      return undefined;
    }
  }

  /**
   * Handles messages sent by BackupUIChild.
   *
   * @param {ReceiveMessageArgument} message
   *   The message received from the BackupUIChild.
   * @returns {
   *   null |
   *   {success: boolean, errorCode: number} |
   *   {path: string, fileName: string, iconURL: string|null}
   * }
   *   Returns either a success object, a file details object, or null.
   */
  async receiveMessage(message) {
    let windowGlobal = this.manager;
    // The backup spotlights can be embedded in less privileged content pages, so let's
    // make sure that any messages from content are coming from the privileged
    // about content process type
    if (
      !windowGlobal ||
      (!windowGlobal.isInProcess &&
        windowGlobal.remoteType != lazy.E10SUtils.PRIVILEGEDABOUT_REMOTE_TYPE)
    ) {
      lazy.logConsole.debug(
        "BackupUIParent: received message from the wrong content process type."
      );
      return null;
    }

    if (message.name == "RequestState") {
      this.sendState();
    } else if (message.name == "TriggerCreateBackup") {
      return await this.#triggerCreateBackup({ reason: "manual" });
    } else if (message.name == "EnableScheduledBackups") {
      try {
        let { password, source } = message.data;

        // Persist the folder picked in the dialog, or the default backup
        // directory path if the user hasn't chosen one.
        await this.#saveBackupLocation();

        if (!this.#bs.state.backupDirPath) {
          lazy.logConsole.error(
            "No backup directory path set when enabling scheduled backups."
          );
          return {
            success: false,
            errorCode: lazy.ERRORS.UNKNOWN,
          };
        }

        if (password) {
          // If the user's previously created backups were already encrypted
          // with a password, their encryption settings are now reset to
          // accommodate the newly supplied password.
          if (await this.#bs.loadEncryptionState()) {
            await this.#bs.disableEncryption();
          }
          await this.#bs.enableEncryption(password);
          Glean.browserBackup.passwordAdded.record();
        }
        // Cleared without sending state, since the page may already be gone.
        // Enabling scheduled backups below sends a state update anyway.
        this.#pendingParentDirPath = null;
        this.#bs.setScheduledBackups(true, source);
      } catch (e) {
        lazy.logConsole.error(`Failed to enable scheduled backups`, e);
        return { success: false, errorCode: e.cause || lazy.ERRORS.UNKNOWN };
      }

      // Don't block the return on createBackup
      this.#triggerCreateBackup({ reason: "first" });
      return { success: true };
    } else if (message.name == "DisableScheduledBackups") {
      let { source } = message.data;
      await this.#bs.cleanupBackupFiles();
      this.#bs.setScheduledBackups(false, source);
      Services.prefs.clearUserPref(lazy.BackupService.BACKUP_DIR_PREF_NAME);
    } else if (message.name == "ShowFilepicker") {
      let { win, filter, existingBackupPath, alsoDeleteLastBackup, deferSave } =
        message.data;

      let fp = Cc["@mozilla.org/filepicker;1"].createInstance(Ci.nsIFilePicker);

      let mode = filter
        ? Ci.nsIFilePicker.modeOpen
        : Ci.nsIFilePicker.modeGetFolder;
      fp.init(win || this.browsingContext, "", mode);

      if (filter) {
        fp.appendFilters(Ci.nsIFilePicker[filter]);
      }

      if (existingBackupPath) {
        try {
          let parentPath = PathUtils.parent(existingBackupPath);
          if (await IOUtils.exists(parentPath)) {
            let dir = Cc["@mozilla.org/file/local;1"].createInstance(
              Ci.nsIFile
            );
            dir.initWithPath(parentPath);
            fp.displayDirectory = dir;
          }
        } catch (_) {
          // If the path isn't valid, don't bother setting the displayDirectory.
        }
      }

      let result = await new Promise(resolve => fp.open(resolve));

      if (result === Ci.nsIFilePicker.returnCancel) {
        return null;
      }

      let path = fp.file.path;
      let iconURL = this.#bs.getIconFromFilePath(path);
      let filename = PathUtils.filename(path);

      if (filter) {
        // Strictly update path picked from the file picker. No other message actions
        // should be able to set the backup file to restore path.
        this.#bs.setBackupFileToRestore(path);
      } else if (deferSave) {
        this.#setPendingParentDirPath(path);
      } else {
        if (alsoDeleteLastBackup) {
          try {
            await this.#bs.deleteLastBackup();
          } catch (e) {
            lazy.logConsole.error(
              "Error deleting last backup while editing the backup location.",
              e
            );
          }
        }
        await this.#bs.setParentDirPath(path);
      }

      return {
        path,
        filename,
        iconURL,
      };
    } else if (message.name == "GetBackupFileInfo") {
      let backupFile = this.#bs.state.backupFileToRestore;
      if (backupFile) {
        try {
          await this.#bs.loadBackupFileInfo(backupFile);
        } catch (e) {
          /**
           * TODO: (Bug 1905156) display a localized version of error in the restore dialog.
           */
        }
      }
    } else if (message.name == "FindBackupsInWellKnownLocations") {
      let { source } = message.data;
      await this.#bs.findBackupsInWellKnownLocations({
        source,
      });
    } else if (message.name == "ProbeDefaultBackupDir") {
      let readAccessGranted = await this.#bs.probeDefaultDirAccess(
        await this.#getProbePath()
      );
      return { readAccessGranted };
    } else if (message.name == "PrepareRestoreDialog") {
      let { source } = message.data;
      let result = await this.#bs.findBackupsInWellKnownLocations({
        source,
      });
      return result;
    } else if (message.name == "RestoreFromBackupChooseFile") {
      const window = this.browsingContext.topChromeWindow;
      this.#bs.filePickerForRestore(window);
    } else if (message.name == "RestoreFromBackupFile") {
      let { backupPassword, restoreType, source } = message.data;
      let backupFile = this.#bs.state.backupFileToRestore;
      if (!backupFile) {
        lazy.logConsole.error("No backup file to restore from in state.");
        return { success: false, errorCode: lazy.ERRORS.UNKNOWN };
      }
      try {
        await this.#bs.recoverFromBackupArchive(
          backupFile,
          backupPassword,
          true /* shouldLaunchOrQuit */,
          undefined,
          undefined,
          restoreType === "replace" /* replaceCurrentProfile */,
          source
        );
      } catch (e) {
        lazy.logConsole.error(`Failed to restore file: ${backupFile}`, e);
        this.#bs.setRecoveryError(e.cause || lazy.ERRORS.UNKNOWN);
        return { success: false, errorCode: e.cause || lazy.ERRORS.UNKNOWN };
      }
      return { success: true };
    } else if (message.name == "EnableEncryption") {
      try {
        let wasEncrypted = this.#bs.state.encryptionEnabled;
        await this.#bs.enableEncryption(message.data.password);
        if (wasEncrypted) {
          Glean.browserBackup.passwordChanged.record();
        } else {
          Glean.browserBackup.passwordAdded.record();
        }
      } catch (e) {
        lazy.logConsole.error(`Failed to enable encryption`, e);
        return { success: false, errorCode: e.cause || lazy.ERRORS.UNKNOWN };
      }

      return await this.#triggerCreateBackup({ reason: "encryption" });
    } else if (message.name == "DisableEncryption") {
      try {
        await this.#bs.disableEncryption();
        Glean.browserBackup.passwordRemoved.record();
      } catch (e) {
        lazy.logConsole.error(`Failed to disable encryption`, e);
        return { success: false, errorCode: e.cause || lazy.ERRORS.UNKNOWN };
      }

      return await this.#triggerCreateBackup({ reason: "encryption" });
    } else if (message.name == "ShowBackupLocation") {
      this.#bs.showBackupLocation();
    } else if (message.name == "QuitCurrentProfile") {
      // Notify windows that a quit has been requested.
      let cancelQuit = Cc["@mozilla.org/supports-PRBool;1"].createInstance(
        Ci.nsISupportsPRBool
      );
      Services.obs.notifyObservers(cancelQuit, "quit-application-requested");
      if (cancelQuit.data) {
        // Something blocked our attempt to quit.
        return null;
      }

      try {
        Services.startup.quit(Services.startup.eAttemptQuit);
      } catch (e) {
        // let's silently resolve this error
        lazy.logConsole.error(
          `There was a problem while quitting the current profile: `,
          e
        );
      }
    } else if (message.name == "ClearPendingBackupLocation") {
      this.#setPendingParentDirPath(null);
    } else if (message.name == "ErrorBarDismissed") {
      Services.prefs.setIntPref(BACKUP_ERROR_CODE_PREF_NAME, lazy.ERRORS.NONE);
    }

    return null;
  }

  /**
   * Sends the StateUpdate message to the BackupUIChild, along with the most
   * recent state object from BackupService and the backup location chosen on
   * this page.
   */
  sendState() {
    this.sendAsyncMessage("StateUpdate", {
      state: {
        ...this.#bs.state,
        chosenBackupLocation: this.#getChosenBackupLocation(),
      },
    });
  }
}
