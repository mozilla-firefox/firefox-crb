/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

/** @import { RemoteSettingsClient } from "resource://services-settings/RemoteSettingsClient.sys.mjs" */
/** @import { RemoteSettingsSyncErrorReason } from "./Telemetry.sys.mjs" */

import { XPCOMUtils } from "resource://gre/modules/XPCOMUtils.sys.mjs";

const lazy = XPCOMUtils.declareLazy({
  _ExperimentFeature: "resource://nimbus/ExperimentAPI.sys.mjs",
  ASRouterTargeting:
    // eslint-disable-next-line mozilla/no-browser-refs-in-toolkit
    "resource:///modules/asrouter/ASRouterTargeting.sys.mjs",
  AsyncShutdown: "resource://gre/modules/AsyncShutdown.sys.mjs",
  ExperimentAPI: "resource://nimbus/ExperimentAPI.sys.mjs",
  JsonSchema: "resource://gre/modules/JsonSchema.sys.mjs",
  NimbusEnrollments: "resource://nimbus/lib/Enrollments.sys.mjs",
  NimbusFeatures: "resource://nimbus/ExperimentAPI.sys.mjs",
  NimbusTelemetry: "resource://nimbus/lib/Telemetry.sys.mjs",
  RemoteSettings: "resource://services-settings/remote-settings.sys.mjs",
  RemoteSettingsClient:
    "resource://services-settings/RemoteSettingsClient.sys.mjs",
  TargetingContext: "resource://messaging-system/targeting/Targeting.sys.mjs",
  recordTargetingContext:
    "resource://nimbus/lib/TargetingContextRecorder.sys.mjs",

  log: () => {
    const { Logger } = ChromeUtils.importESModule(
      "resource://messaging-system/lib/Logger.sys.mjs"
    );
    return new Logger("RSLoader");
  },

  timerManager: {
    service: "@mozilla.org/updates/timer-manager;1",
    iid: Ci.nsIUpdateTimerManager,
  },

  COLLECTION_ID: {
    pref: "messaging-system.rsexperimentloader.collection_id",
    default: "nimbus-desktop-experiments",
  },

  NIMBUS_DEBUG: {
    pref: "nimbus.debug",
    default: false,
  },

  APP_ID: {
    pref: "nimbus.appId",
    default: "firefox-desktop",
  },

  TARGETING_CONTEXT_TELEMETRY_ENABLED: {
    pref: "nimbus.telemetry.targetingContextEnabled",
  },
});

const TIMER_NAME = "rs-experiment-loader-timer";
const TIMER_LAST_UPDATE_PREF = `app.update.lastUpdateTime.${TIMER_NAME}`;
const RUN_INTERVAL_PREF = "app.normandy.run_interval_seconds";
const NIMBUS_DEBUG_PREF = "nimbus.debug";
const NIMBUS_VALIDATION_PREF = "nimbus.validation.enabled";

const SECURE_COLLECTION_ID = "nimbus-secure-experiments";

const IS_MAIN_PROCESS =
  Services.appinfo.processType === Services.appinfo.PROCESS_TYPE_DEFAULT;

// IMPORTANT: This list of feature IDs will *only* be accepted if they come from
// the secure collection (nimbus-secure-experiments).
//
// All new features to this list *must* be added to the corresponding list in
// Experimenter:
// https://github.com/mozilla/experimenter/blob/cca860ba06f07874800423bed616b9f51166d9e0/experimenter/experimenter/experiments/constants.py#L280-L283
const SECURE_FEATURE_IDS = new Set([
  "prefFlips",
  "newtabTrainhopAddonDeployment",
]);

const CollectionKind = Object.freeze({
  EXPERIMENTS: "experiments",
  SECURE: "secureExperiments",
});

/** @typedef {typeof CollectionKind[keyof typeof CollectionKind]} CollectionKind */

const RS_COLLECTION_OPTIONS = Object.freeze({
  [CollectionKind.EXPERIMENTS]: {
    // None of these features can be present to accept an experiment from the
    // experiments collection.
    disallowedFeatureIds: SECURE_FEATURE_IDS,
  },

  [CollectionKind.SECURE]: {
    // One of these features *must* be present to accept an experiment from the
    // secure experiments collection.
    requiredFeatureIds: SECURE_FEATURE_IDS,
  },
});

const SCHEMAS = {
  get NimbusExperiment() {
    return fetch("resource://nimbus/schemas/NimbusExperiment.schema.json", {
      credentials: "omit",
    }).then(rsp => rsp.json());
  },
};

export const MatchStatus = Object.freeze({
  ENROLLMENT_PAUSED: "ENROLLMENT_PAUSED",
  NOT_SEEN: "NOT_SEEN",
  NO_MATCH: "NO_MATCH",
  TARGETING_ONLY: "TARGETING_ONLY",
  TARGETING_AND_BUCKETING: "TARGETING_AND_BUCKETING",
  UNENROLLED_IN_ANOTHER_PROFILE: "UNENROLLED_IN_ANOTHER_PROFILE",
  DISABLED: "DISABLED",
});

const DeliveryKind = Object.freeze({
  FIREFOX_LABS_OPT_IN: "firefox-labs-opt-in",
  ROLLOUT: "rollout",
  STUDY: "study",
});

/** @typedef {typeof DeliveryKind[keyof typeof DeliveryKind]} DeliveryKind */

const UpdateResult = Object.freeze({
  /**
   * The update was cancelled.
   *
   * This is caused by the RemoteSettingsExperimentLoader being disabled or
   * shutdown having started.
   */
  CANCELLED: "cancelled",

  /**
   * The update completed successfully.
   */
  ENROLLMENTS_UPDATED: "enrollments-updated",

  /**
   * An error ocurred during the actual update.
   *
   * Recipes
   */
  UPDATE_ERROR: "update-error",
});

/** @typedef {typeof UpdateResult[keyof typeof UpdateResult]} UpdateResult */

/**
 * @returns {DeliveryKind}
 */
function getDeliveryKind(recipe) {
  if (recipe.isFirefoxLabsOptIn) {
    return DeliveryKind.FIREFOX_LABS_OPT_IN;
  }

  if (recipe.isRollout) {
    return DeliveryKind.ROLLOUT;
  }

  return DeliveryKind.STUDY;
}

