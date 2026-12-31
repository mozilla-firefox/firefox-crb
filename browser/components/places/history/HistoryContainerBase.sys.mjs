/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

/** @import { DeferredTask } from "resource://gre/modules/DeferredTask.sys.mjs" */

import { XPCOMUtils } from "resource://gre/modules/XPCOMUtils.sys.mjs";

const lazy = XPCOMUtils.declareLazy({
  DeferredTask: "resource://gre/modules/DeferredTask.sys.mjs",
});

/**
 * @typedef {object} HistoryVisit
 *   A visit that was fetched from the Places DB.
 * @property {Date} date
 *   The date this visit occurred.
 * @property {string | null} title
 *   The page's title, or `null` if unavailable.
 * @property {string} url
 *   The page's URL.
 * @property {string} guid
 *   The page's GUID.
 * @property {number} [userContextId]
 *   The container of the visit, 0 for the default one.
 */

/** @type { PlacesEventType[]} */ const OBSERVED_PLACES_EVENTS = [
  "page-visited",
  "page-removed",
  "history-cleared",
  "page-title-changed",
];

/**
 * A collection of visits from history.
 *
 * Supports loading and unloading. When loaded, its visits are accessible. When
 * unloaded, its visits are freed from memory. It is therefore advised to unload
 * the container once its contents are no longer visible in the UI.
 */
export class HistoryContainerBase {
  /** @type {HistoryVisit[]} */
  children = [];
  isLoaded = false;

  /**
   * An in-flight request to populate this container.
   *
   * If a response is received while `shouldCommit` is false, results are
   * silently discarded (not stored in memory).
   *
   * @type {{ promise: Promise<void>; shouldCommit: boolean }?}
   */
  #pendingLoad = null;

  /**
   * Load this container's contents.
   *
   * @returns {Promise<void>}
   */
  async load() {
    if (this.isLoaded) {
      return;
    }
    await this.#fetch();
  }

  /**
   * Mark this container's contents as invalid. This should be called when an
   * observed update to history signals that this container's children may have
   * changed.
   *
   * For a loaded container, this forces a reload of its children.
   * For a container with pending load, this awaits the load, and then reloads.
   * For an unloaded container, this has no effect.
   *
   * @returns {Promise<void>}
   */
  async invalidate() {
    if (this.#pendingLoad?.shouldCommit) {
      await this.#pendingLoad.promise;
    }
    if (this.isLoaded) {
      await this.#fetch();
    }
  }

  /**
   * Fetch this container's history and commit the result to its children.
   *
   * @returns {Promise<void>}
   */
  async #fetch() {
    if (this.#pendingLoad) {
      this.#pendingLoad.shouldCommit = true;
    } else {
      const pendingLoad = {
        shouldCommit: true,
        promise: this.fetchHistory().then(
          children => {
            this.#pendingLoad = null;
            if (pendingLoad.shouldCommit) {
              this.children = children;
              this.isLoaded = true;
            }
          },
          error => {
            this.#pendingLoad = null;
            throw error;
          }
        ),
      };
      this.#pendingLoad = pendingLoad;
    }
    await this.#pendingLoad.promise;
  }

  /**
   * Release visits and discard pending results unless loaded again.
   */
  unload() {
    if (this.#pendingLoad) {
      this.#pendingLoad.shouldCommit = false;
    }
    this.children = [];
    this.isLoaded = false;
  }

  /**
   * Fetch this container's contents.
   *
   * @abstract
   * @returns {Promise<HistoryVisit[]>}
   *   Visits to store in the container.
   */
  fetchHistory() {
    throw new Error("Subclasses must implement fetchHistory()");
  }

  /**
   * Return the container's key that is unique within its registry.
   *
   * @abstract
   * @returns {string}
   */
  key() {
    throw new Error("Subclasses must implement key()");
  }

  /**
   * Optional hook that is called when this container is used to replace one
   * that was rediscovered.
   *
   * @param {HistoryContainerBase} _newContainer
   */
  adoptContainer(_newContainer) {}
}

/**
 * @typedef {object} BatchedUpdateInfo
 *   The batch of events that were received up until the scheduled update.
 * @property {boolean} pageVisited
 *   Whether a `page-visited` event was received.
 * @property {boolean} pageRemoved
 *   Whether a `page-removed` event was received.
 * @property {boolean} historyCleared
 *   Whether a `history-cleared` event was received.
 * @property {Set<string>} pageGuids
 *   The pages that were updated or added by an event.
 */

