/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

import { XPCOMUtils } from "resource://gre/modules/XPCOMUtils.sys.mjs";

const lazy = XPCOMUtils.declareLazy({
  AuthProvider:
    "moz-src:///browser/components/aiwindow/models/AuthProvider.sys.mjs",
  clearTimeout: "resource://gre/modules/Timer.sys.mjs",
  setTimeout: "resource://gre/modules/Timer.sys.mjs",
});

const ENABLED_PREF = "browser.smartwindow.enabled";
// Keeps the last refusal across restarts, so the state is right before the
// next request.
const LAST_ERROR_PREF = "browser.smartwindow.access.lastError";

/**
 * @typedef {object} AccessStates
 *  List of the possible states of Smart Window's access to MLPA. Every state
 *  but UNINITIALIZED and READY is a limit MLPA refused a request for.
 * @property {string} UNINITIALIZED
 *  The service has not been initialized, or Smart Window is disabled.
 * @property {string} READY
 *  MLPA accepts requests.
 * @property {string} GUEST_KILL_SWITCH
 *  Guest access is turned off for every guest. Lasts until a request succeeds
 *  or the user signs in.
 * @property {string} MAX_SIGNED_IN_USERS
 *  MLPA has as many signed-in users as it allows. Only blocks new users.
 * @property {string} MAX_GUESTS
 *  MLPA gave out all the guest identities it allows. Only blocks new guests.
 * @property {string} GUEST_POOL_HOURLY_BUDGET
 *  Guests used up the hourly budget they share.
 * @property {string} DAILY_CHAT_BUDGET
 *  The user used up their daily chat budget. Resets at midnight US/Eastern.
 * @property {string} RATE_LIMIT
 *  Too many requests in a short time. Clears after a minute.
 */
export const AccessStates = Object.freeze({
  UNINITIALIZED: "uninitialized",
  READY: "ready",
  GUEST_KILL_SWITCH: "guest_kill_switch",
  MAX_SIGNED_IN_USERS: "max_signed_in_users",
  MAX_GUESTS: "max_guests",
  GUEST_POOL_HOURLY_BUDGET: "guest_pool_hourly_budget",
  DAILY_CHAT_BUDGET: "daily_chat_budget",
  RATE_LIMIT: "rate_limit",
});

/**
 * @typedef {object} AuthStates
 *  The AuthProvider backend Smart Window calls MLPA with.
 * @property {string} UNKNOWN
 *  No backend has been selected yet.
 * @property {string} GUEST
 *  The guest backend.
 * @property {string} FXA
 *  The Mozilla account backend.
 */
export const AuthStates = Object.freeze({
  UNKNOWN: "unknown",
  GUEST: "guest",
  FXA: "fxa",
});

const MLPA_CODES = new Map([
  [1, AccessStates.DAILY_CHAT_BUDGET],
  [2, AccessStates.RATE_LIMIT],
  [4, AccessStates.MAX_SIGNED_IN_USERS],
  [11, AccessStates.GUEST_POOL_HOURLY_BUDGET],
  [12, AccessStates.MAX_GUESTS],
  [15, AccessStates.GUEST_KILL_SWITCH],
]);

// These mirror MLPA's Retry-After values, since streamed errors come without
// the header.
const RATE_LIMIT_MS = 60 * 1000;
const GUEST_POOL_HOURLY_BUDGET_MS = 60 * 60 * 1000;
// MLPA's Retry-After adds this to midnight so every LiteLLM pod has reset.
const DAILY_RESET_GRACE_MS = 20 * 60 * 1000;

// Budgets are per feature, and chat's is the one that blocks the user.
const BUDGET_FEATURE = "chat";

/**
 * When a daily budget hit at `now` resets: midnight US/Eastern plus a grace
 * period.
 *
 * @param {number} now
 * @returns {number}
 */
export function dailyBudgetResetsAt(now = Date.now()) {
  return (
    Temporal.Instant.fromEpochMilliseconds(now)
      .toZonedDateTimeISO("America/New_York")
      .startOfDay()
      .add({ days: 1 }).epochMilliseconds + DAILY_RESET_GRACE_MS
  );
}