export const CheckRecipeResult = {
  Ok(status) {
    return {
      ok: true,
      status,
    };
  },

  InvalidRecipe() {
    return {
      ok: false,
      reason: lazy.NimbusTelemetry.ValidationFailureReason.INVALID_RECIPE,
    };
  },

  InvalidBranches(branchSlugs) {
    return {
      ok: false,
      reason: lazy.NimbusTelemetry.ValidationFailureReason.INVALID_BRANCH,
      branchSlugs,
    };
  },

  InvalidFeatures(featureIds) {
    return {
      ok: false,
      reason: lazy.NimbusTelemetry.ValidationFailureReason.INVALID_FEATURE,
      featureIds,
    };
  },

  MissingL10nEntry(locale, missingL10nIds) {
    return {
      ok: false,
      reason: lazy.NimbusTelemetry.ValidationFailureReason.L10N_MISSING_ENTRY,
      locale,
      missingL10nIds,
    };
  },

  MissingLocale(locale) {
    return {
      ok: false,
      reason: lazy.NimbusTelemetry.ValidationFailureReason.L10N_MISSING_LOCALE,
      locale,
    };
  },

  UnsupportedFeatures(featureIds) {
    return {
      ok: false,
      reason: lazy.NimbusTelemetry.ValidationFailureReason.UNSUPPORTED_FEATURES,
      featureIds,
    };
  },
};

/**
 * @typedef {object} RecipeCollection
 * @property {string} collectionName
 * @property {object[]} recipes
 * @property {number} lastModified
 */

export class RemoteSettingsExperimentLoader {
  static UpdateResult = UpdateResult;

  /**
   * A shutdown blocker that will try to ensure that any ongoing update will
   * finish.
   *
   * This will always be non-null if the RemoteSettingsExperimentLoader is
   * enabled.
   *
   * @type {(() => Promise<void>) | null}
   */
  #shutdownBlocker = null;

  /**
   * An AbortController that will be signalled when shutdown is confirmed.
   */
  #abortController = new AbortController();

  /**
   * Whether the updater has updated at least once since it was last enabled.
   *
   * This does not track whether an update was successful. Failed updates will
   * still set this property to `true`.
   *
   * Disabling the loader will reset this property to `false`.
   */
  #hasUpdatedOnce = false;

  /**
   * A deferred whose promise will resolve upon completion of the first update.
   *
   * Disabling the loader will reset this property with a new deferred.
   *
   * @type {PromiseWithResolvers<void>}
   */
  #firstUpdateCompleted = Promise.withResolvers();

  /**
   * Callbacks triggered when Remote Settings syncs our collections.
   *
   * @type {Record<CollectionKind, () => Promise<void>> | null}
   */
  #remoteSettingsSyncHandlers = null;

  get LOCK_ID() {
    return "remote-settings-experiment-loader:update";
  }

  get SOURCE() {
    return lazy.NimbusTelemetry.EnrollmentSource.RS_LOADER;
  }

  /**
   * Whether update on sync should be enabled according to our feature value.
   *
   * This does not indicate whether update on sync is enabled: update-on-sync is
   * only changed at the end of an update.
   *
   * @see {@link updateOnSyncEnabled}
   *
   * @returns {boolean}
   */
  get shouldUpdateOnSync() {
    return (
      this._enabled &&
      (lazy.NimbusFeatures.nimbusExperimentLoader.getVariable("updateOnSync") ??
        false)
    );
  }

  /**
   * Whether update-on-sync is enabled.
   *
   * @returns {boolean}
   */
  get updateOnSyncEnabled() {
    return this.#remoteSettingsSyncHandlers !== null;
  }

  constructor(manager) {
    this.manager = manager;

    /**
     * Is the RemoteSettingsExperimentLoader enabled?
     *
     * @type {boolean}
     */
    this._enabled = false;

    /** @type {Record<CollectionKind, RemoteSettingsClient>} */
    this.remoteSettingsClients = XPCOMUtils.declareLazy({
      [CollectionKind.EXPERIMENTS]: () =>
        lazy.RemoteSettings(lazy.COLLECTION_ID),
      [CollectionKind.SECURE]: () => lazy.RemoteSettings(SECURE_COLLECTION_ID),
    });

    XPCOMUtils.defineLazyPreferenceGetter(
      this,
      "intervalInSeconds",
      RUN_INTERVAL_PREF,
      21600,
      () => this.setTimer()
    );

    XPCOMUtils.defineLazyPreferenceGetter(
      this,
      "validationEnabled",
      NIMBUS_VALIDATION_PREF,
      true
    );
  }

  /**
   * Initialize the loader, updating recipes from Remote Settings.
   *
   * @param {object} options            additional options.
   * @param {bool}   options.forceSync  force Remote Settings to sync recipe collection
   *                                    before updating recipes; throw if sync fails.
   * @return {Promise}                  which resolves after initialization and recipes
   *                                    are updated.
   */
  async enable({ forceSync = false } = {}) {
    if (!IS_MAIN_PROCESS) {
      throw new Error(
        "RemoteSettingsExperimentLoader.enable() can only be called from the main process"
      );
    }

    if (!this._enabled) {
      if (!lazy.ExperimentAPI.enabled) {
        lazy.log.debug(
          "Not enabling RemoteSettingsExperimentLoader: Nimbus disabled"
        );
        return;
      }

      if (
        Services.startup.isInOrBeyondShutdownPhase(
          Ci.nsIAppStartup.SHUTDOWN_PHASE_APPSHUTDOWNCONFIRMED
        )
      ) {
        lazy.log.debug(
          "Not enabling RemoteSettingsExperimentLoader: shutting down"
        );
        return;
      }

      this.#shutdownBlocker = async () => {
        this.#abortController.abort();
        // Acquire the update lock and disable the loader while we hold it.
        //
        // We intentionally do *not* use withUpdateLock here because it throws
        // during shutdown.
        await locks.request(this.LOCK_ID, () => this.disable());
      };

      lazy.AsyncShutdown.appShutdownConfirmed.addBlocker(
        "RemoteSettingsExperimentLoader: disabling",
        this.#shutdownBlocker
      );

      this._enabled = true;

      // The timer must be set *after* we are enabled, otherwise it is a no-op.
      this.setTimer();
    }

