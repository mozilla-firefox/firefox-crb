/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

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
   * Fetch this container's history (unless a fetch is already in progress),
   * and commit the result to its children.
   *
   * If a pending fetch was previously marked for discard by `unload()`, this
   * call marks its result for commitment again.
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
}

/**
 * A registry of history containers.
 *
 * @template {HistoryContainerBase} T
 */
export class HistoryContainerRegistry {
  /** @type {T[]} */
  containers;
  #isDestroyed = false;

  /**
   * Weak callback wrapper registered with PlacesObservers while this registry
   * is active.
   *
   * @type {PlacesWeakCallbackWrapper?}
   */
  #placesListener = null;

  /**
   * The initial discovery or the latest queued history update. Chaining updates
   * onto this promise ensures discoveries and container refreshes run in order.
   *
   * @type {Promise<void>?}
   */
  #enqueuedUpdate = null;

  /**
   * @param {T[]} containers
   */
  constructor(containers) {
    this.containers = containers;
  }

  /**
   * Create and initialize a registry using the subclass's discovery method.
   *
   * @returns {Promise<HistoryContainerRegistry>}
   */
  static async create() {
    const registry = new this([]);
    await registry.#initialize();
    return registry;
  }

  /**
   * Query the current groups and return unloaded containers in display order.
   *
   * @abstract
   * @returns {Promise<T[]>}
   */
  discover() {
    throw new Error("Subclasses must implement discover()");
  }

  /**
   * Begin observing history and queue the initial discovery.
   */
  async #initialize() {
    this.#placesListener = new PlacesWeakCallbackWrapper(
      this.handlePlacesEvents
    );
    PlacesObservers.addListener(OBSERVED_PLACES_EVENTS, this.#placesListener);
    try {
      this.#enqueuedUpdate = this.discover().then(containers => {
        this.containers = containers;
      });
      await this.#enqueuedUpdate;
    } catch (error) {
      this.destroy();
      throw error;
    }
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
    let shouldUpdate = events.some(event => {
      switch (event.type) {
        case "page-visited": {
          const visit = /** @type {PlacesVisit} */ (event);
          return !visit.hidden;
        }
        case "page-removed":
        case "history-cleared":
        case "page-title-changed":
          return true;
        default:
          return false;
      }
    });
    if (shouldUpdate) {
      this.#enqueuedUpdate = this.#enqueuedUpdate
        .then(() => this.#rediscover())
        .catch(console.error);
    }
  };

  /**
   * Discover current groups, reuse matching containers, and refresh their
   * loaded rows. Containers that remain unloaded do not fetch rows.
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
    await Promise.all(this.containers.map(container => container.invalidate()));
  }

  /**
   * Rebuild the list of containers after a history update. Existing groups
   * reuse the same container instance which they previously belonged to.
   *
   * @param {T[]} newContainers
   *   The containers from the latest discovery.
   */
  #updateContainers(newContainers) {
    const prevContainers = new Map();
    for (const container of this.containers) {
      prevContainers.set(container.key(), container);
    }

    // If a newly discovered container matches an existing one, take the
    // existing one (to preserve its `loaded` state).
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
    if (this.#placesListener) {
      PlacesObservers.removeListener(
        OBSERVED_PLACES_EVENTS,
        this.#placesListener
      );
      this.#placesListener = null;
    }
    for (const container of this.containers) {
      container.unload();
    }
  }
}