/**
 * @template {HistoryContainerBase} T
 * @typedef {object} BatchedUpdateStrategy
 *   The strategy used to handle a batched update.
 * @property {number} strategy
 *   The scope of work needed. Values provided by the `UpdateStrategy` enum.
 *   - `INVALIDATE_SPECIFIED` invalidates specified containers.
 *   - `INVALIDATE_ALL` invalidates all containers.
 *   - `REDISCOVER` performs a rediscovery.
 * @property {T[]} [containers]
 *   The containers to invalidate, if using `INVALIDATE_SPECIFIED`.
 */

export const UpdateStrategy = Object.freeze({
  INVALIDATE_SPECIFIED: 1,
  INVALIDATE_ALL: 2,
  REDISCOVER: 3,
});

/**
 * A registry of history containers.
 *
 * @template {HistoryContainerBase} T
 */
export class HistoryContainerRegistry {
  /** @type {T[]} */
  containers = [];
  #isDestroyed = false;
  #initDeferred = Promise.withResolvers();

  /**
   * Weak callback wrapper registered with PlacesObservers while this registry
   * is active.
   *
   * @type {PlacesWeakCallbackWrapper?}
   */
  #placesListener = null;

  /** @type {Function?} */
  #updateCallback = null;

  /** @type {DeferredTask?} */
  #updateScheduler = null;

  /** @type {BatchedUpdateInfo?} */
  #batchedUpdate = null;