    await this.updateRecipes("enabled", { forceSync });
  }

  disable() {
    if (!this._enabled) {
      return;
    }

    if (this.#remoteSettingsSyncHandlers) {
      this.#disableUpdateOnSync();
    }

    lazy.AsyncShutdown.appShutdownConfirmed.removeBlocker(
      this.#shutdownBlocker
    );
    this.#shutdownBlocker = null;

    lazy.timerManager.unregisterTimer(TIMER_NAME);
    this._enabled = false;
    this.#hasUpdatedOnce = false;
    this.#firstUpdateCompleted = Promise.withResolvers();
  }

  #toggleUpdateOnSync() {
    if (this.shouldUpdateOnSync && !this.updateOnSyncEnabled) {
      this.#remoteSettingsSyncHandlers = {
        [CollectionKind.EXPERIMENTS]: () =>
          this.#handleRemoteSettingsSync(CollectionKind.EXPERIMENTS),
        [CollectionKind.SECURE]: () =>
          this.#handleRemoteSettingsSync(CollectionKind.SECURE),
      };
      this.remoteSettingsClients[CollectionKind.EXPERIMENTS].on(
        "sync",
        this.#remoteSettingsSyncHandlers[CollectionKind.EXPERIMENTS]
      );
      this.remoteSettingsClients[CollectionKind.SECURE].on(
        "sync",
        this.#remoteSettingsSyncHandlers[CollectionKind.SECURE]
      );
    } else if (!this.shouldUpdateOnSync && this.updateOnSyncEnabled) {
      this.#disableUpdateOnSync();
    }
  }

  #disableUpdateOnSync() {
    if (this.#remoteSettingsSyncHandlers) {
      this.remoteSettingsClients[CollectionKind.EXPERIMENTS].off(
        "sync",
        this.#remoteSettingsSyncHandlers[CollectionKind.EXPERIMENTS]
      );
      this.remoteSettingsClients[CollectionKind.SECURE].off(
        "sync",
        this.#remoteSettingsSyncHandlers[CollectionKind.SECURE]
      );
      this.#remoteSettingsSyncHandlers = null;
    }
  }

  /**
   * @param {CollectionKind} collectionKind
   */
  async #handleRemoteSettingsSync(collectionKind) {
    try {
      await this.updateRecipes(`sync:${collectionKind}`);
    } catch (e) {
      // We intentionally do not propagate the error upwards so as not to
      // trigger an error in the RemoteSettingsClient.
      lazy.log.error("Update failed after Remote Settings Sync:", e);
    }
  }

  /**
   * Run a function while holding the update lock.
   *
   * This will prevent recipe updates from starting until after the callback finishes.
   *
   * @template T
   * @template {() => T} F
   *
   * @param {F} fn
   * The callback to call
   *
   * @param {LockOptions} options
   * Options to pass to the WebLocks request API.
   *
   * @returns {Promise<T>}
   * The return value of `fn`.
   *
   * @throws {AbortError}
   * If the provided signal exists and was aborted.
   *
   * @throws {ShutdownStartedError}
   * If shutdown begins before the lock is acquired.
   *
   * @throws
   * Any exception thrown by `fn`.
   */
  async withUpdateLock(fn, options = {}) {
    try {
      return await locks.request(
        this.LOCK_ID,
        {
          ...options,
          signal: options.signal
            ? AbortSignal.any([options.signal, this.#abortController.signal])
            : this.#abortController.signal,
        },
        fn
      );
    } catch (e) {
      if (
        DOMException.isInstance(e) &&
        e.name === "AbortError" &&
        Services.startup.isInOrBeyondShutdownPhase(
          Ci.nsIAppStartup.SHUTDOWN_PHASE_APPSHUTDOWNCONFIRMED
        )
      ) {
        throw new ShutdownStartedError();
      }

      throw e;
    }
  }

  /**
   * Get all recipes from remote settings and update enrollments.
   *
   * Updates will be aborted if the `RemoteSettingsExperimentLoader` is disabled
   * or if we have already entered shutdown.
   *
   * Concurrent updates are prevented via the use of {@link withUpdateLock}.
   * Acquiring the lock will prevent updates from running while the lock is held.
   * Once the lock is released, the next queued update will occur.
   *
   * @param {string} trigger
   * The name of the event that triggered the update.
   *
   * @param {object} options
   * Additional options. See `#updateImpl` docs for available options.
   *
   * @returns {Promise<UpdateResult>}
   * The result of the update.
   */
  async updateRecipes(trigger, options) {
    /** @type {UpdateResult} */
    let updateResult = UpdateResult.CANCELLED;

    // Prevent an update from starting if we're shutting down as it might not
    // complete in time and could result in partial state written to the
    // database or inconsistency between pref state and database state.
    if (
      !this._enabled ||
      Services.startup.isInOrBeyondShutdownPhase(
        Ci.nsIAppStartup.SHUTDOWN_PHASE_APPSHUTDOWNCONFIRMED
      )
    ) {
      return updateResult;
    }

    try {
      updateResult = await this.withUpdateLock(() =>
        this.#updateImpl(trigger, options)
      );
    } catch (e) {
      let error;
      if (DOMException.isInstance(e)) {
        error = `DOMException:${e.name}`;
      } else if (e instanceof Ci.nsIException) {
        error = ChromeUtils.getXPCOMErrorName(e.result);
      } else if (Error.isError(e)) {
        try {
          error = e.constructor.name;
        } catch {}
      }

      if (!error) {
        error = "(unknown)";
      }

      Glean.nimbusEvents.updateError.record({
        error,
        trigger,
        during_shutdown: Services.startup.isInOrBeyondShutdownPhase(
          Ci.nsIAppStartup.SHUTDOWN_PHASE_APPSHUTDOWNCONFIRMED
        ),
      });

      throw e;
    } finally {
      this.#hasUpdatedOnce = true;
      this.#firstUpdateCompleted.resolve();

      // Unconditionally mark the first update as complete, regardless whether
      // it was successful or not.
      //
      // This pref is only ever false during first startup so that we can use it
      // to target first run experiments outside the Windows isFirstStartup
      // case.
      //
      // If the update fails for any reason, it will no longer be a first
      // startup scenario and we won't want to enroll users in first-run
      // experiments on a subsequent update.
      Services.prefs.setBoolPref("nimbus.firstUpdateComplete", true);

      // We intentionally do not register a feature listener so that the update
      // behaviour does not change during an update.
      this.#toggleUpdateOnSync();
    }

    if (updateResult !== UpdateResult.CANCELLED) {
      this.recordIsReady();

      // We send the notification for this topic *outside* the update lock in
      // order to not hold it while we're not actively updating. Observers can
      // re-acquire the lock if they need it.
      if (updateResult === UpdateResult.ENROLLMENTS_UPDATED) {
        Services.obs.notifyObservers(null, "nimbus:enrollments-updated");
      }
    }

    return updateResult;
  }

  /**
   * Get all recipes from Remote Settings and update enrollments.
   *
   * @param {string} trigger
   * The name of the event that triggered the update.
   *
   * @param {object} options
   *
   * @param {boolean} options.forceSync
   * Force a Remote Settings client to sync records before updating.
   * Otherwise locally cached records will be used unless the Remote Settings
   * client determines it should update during this request.
   *
   * @param {Set<string> | undefined} options.onlyFeatureIds
   * Only consider experiments that contain one of the given feature IDs when
   * updating.
   *
   * Existing enrollments will only be affected if their feature IDs
   * are in this set.
   *
   * @returns {Promise<UpdateResult>}
   */
  async #updateImpl(
    trigger,
    { forceSync = false, onlyFeatureIds = undefined } = {}
  ) {
    if (
      !this._enabled ||
      Services.startup.isInOrBeyondShutdownPhase(
        Ci.nsIAppStartup.SHUTDOWN_PHASE_APPSHUTDOWNCONFIRMED
      )
    ) {
      // The RemoteSettingsExperimentLoader was disabled between when we called
      // updateRecipes() and when we acquired the update lock. We are probably
      // in shutdown. Regardless, the update should be aborted.
      //
      // Otherwise, if we haven't been disabled yet but we *are* in shutdown, we should
      // also abort this update.
      return UpdateResult.CANCELLED;
    }

    lazy.log.debug(`Updating recipes with trigger "${trigger ?? ""}"`);

    this.manager._clearOptIns(this.SOURCE, { onlyFeatureIds });

    // The targeting context metrics do not work in artifact builds.
    // See-also: https://bugzilla.mozilla.org/show_bug.cgi?id=1936317
    // See-also: https://bugzilla.mozilla.org/show_bug.cgi?id=1936319
    if (lazy.TARGETING_CONTEXT_TELEMETRY_ENABLED) {
      // Some targeting context attributes end up doing IO (e.g., places
      // queries).
      //
      // Prevent waiting for disk IO causing a shutdown crash.
      await this.#raceShutdown(() => lazy.recordTargetingContext());
    }

    let allRecipes = null;

    try {
      // Since this method is async, the enabled pref could change between await
      // points. We don't want to half validate experiments, so we cache this to
      // keep it consistent throughout updating.
      const validationEnabled = this.validationEnabled;

      let recipeValidator;

      if (validationEnabled) {
        recipeValidator = new lazy.JsonSchema.Validator(
          await SCHEMAS.NimbusExperiment
        );
      }

      try {
        allRecipes = await this.getRecipesFromAllCollections({
          forceSync,
          trigger,
          onlyFeatureIds,
        });
      } catch (e) {
        if (e instanceof ShutdownStartedError) {
          // Re-throw this error so that we correctly abort the update.
          throw e;
        }

        lazy.log.debug("Failed to update", e);
      }

      if (allRecipes !== null) {
        // We are about to attempt to do disk IO. We have not yet made any
        // irreversible changes, so we can attempt to abort the update if shutdown
        // has begun.
        let unenrolledExperimentSlugs = undefined;
        if (lazy.NimbusEnrollments.persistenceEnabled) {
          unenrolledExperimentSlugs = await this.#raceShutdown(() =>
            lazy.NimbusEnrollments.loadUnenrolledExperimentSlugsFromOtherProfiles()
          );
        } else {
          this.#throwDuringShutdown();
        }

        const enrollmentsCtx = new EnrollmentsContext(
          this.manager,
          recipeValidator,
          {
            validationEnabled,
            labsEnabled: lazy.ExperimentAPI.labsEnabled,
            rolloutsEnabled: lazy.ExperimentAPI.rolloutsEnabled,
            studiesEnabled: lazy.ExperimentAPI.studiesEnabled,
            shouldCheckTargeting: true,
            unenrolledExperimentSlugs,
          }
        );

        const { existingEnrollments, recipes } = this._partitionRecipes(
          allRecipes,
          { onlyFeatureIds }
        );

        // This is the last possible moment we can abort without making any
        // irreversible state changes that require disk IO to persist.
        this.#throwDuringShutdown("before-process-enrollments");

        for (const { enrollment, recipe } of existingEnrollments) {
          const result = recipe
            ? await enrollmentsCtx.checkRecipe(recipe)
            : CheckRecipeResult.Ok(MatchStatus.NOT_SEEN);

          await this.manager.updateEnrollment(
            enrollment,
            recipe,
            this.SOURCE,
            result
          );
        }

        for (const recipe of recipes) {
          const result = await enrollmentsCtx.checkRecipe(recipe);
          await this.manager.onRecipe(recipe, this.SOURCE, result);
        }

        lazy.log.debug(`${enrollmentsCtx.matches} recipes matched.`);
      }

      if (trigger !== "timer") {
        const lastUpdateTime = Math.round(Date.now() / 1000);
        Services.prefs.setIntPref(TIMER_LAST_UPDATE_PREF, lastUpdateTime);
      }
    } finally {
      // Submit targeting context ping after all enrollment status events should be generated
      GleanPings.nimbusTargetingContext.submit();
    }

    return allRecipes !== null
      ? UpdateResult.ENROLLMENTS_UPDATED
      : UpdateResult.UPDATE_ERROR;
  }

  /**
   * Return the recipes from all collections.
   *
   * The recipes will be filtered based on the allowed and disallowed feature
   * IDs.
   *
   * @see {@link getRecipesFromCollection}
   *
   * @param {object} options
   * @param {boolean} options.forceSync Whether or not to force a sync when
   * fetching recipes.
   * @param {string} options.trigger The name of the event that triggered the
   * update.
   * @param {string[] | undefined } options.onlyFeatureIds Only include recipes
   * that have at least one of the listed feature IDs.
   *
   * @returns {Promise<object[]>} The recipes from Remote Settings.
   *
   * @throws {RemoteSettingsSyncError}
   */
  async getRecipesFromAllCollections({
    forceSync = false,
    trigger,
    onlyFeatureIds,
  } = {}) {
    try {
      const recipes = [];

      const timestamps = lazy.NimbusEnrollments.persistenceEnabled
        ? new Map()
        : null;

      for (const collectionKind of [
        CollectionKind.EXPERIMENTS,
        CollectionKind.SECURE,
      ]) {
        const client = this.remoteSettingsClients[collectionKind];
        const collectionOptions = RS_COLLECTION_OPTIONS[collectionKind];

        const collection = await this.getRecipesFromCollection({
          forceSync,
          client,
          onlyFeatureIds,
          ...collectionOptions,
        });

        // It is much more likely for the secure experiments collection to be
        // empty, so we do not emit telemetry when that is the case.
        if (
          collection.recipes.length === 0 &&
          collectionKind !== CollectionKind.SECURE
        ) {
          lazy.NimbusTelemetry.recordRemoteSettingsSyncError(
            client.collectionName,
            lazy.NimbusTelemetry.RemoteSettingsSyncErrorReason.EMPTY,
            { forceSync, trigger }
          );
        }

        timestamps?.set(client.collectionName, collection.lastModified);

        if (Array.isArray(onlyFeatureIds)) {
          recipes.push(
            ...collection.recipes.filter(({ featureIds }) =>
              featureIds.some(featureId => onlyFeatureIds.includes(featureId))
            )
          );
        } else {
          recipes.push(...collection.recipes);
        }
      }

      if (timestamps) {
        // We may be in an xpcshell test that has not initialized the
        // ProfilesDatastoreService.
        //
        // TODO(bug 1967779): require the ProfilesDatastoreService to be initialized
        // and remove this check.
        this.manager.store._db.updateSyncTimestamps(timestamps);
      }

      return recipes;
    } catch (e) {
      let suppressLog = false;

      if (e instanceof RemoteSettingsSyncError) {
        // Suppress console errors about the RS database not yet being synced.
        // This spams logs in tests where the RS client does not have a valid
        // URL to sync with.
        if (
          e.reason ===
          lazy.NimbusTelemetry.RemoteSettingsSyncErrorReason.NOT_YET_SYNCED
        ) {
          suppressLog = true;
        }

        lazy.NimbusTelemetry.recordRemoteSettingsSyncError(
          e.collectionName,
          e.reason,
          { forceSync, trigger }
        );
      }

      if (!suppressLog) {
        lazy.log.error("Failed to retrieve recipes from Remote Settings", e);
      }

      throw e;
    }
  }

  /**
   * Race the promise returned by `f` with shutdown.
   *
   * If shutdown has begun, `f` will not be invoked and this function will throw
   * immediately.
   *
   * @template T
   * @template {() => Promise<T>} F
   *
   * @param {F} f The function to call.
   *
   * @returns {Promise<T>}
   * A promise that will either resolve/reject to the same value as the promise
   * returned by `f()`, or a rejection containing a {@link ShutdownStartedError}
   * if shutdown occurs before `f()` completes.
   *
   * @throws {ShutdownStartedError}
   * Thrown when shutdown has started.
   */
  async #raceShutdown(f) {
    this.#throwDuringShutdown();

    const signal = this.#abortController.signal;
    const { promise, reject } = Promise.withResolvers();
    const listener = () => reject(new ShutdownStartedError());

    signal.addEventListener("abort", listener, { once: true });

    try {
      return await Promise.race([f(), promise]);
    } finally {
      signal.removeEventListener("abort", listener);
    }
  }

  /**
   * Return the recipes from a given collection.
   *
   * @param {object} options
   * @param {RemoteSettings} options.client
   *        The RemoteSettings client that will be used to fetch recipes.
   * @param {boolean} options.forceSync
   *        Force the RemoteSettings client to sync the collection before retrieving recipes.
   * @param {Set<string> | undefined} options.requiredFeatureIds
   *        If non-null, a recipe must include at least one feature in this set
   *        or it will be rejected.
   * @param {Set<string> | undefined} options.disallowedFeatureIds
   *        If a recipe uses any features in this list, it will be rejected.
   * @param {Set<string> | undefined} options.onlyFeatureIds Limit the recipes
   * returned to only those that contain at least one of these featureIds.
   * Unlike `options.requiredFeatureIds`, it is not an error for a recipe to be
   * present in the collection without one of these feature IDs.
   *
   * @returns {Promise<RecipeCollection>} The recipes and last modified
   * timestamp from the collection, filtered based on `requiredFeatureIds` and
   * `disallowedFeatureIds`.
   *
   * @throws {RemoteSettingsSyncError} If we fail to get the recipes from the
   * Remote Settings client.
   */
  async getRecipesFromCollection({
    client,
    forceSync = false,
    requiredFeatureIds = undefined,
    disallowedFeatureIds = undefined,
    onlyFeatureIds = undefined,
  } = {}) {
    let recipes;

    try {
      // We are about to potentially do disk IO or even network IO. If the browser
      // has started to shutdown, we should abort the current update.
      recipes = await this.#raceShutdown(() =>
        client.get({
          forceSync,
          emptyListFallback: false, // Throw instead of returning an empty list.
          verifySignature: true,
        })
      );
    } catch (e) {
      if (e instanceof ShutdownStartedError) {
        // Re-throw this error so that we correctly abort the update.
        throw e;
      }

      const { RemoteSettingsSyncErrorReason } = lazy.NimbusTelemetry;
      let reason;

      if (e instanceof lazy.RemoteSettingsClient.EmptyDatabaseError) {
        reason = RemoteSettingsSyncErrorReason.NOT_YET_SYNCED;
      } else if (e instanceof lazy.RemoteSettingsClient.MissingSignatureError) {
        reason = RemoteSettingsSyncErrorReason.MISSING_SIGNATURE;
      } else {
        reason = RemoteSettingsSyncErrorReason.GET_EXCEPTION;
      }

      throw new RemoteSettingsSyncError(client.collectionName, reason, {
        cause: e,
      });
    }

    if (!Array.isArray(recipes)) {
      throw new RemoteSettingsSyncError(
        client.collectionName,
        lazy.NimbusTelemetry.RemoteSettingsSyncErrorReason.INVALID_DATA
      );
    }

    let lastModified;
    try {
      lastModified = await client.db.getLastModified();
    } catch (e) {
      throw new RemoteSettingsSyncError(
        client.collectionName,
        lazy.NimbusTelemetry.RemoteSettingsSyncErrorReason
          .LAST_MODIFIED_EXCEPTION,
        { cause: e }
      );
    }

    if (recipes.length === 0 && lastModified === null) {
      throw new RemoteSettingsSyncError(
        client.collectionName,
        lazy.NimbusTelemetry.RemoteSettingsSyncErrorReason.NULL_LAST_MODIFIED
      );
    }

    lazy.log.debug(
      `Got ${recipes.length} recipes from ${client.collectionName}`
    );

    const filteredRecipes = recipes.filter(recipe => {
      if (
        requiredFeatureIds &&
        !recipe.featureIds.some(featureId => requiredFeatureIds.has(featureId))
      ) {
        lazy.log.warn(
          `Recipe ${recipe.slug} not returned from collection ${client.collectionName} because it does not contain at least one required feature ID.`
        );
        return false;
      }

      if (
        onlyFeatureIds &&
        !recipe.featureIds.some(featureId => onlyFeatureIds.has(featureId))
      ) {
        return false;
      }

      if (disallowedFeatureIds) {
        for (const featureId of recipe.featureIds) {
          if (disallowedFeatureIds.has(featureId)) {
            lazy.log.warn(
              `Recipe ${recipe.slug} not returned from collection ${client.collectionName} because it contains feature ${featureId}, which is disallowed for that collection.`
            );
            return false;
          }
        }
      }

      return true;
    });

    return {
      collectionName: client.collectionName,
      recipes: filteredRecipes,
      lastModified,
    };
  }

  async _optInToExperiment({
    slug,
    branch: branchSlug,
    collection,
    applyTargeting = false,
  }) {
    lazy.log.debug(`Attempting force enrollment with ${slug} / ${branchSlug}`);

    if (!lazy.NIMBUS_DEBUG) {
      lazy.log.debug(
        `Force enrollment only works when '${NIMBUS_DEBUG_PREF}' is enabled.`
      );
      // More generic error if no debug preference is on.
      throw new Error("Could not opt in.");
    }

    if (!lazy.ExperimentAPI.studiesEnabled) {
      lazy.log.debug(
        "Force enrollment does not work when studies are disabled."
      );
      throw new Error("Could not opt in: studies are disabled.");
    }

    let recipes;
    try {
      recipes = await lazy
        .RemoteSettings(collection || lazy.COLLECTION_ID)
        .get({
          // Throw instead of returning an empty list.
          emptyListFallback: false,
        });
    } catch (e) {
      console.error(e);
      throw new Error("Error getting recipes from remote settings.");
    }

    const recipe = recipes.find(r => r.slug === slug);

    if (!recipe) {
      throw new Error(
        `Could not find experiment slug ${slug} in collection ${
          collection || lazy.COLLECTION_ID
        }.`
      );
    }

    const recipeValidator = new lazy.JsonSchema.Validator(
      await SCHEMAS.NimbusExperiment
    );
    const enrollmentsCtx = new EnrollmentsContext(
      this.manager,
      recipeValidator,
      {
        validationEnabled: this.validationEnabled,
        shouldCheckTargeting: applyTargeting,
      }
    );

    // If a recipe is either targeting mismatch or invalid, ouput or throw the
    // specific error message.
    const result = await enrollmentsCtx.checkRecipe(recipe);
    if (!result.ok) {
      let errMsg = `${recipe.slug} failed validation with reason ${result.reason}`;

      switch (result.reason) {
        case lazy.NimbusTelemetry.ValidationFailureReason.INVALID_RECIPE:
          break;

        case lazy.NimbusTelemetry.ValidationFailureReason.INVALID_BRANCH:
          errMsg = `${errMsg}: branches ${result.branchSlugs.join(",")} failed validation`;
          break;

        case lazy.NimbusTelemetry.ValidationFailureReason.INVALID_FEATURE:
          errMsg = `${errMsg}: features ${result.featureIds.join(",")} do not exist`;
          break;

        case lazy.NimbusTelemetry.ValidationFailureReason.L10N_MISSING_ENTRY:
          errMsg = `${errMsg}: missing l10n entries ${result.missingL10nIds.join(",")} missing for locale ${result.locale}`;
          break;

        case lazy.NimbusTelemetry.ValidationFailureReason.L10N_MISSING_LOCALE:
          errMsg = `${errMsg}: missing localization for locale ${result.locale}`;
          break;

        case lazy.NimbusTelemetry.ValidationFailureReason.UNSUPPORTED_FEATURES:
          errMsg = `${errMsg}: features ${result.featureIds.join(",")} not supported by this application (${lazy.APP_ID})`;
          break;
      }

      lazy.log.error(errMsg);
      throw new Error(errMsg);
    }

    if (result.status === MatchStatus.NO_MATCH) {
      throw new Error(`Recipe ${recipe.slug} did not match targeting`);
    }

    this.manager.forceEnroll(recipe, branchSlug);
  }

  /**
   * Disable the RemoteSettingsExperimentLoader if Nimbus has become disabled
   * and vice versa.
   */
  async onEnabledPrefChange() {
    if (!this._enabled && lazy.ExperimentAPI.enabled) {
      await this.enable();
    } else if (this._enabled && !lazy.ExperimentAPI.enabled) {
      this.disable();
    }
  }

  /**
   * Sets a timer to update recipes every this.intervalInSeconds
   */
  setTimer() {
    if (!this._enabled) {
      // Don't enable the timer if we're disabled and the interval pref changes.
      return;
    }
    if (this.intervalInSeconds === 0) {
      // Used in tests where we want to turn this mechanism off
      lazy.timerManager.unregisterTimer(TIMER_NAME);
      return;
    }
    // The callbacks will be called soon after the timer is registered
    lazy.timerManager.registerTimer(
      TIMER_NAME,
      () =>
        this.updateRecipes("timer").catch(e => {
          if (!(e instanceof ShutdownStartedError)) {
            throw e;
          }
        }),
      this.intervalInSeconds
    );
    lazy.log.debug("Registered update timer");
  }

  recordIsReady() {
    const eventCount =
      lazy.NimbusFeatures.nimbusIsReady.getVariable("eventCount") ?? 1;
    for (let i = 0; i < eventCount; i++) {
      Glean.nimbusEvents.isReady.record();
    }
  }

  /**
   * Return a promise that resolves when RemoteSettingsExperimentLoader has
   * updated at least once or is disabled.
   *
   * @returns {Promise<void>}
   */
  finishedFirstUpdateIfEnabled() {
    if (!this._enabled) {
      return Promise.resolve();
    }

    return this.#firstUpdateCompleted.promise;
  }

  /**
   * Partition the given recipes into those that have existing enrollments and
   * those that don't
   *
   * @param {object[]} recipes
   *        The recipes returned from Remote Settings.
   *
   * @param {object} options
   * @param {Set<string> | undefined} options.onlyFeatureIds
   *
   * @returns {object}
   *          An object containing:
   *
   *          - `existingEnrollments`, which is a list of all currently active
   *            enrollments from this source paired with the live recipe from
   *            `recipes` (if any);
   *
   *          - `recipes`, the remaining recipes which do not have currently
   *            active enrollments.
   */
  _partitionRecipes(recipes, { onlyFeatureIds }) {
    const rollouts = [];
    const experiments = [];

    const recipesBySlug = new Map(recipes.map(r => [r.slug, r]));

    for (const enrollment of this.manager.store.getAll()) {
      if (!enrollment.active || enrollment.source !== this.SOURCE) {
        continue;
      }

      if (
        onlyFeatureIds &&
        enrollment.featureIds.some(featureId => !onlyFeatureIds.has(featureId))
      ) {
        continue;
      }

      const recipe = recipesBySlug.get(enrollment.slug);
      recipesBySlug.delete(enrollment.slug);

      if (enrollment.isRollout) {
        rollouts.push({ enrollment, recipe });
      } else {
        experiments.push({ enrollment, recipe });
      }
    }

    // Sort the rollouts and experiments by lastSeen (i.e., their enrollment
    // order).
    //
    // We want to review the rollouts before the experiments for
    // consistency with Nimbus SDK.
    function orderByLastSeen(a, b) {
      return new Date(a.enrollment.lastSeen) - new Date(b.enrollment.lastSeen);
    }

    rollouts.sort(orderByLastSeen);
    experiments.sort(orderByLastSeen);

    const existingEnrollments = rollouts;
    existingEnrollments.push(...experiments);

    // Skip over recipes not intended for desktop. Experimenter publishes
    // recipes into a collection per application (desktop goes to
    // `nimbus-desktop-experiments`) but all preview experiments share the same
    // collection (`nimbus-preview`).
    //
    // This is *not* the same as `lazy.APP_ID` which is used to distinguish
    // between desktop Firefox and the desktop background updater.
    const remaining = Array.from(recipesBySlug.values())
      .filter(r => r.appId === "firefox-desktop")
      .sort(
        (a, b) =>
          new Date(a.publishedDate ?? 0) - new Date(b.publishedDate ?? 0)
      );

    return {
      existingEnrollments,
      recipes: remaining,
    };
  }

  /**
   * Attempt to abort an in-process update during shutdown.
   */
  #throwDuringShutdown() {
    if (
      Services.startup.isInOrBeyondShutdownPhase(
        Ci.nsIAppStartup.SHUTDOWN_PHASE_APPSHUTDOWNCONFIRMED
      )
    ) {
      throw new ShutdownStartedError();
    }
  }

  get hasUpdatedOnce() {
    return this.#hasUpdatedOnce;
  }
}