/**
 * @param {string} state An error state
 * @param {number} now
 * @returns {number} When the state ends, or Infinity if unknown
 */
function resumesAt(state, now) {
  switch (state) {
    case AccessStates.RATE_LIMIT:
      return now + RATE_LIMIT_MS;
    case AccessStates.GUEST_POOL_HOURLY_BUDGET:
      return now + GUEST_POOL_HOURLY_BUDGET_MS;
    case AccessStates.DAILY_CHAT_BUDGET:
      return dailyBudgetResetsAt(now);
    default:
      return Infinity;
  }
}

/**
 * Tracks whether MLPA accepts Smart Window requests, from the responses to the
 * requests Smart Window makes, so features can react to a limit instead of
 * sending requests MLPA would refuse.
 *
 * Callers report what MLPA answered with reportError and reportSuccess, which
 * update the input and recompute the state.
 *
 * @fires AccessServiceSingleton#"AccessService:StateChanged"
 *  When the state or the auth state changes.
 *  detail: { state, prevState, authState }. Check `until` for when an error
 *  state ends.
 */
class AccessServiceSingleton extends EventTarget {
  #state = AccessStates.UNINITIALIZED;
  #initialized = false;

  /**
   * The last refusal MLPA reported, the input the state is computed from.
   *
   * @type {?{state: string, until: number}}
   */
  #lastError = null;

  #expiryTimer = null;

  #onImplSwitched = () => this.reset();

  #onImplChanged = () => this.#dispatchStateChanged(this.#state);

  /**
   * Returns the current time. Replaced by tests.
   *
   * @returns {number}
   */
  _now = () => Date.now();

  constructor() {
    super();
    this.updateState = this.#updateState.bind(this);
  }

  /**
   * @returns {string} The current state from AccessStates.
   */
  get state() {
    return this.#state;
  }

  /**
   * @returns {string} The current state from AuthStates.
   */
  get authState() {
    return lazy.AuthProvider.currentProviderName ?? AuthStates.UNKNOWN;
  }

  /**
   * Whether the current state is a limit MLPA refused a request for.
   *
   * @returns {boolean}
   */
  get hasError() {
    return (
      this.#state !== AccessStates.UNINITIALIZED &&
      this.#state !== AccessStates.READY
    );
  }

  /**
   * When the current error state ends.
   *
   * @returns {?number} Milliseconds since the epoch, Infinity if unknown, or
   *   null when there is no error
   */
  get until() {
    return this.hasError ? this.#lastError.until : null;
  }

  /**
   * Sets up the service if Smart Window is enabled.
   */
  init() {
    if (this.#initialized || !this.featureEnabled) {
      return;
    }
    this.#initialized = true;
    this.#lastError = this.#readLastError();
    lazy.AuthProvider.addEventListener(
      "AuthProvider:ImplSwitched",
      this.#onImplSwitched
    );
    lazy.AuthProvider.addEventListener(
      "AuthProvider:ImplChanged",
      this.#onImplChanged
    );
    this.#updateState();
  }

  /**
   * Stops tracking the state.
   */
  uninit() {
    if (!this.#initialized) {
      return;
    }
    this.#initialized = false;
    lazy.AuthProvider.removeEventListener(
      "AuthProvider:ImplSwitched",
      this.#onImplSwitched
    );
    lazy.AuthProvider.removeEventListener(
      "AuthProvider:ImplChanged",
      this.#onImplChanged
    );
    this.#updateState();
  }

  /**
   * Maps an MLPA error to the state it reports, from the numeric `error` code
   * of the response body. Streamed errors arrive as an SSE event with the same
   * code and no status.
   *
   * @param {{status?: number, error?: number, metadata?: {errorMessage?: number}}} error
   * @returns {?string} An error state from AccessStates, or null
   */
  getErrorState(error) {
    const code = error?.error ?? error?.metadata?.errorMessage;
    return MLPA_CODES.get(code) ?? null;
  }