  /**
   * Create and initialize a registry using the subclass's discovery method.
   *
   * @param {object} [options]
   * @param {Function} [options.onUpdate]
   *   Callback to execute once containers are rediscovered after updating history.
   * @param {number} [options.updateDelayMs]
   *   Time between rediscoveries, in milliseconds.
   * @param {number} [options.updateIdleTimeoutMs]
   *   Maximum time to wait for rediscovery to execute, in milliseconds.
   * @returns {Promise<HistoryContainerRegistry>}
   */
  static async create({
    onUpdate,
    updateDelayMs = 0,
    updateIdleTimeoutMs = 0,
  } = {}) {
    const registry = new this();
    await registry.#initialize({
      updateCallback: onUpdate,
      updateDelayMs,
      updateIdleTimeoutMs,
    });
    return registry;
  }

  /**
   * Begin observing history and queue the initial discovery.
   *
   * @param {object} options
   * @param {Function} options.updateCallback
   * @param {number} options.updateDelayMs
   * @param {number} options.updateIdleTimeoutMs
   */
  async #initialize({ updateCallback, updateDelayMs, updateIdleTimeoutMs }) {
    this.#updateCallback = updateCallback;
    this.#updateScheduler = new lazy.DeferredTask(
      () => this.#update(),
      updateDelayMs,
      updateIdleTimeoutMs
    );
    this.#placesListener = new PlacesWeakCallbackWrapper(
      this.handlePlacesEvents
    );
    PlacesObservers.addListener(OBSERVED_PLACES_EVENTS, this.#placesListener);
    try {
      this.containers = await this.discover();
    } catch (error) {
      this.destroy();
      throw error;
    } finally {
      this.#initDeferred.resolve();
      this.#initDeferred = null;
    }
  }

  /**
   * Run the scheduled update cycle.
   */
  async #update() {
    if (this.#initDeferred) {
      await this.#initDeferred.promise;
    }
    if (this.#isDestroyed || !this.#batchedUpdate) {
      return;
    }

    // We are handling this update. Remove this info from the registry, so it
    // doesn't carry over to future handlers while we wait.
    const updateInfo = this.#batchedUpdate;
    this.#batchedUpdate = null;

    const updateStrategy =
      updateInfo.pageRemoved || updateInfo.historyCleared
        ? { strategy: UpdateStrategy.REDISCOVER }
        : await this.getStrategyForUpdate(updateInfo);
    if (this.#isDestroyed || !updateStrategy) {
      return;
    }
    const { strategy, containers } = updateStrategy;
    switch (strategy) {
      case UpdateStrategy.INVALIDATE_SPECIFIED:
        await this.#invalidateContainers(containers);
        break;
      case UpdateStrategy.INVALIDATE_ALL:
        await this.#invalidateContainers();
        break;
      case UpdateStrategy.REDISCOVER:
        await this.#rediscover();
        break;
      default:
        console.error("Update scheduled with unexpected strategy:", strategy);
        break;
    }
    await this.#updateCallback?.(this);
  }

  /**
   * Determine the strategy needed to handle the batched update.
   *
   * A batch of updates that contains `page-removed` or `history-cleared` events
   * will always trigger a rediscovery, regardless of sort type. Therefore, this
   * function will *not* process batches containing `PlacesVisitRemoved` or
   * `PlacesHistoryCleared` events; the registry will automatically schedule
   * rediscovery instead.
   *
   * @param {Omit<BatchedUpdateInfo, "pageRemoved" | "historyCleared">} info
   * @returns {Promise<BatchedUpdateStrategy<T> | null>}
   *   The strategy, or `null` if no update is necessary.
   */
  async getStrategyForUpdate(info) {
    if (info.pageVisited) {
      return { strategy: UpdateStrategy.REDISCOVER };
    }
    if (info.pageGuids.size > 0) {
      return { strategy: UpdateStrategy.INVALIDATE_ALL };
    }
    return null;
  }

  /**
   * Query the current groups and return equivalent containers in display order.
   *
   * @abstract
   * @returns {Promise<T[]>}
   */
  discover() {
    throw new Error("Subclasses must implement discover()");
  }

  /**
   * Handle Places history events and queue a rediscovery when history updates.
   *
   * @param {PlacesEvent[]} events
   *   The history events delivered by PlacesObservers.
   */
  handlePlacesEvents = events => {
    if (this.#isDestroyed) {
      return;
    }
    /** @type {BatchedUpdateInfo} */ const info = this.#batchedUpdate ?? {
      pageVisited: false,
      pageRemoved: false,
      historyCleared: false,
      pageGuids: new Set(),
    };
    if (info.pageRemoved || info.historyCleared) {
      // Rediscovery is scheduled, which supersedes container invalidations.
      return;
    }
    const shouldUpdate = () => {
      for (const event of events) {
        switch (event.type) {
          case "page-visited": {
            if (!(/** @type {PlacesVisit} */ (event).hidden)) {
              info.pageVisited = true;
              info.pageGuids.add(/** @type {PlacesVisit} */ (event).pageGuid);
            }
            break;
          }
          case "page-title-changed":
            info.pageGuids.add(
              /** @type {PlacesVisitTitle} */ (event).pageGuid
            );
            break;
          case "page-removed":
            info.pageRemoved = true;
            info.pageGuids.clear();
            return true;
          case "history-cleared":
            info.historyCleared = true;
            info.pageGuids.clear();
            return true;
        }
      }
      return info.pageGuids.size > 0;
    };
    if (shouldUpdate()) {
      this.#batchedUpdate = info;
      this.#updateScheduler.arm();
    }
  };

  /**
   * Discover current groups, reuse matching containers, and refresh their
   * loaded rows. Unloaded containers do not fetch rows.
   */
  async #rediscover() {
    if (this.#isDestroyed) {
      return;
    }
    const discovered = await this.discover();
    if (this.#isDestroyed) {
      return;
    }
    this.#updateContainers(discovered);
    await this.#invalidateContainers();
  }

  /**
   * Invalidate the given containers. (Defaults to all containers.)
   *
   * @param {T[]} containers
   * @returns {Promise}
   */
  async #invalidateContainers(containers = this.containers) {
    return Promise.allSettled(
      containers.map(container => container.invalidate())
    );
  }

  /**
   * Rebuild the list of containers after a history update. Existing groups
   * reuse the same container instance which they previously belonged to.
   *
   * @param {T[]} newContainers
   *   The containers from the latest discovery.
   */
  #updateContainers(newContainers) {
    /** @type {Map<string, T>} */ const prevContainers = new Map();
    for (const container of this.containers) {
      prevContainers.set(container.key(), container);
    }

    // If a newly discovered container matches an existing one, take the
    // existing one to preserve state.
    for (const [i, newContainer] of newContainers.entries()) {
      const key = newContainer.key();
      const prevContainer = prevContainers.get(key);
      if (prevContainer) {
        prevContainers.delete(key);
        prevContainer.adoptContainer(newContainer);
        newContainers[i] = prevContainer;
      }
    }
    this.containers = newContainers;

    // Unload the containers we no longer need.
    for (const container of prevContainers.values()) {
      container.unload();
    }
  }

  /**
   * Stop observing history and unload every container.
   */
  destroy() {
    this.#isDestroyed = true;
    this.#batchedUpdate = null;
    if (this.#placesListener) {
      PlacesObservers.removeListener(
        OBSERVED_PLACES_EVENTS,
        this.#placesListener
      );
      this.#placesListener = null;
    }
    this.#updateCallback = null;
    if (this.#updateScheduler && !this.#updateScheduler.isFinalized) {
      this.#updateScheduler.disarm();
      this.#updateScheduler.finalize();
      this.#updateScheduler = null;
    }
    for (const container of this.containers) {
      container.unload();
    }
  }
}