export class EnrollmentsContext {
  constructor(
    manager,
    recipeValidator,
    {
      validationEnabled = true,
      shouldCheckTargeting = true,
      unenrolledExperimentSlugs,
      labsEnabled = true,
      rolloutsEnabled = true,
      studiesEnabled = true,
    } = {}
  ) {
    this.manager = manager;
    this.recipeValidator = recipeValidator;

    this.validationEnabled = validationEnabled;
    this.labsEnabled = labsEnabled;
    this.rolloutsEnabled = rolloutsEnabled;
    this.studiesEnabled = studiesEnabled;

    this.validatorCache = {};
    this.shouldCheckTargeting = shouldCheckTargeting;
    this.unenrolledExperimentSlugs = unenrolledExperimentSlugs;
    this.matches = 0;

    this.locale = Services.locale.appLocaleAsBCP47;
  }

  async checkRecipe(recipe) {
    const validateFeatureSchemas =
      this.validationEnabled && !recipe.featureValidationOptOut;

    if (this.validationEnabled) {
      let validation = this.recipeValidator.validate(recipe);
      if (!validation.valid) {
        console.error(
          `Could not validate experiment recipe ${recipe.slug}: ${JSON.stringify(
            validation.errors,
            null,
            2
          )}`
        );
        if (recipe.slug) {
          lazy.NimbusTelemetry.recordValidationFailure(
            recipe.slug,
            lazy.NimbusTelemetry.ValidationFailureReason.INVALID_RECIPE
          );
        }

        return CheckRecipeResult.InvalidRecipe();
      }
    }

    const deliveryKind = getDeliveryKind(recipe);
    if (
      (deliveryKind === DeliveryKind.FIREFOX_LABS_OPT_IN &&
        !this.labsEnabled) ||
      (deliveryKind === DeliveryKind.ROLLOUT && !this.rolloutsEnabled) ||
      (deliveryKind === DeliveryKind.STUDY && !this.studiesEnabled)
    ) {
      return CheckRecipeResult.Ok(MatchStatus.DISABLED);
    }

    // We don't include missing features here because if validation is enabled we report those errors later.
    const unsupportedFeatureIds = recipe.featureIds.filter(
      featureId =>
        Object.hasOwn(lazy.NimbusFeatures, featureId) &&
        !lazy.NimbusFeatures[featureId].applications.includes(lazy.APP_ID)
    );

    if (unsupportedFeatureIds.length) {
      // Do not record unsupported feature telemetry. This will only happen if
      // the background updater encounters a recipe with features it does not
      // support, which will happen with most recipes. Reporting these errors
      // results in an inordinate amount of telemetry being submitted.
      return CheckRecipeResult.UnsupportedFeatures(unsupportedFeatureIds);
    }

    if (recipe.isEnrollmentPaused) {
      lazy.log.debug(`${recipe.slug}: enrollment paused`);
      return CheckRecipeResult.Ok(MatchStatus.ENROLLMENT_PAUSED);
    }

    if (this.shouldCheckTargeting) {
      const match = await this.checkTargeting(recipe);

      if (match) {
        const type = recipe.isRollout ? "rollout" : "experiment";
        lazy.log.debug(`[${type}] ${recipe.slug} matched targeting`);
      } else {
        lazy.log.debug(`${recipe.slug} did not match due to targeting`);
        return CheckRecipeResult.Ok(MatchStatus.NO_MATCH);
      }
    }

    this.matches++;

    if (
      typeof recipe.localizations === "object" &&
      recipe.localizations !== null
    ) {
      if (
        typeof recipe.localizations[this.locale] !== "object" ||
        recipe.localizations[this.locale] === null
      ) {
        lazy.log.debug(
          `${recipe.slug} is localized but missing locale ${this.locale}`
        );
        lazy.NimbusTelemetry.recordValidationFailure(
          recipe.slug,
          lazy.NimbusTelemetry.ValidationFailureReason.L10N_MISSING_LOCALE,
          { locale: this.locale }
        );
        return CheckRecipeResult.MissingLocale(this.locale);
      }
    }

    const result = await this._validateBranches(recipe, validateFeatureSchemas);
    if (!result.ok) {
      lazy.log.debug(`${recipe.slug} did not validate: ${result.reason}`);
      return result;
    }

    if (!(await this.manager.isInBucketAllocation(recipe.bucketConfig))) {
      lazy.log.debug(`${recipe.slug} did not match bucket sampling`);
      return CheckRecipeResult.Ok(MatchStatus.TARGETING_ONLY);
    }

    if (!recipe.isRollout && this.unenrolledExperimentSlugs?.has(recipe.slug)) {
      return CheckRecipeResult.Ok(MatchStatus.UNENROLLED_IN_ANOTHER_PROFILE);
    }

    return CheckRecipeResult.Ok(MatchStatus.TARGETING_AND_BUCKETING);
  }