  /**
   * Whether retrying the request soon could succeed. Guest pool and daily
   * budget refusals last an hour or more.
   *
   * @param {object} error
   * @returns {boolean}
   */
  isRetryable(error) {
    const state = this.getErrorState(error);
    return !state || state === AccessStates.RATE_LIMIT;
  }

  /**
   * Records a request MLPA refused because of a limit.
   *
   * @param {object} error
   * @param {string} [feature] The model feature that made the request
   * @returns {?string} The error state, or null if the error is not a limit
   */
  reportError(error, feature = BUDGET_FEATURE) {
    const state = this.getErrorState(error);
    if (
      state &&
      (state !== AccessStates.DAILY_CHAT_BUDGET || feature === BUDGET_FEATURE)
    ) {
      this.#setLastError({ state, until: resumesAt(state, this._now()) });
    }
    return state;
  }

  /**
   * Records a request MLPA accepted. A daily budget only ends when chat
   * itself succeeds.
   *
   * @param {string} [feature] The model feature that made the request
   */
  reportSuccess(feature = BUDGET_FEATURE) {
    if (
      this.#lastError &&
      (this.#lastError.state !== AccessStates.DAILY_CHAT_BUDGET ||
        feature === BUDGET_FEATURE)
    ) {
      this.#setLastError(null);
    }
  }

  /**
   * Forgets the last refusal, for example after the user signed in.
   */
  reset() {
    this.#setLastError(null);
  }

  /**
   * @param {?{state: string, until: number}} lastError
   */
  #setLastError(lastError) {
    this.#lastError = lastError;
    this.#writeLastError(lastError);
    this.#updateState();
  }

  #updateState() {
    this.#setState(this.#computeState());
  }

  /**
   * Computes the state from the last refusal, and arms a timer to compute it
   * again once that refusal ends.
   *
   * @returns {string} A state from AccessStates
   */
  #computeState() {
    lazy.clearTimeout(this.#expiryTimer);
    this.#expiryTimer = null;

    if (!this.#initialized || !this.featureEnabled) {
      return AccessStates.UNINITIALIZED;
    }

    const until = this.#lastError?.until;
    if (!(until > this._now())) {
      return AccessStates.READY;
    }
    if (Number.isFinite(until)) {
      this.#expiryTimer = lazy.setTimeout(
        this.updateState,
        until - this._now()
      );
    }
    return this.#lastError.state;
  }

  /**
   * @param {string} newState
   */
  #setState(newState) {
    if (newState === this.#state) {
      return;
    }
    const prevState = this.#state;
    this.#state = newState;
    this.#dispatchStateChanged(prevState);
  }

  /**
   * @param {string} prevState
   */
  #dispatchStateChanged(prevState) {
    this.dispatchEvent(
      new CustomEvent("AccessService:StateChanged", {
        detail: { state: this.#state, prevState, authState: this.authState },
      })
    );
  }

  /**
   * @returns {?{state: string, until: number}}
   */
  #readLastError() {
    try {
      const lastError = JSON.parse(
        Services.prefs.getStringPref(LAST_ERROR_PREF, "null")
      );
      return lastError && { ...lastError, until: lastError.until ?? Infinity };
    } catch {
      return null;
    }
  }

  /**
   * @param {?{state: string, until: number}} lastError
   */
  #writeLastError(lastError) {
    if (!lastError) {
      Services.prefs.clearUserPref(LAST_ERROR_PREF);
      return;
    }
    // JSON has no Infinity, so an unknown end is stored as null.
    Services.prefs.setStringPref(
      LAST_ERROR_PREF,
      JSON.stringify({
        state: lastError.state,
        until: Number.isFinite(lastError.until) ? lastError.until : null,
      })
    );
  }
}

const AccessService = new AccessServiceSingleton();

XPCOMUtils.defineLazyPreferenceGetter(
  AccessService,
  "featureEnabled",
  ENABLED_PREF,
  false,
  (_pref, _oldVal, featureEnabled) => {
    if (featureEnabled) {
      AccessService.init();
    } else {
      AccessService.uninit();
    }
  }
);

export { AccessService };