  async evaluateJexl(jexlString, customContext) {
    if (customContext && !customContext.experiment) {
      throw new Error(
        "Expected an .experiment property in second param of this function"
      );
    }

    if (!customContext.source) {
      throw new Error(
        "Expected a .source property that identifies which targeting expression is being evaluated."
      );
    }

    const context = lazy.TargetingContext.combineContexts(
      customContext,
      this.manager.createTargetingContext(),
      lazy.ASRouterTargeting.Environment
    );

    lazy.log.debug("Testing targeting expression:", jexlString);
    const targetingContext = new lazy.TargetingContext(context, {
      source: customContext.source,
    });

    let result = null;
    try {
      result = await targetingContext.evalWithDefault(jexlString);
    } catch (e) {
      lazy.log.debug("Targeting failed because of an error", e);
      console.error(e);
    }
    return result;
  }

  /**
   * Checks targeting of a recipe if it is defined
   *
   * @param {Recipe} recipe
   * @param {{[key: string]: any}} customContext A custom filter context
   * @returns {Promise<boolean>} Should we process the recipe?
   */
  async checkTargeting(recipe) {
    if (!recipe.targeting) {
      lazy.log.debug(
        `No targeting for recipe ${recipe.slug}, so it matches automatically`
      );
      return true;
    }

    const result = await this.evaluateJexl(recipe.targeting, {
      experiment: recipe,
      source: recipe.slug,
    });

    return Boolean(result);
  }

  /**
   * Validate the branches of an experiment.
   *
   * @param {object} recipe The recipe object.
   * @param {boolean} validateSchema Whether to validate the feature values
   *        using JSON schemas.
   *
   * @returns {object} The lists of invalid branch slugs and invalid feature
   *                   IDs.
   */
  async _validateBranches({ slug, branches, localizations }, validateSchema) {
    const invalidBranchSlugs = [];
    const invalidFeatureIds = new Set();
    const missingL10nIds = new Set();

    if (
      validateSchema ||
      (typeof localizations === "object" && localizations !== null)
    ) {
      for (const [branchIdx, branch] of branches.entries()) {
        const features = branch.features ?? [branch.feature];
        for (const feature of features) {
          const { featureId, value } = feature;
          if (!lazy.NimbusFeatures[featureId]) {
            console.error(
              `Experiment ${slug} has unknown featureId: ${featureId}`
            );

            invalidFeatureIds.add(featureId);
            continue;
          }

          let substitutedValue = value;

          if (localizations) {
            // We already know that we have a localization table for this locale
            // because we checked in `checkRecipe`.
            try {
              substitutedValue =
                lazy._ExperimentFeature.substituteLocalizations(
                  value,
                  localizations[Services.locale.appLocaleAsBCP47],
                  missingL10nIds
                );
            } catch (e) {
              if (e?.reason === "l10n-missing-entry") {
                // Skip validation because it *will* fail.
                continue;
              }
              throw e;
            }
          }

          if (validateSchema) {
            let validator;
            if (this.validatorCache[featureId]) {
              validator = this.validatorCache[featureId];
            } else if (lazy.NimbusFeatures[featureId].manifest.schema?.uri) {
              const uri = lazy.NimbusFeatures[featureId].manifest.schema.uri;
              try {
                const schema = await fetch(uri, {
                  credentials: "omit",
                }).then(rsp => rsp.json());

                validator = this.validatorCache[featureId] =
                  new lazy.JsonSchema.Validator(schema);
              } catch (e) {
                throw new Error(
                  `Could not fetch schema for feature ${featureId} at "${uri}": ${e}`
                );
              }
            } else {
              const schema = this._generateVariablesOnlySchema(
                lazy.NimbusFeatures[featureId]
              );
              validator = this.validatorCache[featureId] =
                new lazy.JsonSchema.Validator(schema);
            }

            const result = validator.validate(substitutedValue);
            if (!result.valid) {
              console.error(
                `Experiment ${slug} branch ${branchIdx} feature ${featureId} does not validate: ${JSON.stringify(
                  result.errors,
                  undefined,
                  2
                )}`
              );
              invalidBranchSlugs.push(branch.slug);
            }
          }
        }
      }
    }

    if (invalidBranchSlugs.length) {
      for (const branchSlug of invalidBranchSlugs) {
        lazy.NimbusTelemetry.recordValidationFailure(
          slug,
          lazy.NimbusTelemetry.ValidationFailureReason.INVALID_BRANCH,
          {
            branch: branchSlug,
          }
        );
      }

      return CheckRecipeResult.InvalidBranches(invalidBranchSlugs);
    }

    if (invalidFeatureIds.size) {
      // Do not record invalid feature telemetry. In practice this only happens
      // due to long-lived recipes referencing features that were removed in a
      // prior version. Reporting these errors results in an inordinate amount
      // of telemetry being submitted.
      return CheckRecipeResult.InvalidFeatures(Array.from(invalidFeatureIds));
    }

    if (missingL10nIds.size) {
      lazy.NimbusTelemetry.recordValidationFailure(
        slug,
        lazy.NimbusTelemetry.ValidationFailureReason.L10N_MISSING_ENTRY,
        {
          locale: this.locale,
          l10nIds: Array.from(missingL10nIds).join(","),
        }
      );

      return CheckRecipeResult.MissingL10nEntry(
        this.locale,
        Array.from(missingL10nIds)
      );
    }

    // We have only performed targeting and not bucketing, so technically we're
    // in a TARGETING_ONLY scenario, but our caller only cares about the error
    // case anyway.
    return CheckRecipeResult.Ok(null);
  }

  _generateVariablesOnlySchema({ featureId, manifest }) {
    // See-also: https://github.com/mozilla/experimenter/blob/main/app/experimenter/features/__init__.py#L21-L64
    const schema = {
      $schema: "https://json-schema.org/draft/2019-09/schema",
      title: featureId,
      description: manifest.description,
      type: "object",
      properties: {},
      additionalProperties: true,
    };

    for (const [varName, desc] of Object.entries(manifest.variables)) {
      const prop = {};
      switch (desc.type) {
        case "boolean":
        case "string":
          prop.type = desc.type;
          break;

        case "int":
          prop.type = "integer";
          break;

        case "json":
          // NB: Don't set a type of json fields, since they can be of any type.
          break;

        default:
          // NB: Experimenter doesn't outright reject invalid types either.
          console.error(
            `Feature ID ${featureId} has variable ${varName} with invalid FML type: ${prop.type}`
          );
          break;
      }

      if (prop.type === "string" && !!desc.enum) {
        prop.enum = [...desc.enum];
      }

      schema.properties[varName] = prop;
    }

    return schema;
  }
}

export class RemoteSettingsSyncError extends Error {
  static getMessage(reason) {
    const { RemoteSettingsSyncErrorReason } = lazy.NimbusTelemetry;

    switch (reason) {
      case RemoteSettingsSyncErrorReason.BACKWARDS_SYNC:
        return "would sync backwards";

      case RemoteSettingsSyncErrorReason.GET_EXCEPTION:
        return "RemoteSettings client threw an error";

      case RemoteSettingsSyncErrorReason.INVALID_DATA:
        return "did not return an array";

      case RemoteSettingsSyncErrorReason.INVALID_LAST_MODIFIED:
        return "invalid lastModified";

      case RemoteSettingsSyncErrorReason.LAST_MODIFIED_EXCEPTION:
        return "client threw when retrieving lastModified";

      case RemoteSettingsSyncErrorReason.NULL_LAST_MODIFIED:
        return "returned an empty list but lastModified was null";

      default:
        return "unknown error";
    }
  }

  /**
   * @param {string} collectionName The name of the collection.
   * @param {RemoteSettingsSyncErrorReason} reason The reason for the error.
   * @param {ErrorOptions | undefined} options Arguments to pass to the Error constructor.
   */
  constructor(collectionName, reason, options) {
    super(`Could not sync ${collectionName}: ${reason}`, options);

    this.collectionName = collectionName;
    this.reason = reason;
  }
}

/**
 * An error thrown when an operation is interrupted by shutdown.
 */
export class ShutdownStartedError extends Error {
  constructor() {
    super("Shutdown started");
  }
}
