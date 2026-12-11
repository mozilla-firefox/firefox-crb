/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

import { MLPAErrors } from "moz-src:///browser/components/aiwindow/models/MLPAErrors.sys.mjs";
import { XPCOMUtils } from "resource://gre/modules/XPCOMUtils.sys.mjs";

const lazy = XPCOMUtils.declareLazy({
  AuthProvider:
    "moz-src:///browser/components/aiwindow/models/AuthProvider.sys.mjs",
  FxaSignedInWatcher:
    "moz-src:///browser/components/aiwindow/models/auth/FxaSignedInWatcher.sys.mjs",
  SERVICE_TYPES: "moz-src:///browser/components/aiwindow/models/Utils.sys.mjs",
});

const ENABLED_PREF = "browser.smartwindow.enabled";
// Keeps the last known state and the last refusal across restarts, as JSON
// { state, error }, so the state is known before the auth backend has been
// chosen and a limit is not forgotten before the next request.
const LAST_STATE_PREF = "browser.smartwindow.access.lastState";
// The guest token, an input of AuthProvider.signedIn.
const AUTH_PREFS = ["browser.smartwindow.auth.guest.token"];
const AUTH_EVENTS = [
  "AuthProvider:ImplChanged",
  "AuthProvider:Logout",
  "AuthProvider:ToUConsentChanged",
];

/**
 * @typedef {object} AccessStates
 *  List of the possible states of Smart Window's access to MLPA. See
 *  AccessErrors for why the state is UNAVAILABLE.
 * @property {string} UNINITIALIZED
 *  The service has not been initialized, Smart Window is disabled, or no auth
 *  backend has been chosen yet and no state was saved.
 * @property {string} UNAUTHENTICATED
 *  The user has not signed in or has not accepted the Terms of Use.
 * @property {string} UNAVAILABLE
 *  MLPA refused a request because of a limit. Lasts until a request succeeds.
 * @property {string} READY
 *  MLPA accepts requests.
 */
export const AccessStates = Object.freeze({
  UNINITIALIZED: "uninitialized",
  UNAUTHENTICATED: "unauthenticated",
  UNAVAILABLE: "unavailable",
  READY: "ready",
});

/**
 * @typedef {object} AccessErrors
 *  The MLPA limits that make the state UNAVAILABLE, one per MLPAErrors code.
 * @property {string} GUEST_KILL_SWITCH
 *  Guest access is turned off for every guest. Applies until the user signs
 *  in to a Mozilla account.
 * @property {string} MAX_SIGNED_IN_USERS
 *  MLPA has as many signed-in users as it allows. Only blocks new users.
 * @property {string} MAX_GUESTS
 *  MLPA gave out all the guest identities it allows. Only blocks new guests,
 *  so applies until the user signs in to a Mozilla account.
 * @property {string} GUEST_POOL_HOURLY_BUDGET
 *  Guests used up the hourly budget they share.
 * @property {string} DAILY_CHAT_BUDGET
 *  The user used up their daily chat budget.
 * @property {string} RATE_LIMIT
 *  Too many requests in a short time.
 */
export const AccessErrors = Object.freeze({
  GUEST_KILL_SWITCH: "guest_kill_switch",
  MAX_SIGNED_IN_USERS: "max_signed_in_users",
  MAX_GUESTS: "max_guests",
  GUEST_POOL_HOURLY_BUDGET: "guest_pool_hourly_budget",
  DAILY_CHAT_BUDGET: "daily_chat_budget",
  RATE_LIMIT: "rate_limit",
});

const MLPA_CODES = new Map([
  [MLPAErrors.DAILY_BUDGET_EXCEEDED, AccessErrors.DAILY_CHAT_BUDGET],
  [MLPAErrors.RATE_LIMITED, AccessErrors.RATE_LIMIT],
  [MLPAErrors.MAX_USERS_REACHED, AccessErrors.MAX_SIGNED_IN_USERS],
  [
    MLPAErrors.GUEST_POOL_BUDGET_EXCEEDED,
    AccessErrors.GUEST_POOL_HOURLY_BUDGET,
  ],
  [MLPAErrors.GUEST_CAP_REACHED, AccessErrors.MAX_GUESTS],
  [MLPAErrors.GUESTS_DISABLED, AccessErrors.GUEST_KILL_SWITCH],
]);

// Limits that stop a user from using Smart Window as a guest. They are shown
// instead of UNAUTHENTICATED, so the user learns why they have to sign in to a
// Mozilla account, and are cleared once they do. When guest access fails,
// Smart Window falls back to Mozilla accounts, which does not clear them.
const GUEST_IDENTITY_LIMITS = new Set([
  AccessErrors.GUEST_KILL_SWITCH,
  AccessErrors.MAX_GUESTS,
]);

/**
 * Tracks whether Smart Window can use MLPA right now, from the auth state and
 * the responses to the requests Smart Window makes, so features can react to
 * a limit instead of sending requests MLPA would refuse.
 *
 * Callers report what MLPA answered with reportError and reportSuccess. A
 * limit lasts until a request succeeds.
 *
 * @fires AccessServiceSingleton#"AccessService:StateChanged"
 *  When the state or the reason changes.
 *  detail: { state, prevState, reason }
 */
class AccessServiceSingleton extends EventTarget {
  #state = AccessStates.UNINITIALIZED;
  #reason = null;
  #initialized = false;

  /**
   * The limit MLPA last refused a request for, from AccessErrors.
   *
   * @type {?string}
   */
  #lastError = null;

  /**
   * The last state other than UNINITIALIZED, from AccessStates.
   *
   * @type {?string}
   */
  #lastState = null;

  #onImplSwitched = () => {
    if (!GUEST_IDENTITY_LIMITS.has(this.#lastError)) {
      this.#setLastError(null);
    }
  };

  #onAuthChanged = () => {
    if (
      GUEST_IDENTITY_LIMITS.has(this.#lastError) &&
      lazy.AuthProvider.signedIn
    ) {
      this.#setLastError(null);
    } else {
      this.#updateState();
    }
  };

  /**
   * @returns {string} The current state from AccessStates.
   */
  get state() {
    return this.#state;
  }

  /**
   * @returns {?string} The limit from AccessErrors when the state is
   *   UNAVAILABLE, or null in the other states.
   */
  get reason() {
    return this.#reason;
  }

  /**
   * @returns {typeof lazy.AuthProvider} The AuthProvider the state is computed
   *   from, for the sign-in state and the backend in use.
   */
  get authProvider() {
    return lazy.AuthProvider;
  }

  /**
   * Sets up the service if Smart Window is enabled.
   */
  init() {
    if (this.#initialized || !this.featureEnabled) {
      return;
    }
    this.#initialized = true;
    this.#readSaved();
    lazy.AuthProvider.addEventListener(
      "AuthProvider:ImplSwitched",
      this.#onImplSwitched
    );
    for (const type of AUTH_EVENTS) {
      lazy.AuthProvider.addEventListener(type, this.#onAuthChanged);
    }
    lazy.FxaSignedInWatcher.addEventListener(
      "FxaSignedInWatcher:StateChanged",
      this.#onAuthChanged
    );
    for (const pref of AUTH_PREFS) {
      Services.prefs.addObserver(pref, this.#onAuthChanged);
    }
    this.#onAuthChanged();
    // Chooses the auth backend, which fires ImplChanged. Until then, whether
    // the user is signed in is unknown and the saved state is used.
    lazy.AuthProvider.getProviderName().catch(error =>
      console.error("Error choosing the auth backend:", error)
    );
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
    for (const type of AUTH_EVENTS) {
      lazy.AuthProvider.removeEventListener(type, this.#onAuthChanged);
    }
    lazy.FxaSignedInWatcher.removeEventListener(
      "FxaSignedInWatcher:StateChanged",
      this.#onAuthChanged
    );
    for (const pref of AUTH_PREFS) {
      Services.prefs.removeObserver(pref, this.#onAuthChanged);
    }
    this.#updateState();
  }

  /**
   * Maps an MLPA error to the limit it reports, from the numeric `error` code
   * of the response body. Streamed errors arrive as an SSE event with the same
   * code and no status.
   *
   * @param {{status?: number, error?: number, metadata?: {errorMessage?: number}}} error
   * @returns {?string} A limit from AccessErrors, or null
   */
  getErrorReason(error) {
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
    const reason = this.getErrorReason(error);
    return !reason || reason === AccessErrors.RATE_LIMIT;
  }

  /**
   * Records a request MLPA refused because of a limit.
   *
   * @param {object} error
   * @param {string} [serviceType] The MLPA service type of the request
   * @returns {?string} The limit from AccessErrors, or null if the error is
   *   not a limit
   */
  reportError(error, serviceType = lazy.SERVICE_TYPES.AI) {
    const reason = this.getErrorReason(error);
    if (
      reason &&
      (reason !== AccessErrors.DAILY_CHAT_BUDGET ||
        AccessServiceSingleton.#isChatBudget(serviceType))
    ) {
      this.#setLastError(reason);
    }
    return reason;
  }

  /**
   * Records a request MLPA accepted. A daily budget only ends when a request
   * on chat's budget succeeds.
   *
   * @param {string} [serviceType] The MLPA service type of the request
   */
  reportSuccess(serviceType = lazy.SERVICE_TYPES.AI) {
    if (
      this.#lastError &&
      (this.#lastError !== AccessErrors.DAILY_CHAT_BUDGET ||
        AccessServiceSingleton.#isChatBudget(serviceType))
    ) {
      this.#setLastError(null);
    }
  }

  /**
   * MLPA keeps a daily budget per service type, and chat uses the ai one, so
   * only that budget running out blocks the user.
   *
   * @param {string} serviceType
   * @returns {boolean}
   */
  static #isChatBudget(serviceType) {
    return serviceType === lazy.SERVICE_TYPES.AI;
  }

  /**
   * @param {?string} reason A limit from AccessErrors, or null
   */
  #setLastError(reason) {
    this.#lastError = reason;
    this.#updateState();
  }

  #updateState() {
    this.#setState(...this.#computeState());
    this.#save();
  }

  /**
   * Computes the state from the auth state and the last refusal.
   *
   * @returns {[string, ?string]} A state from AccessStates and its reason
   */
  #computeState() {
    if (!this.#initialized || !this.featureEnabled) {
      return [AccessStates.UNINITIALIZED, null];
    }
    // Until an auth backend is chosen, signedIn is false even for signed-in
    // users, so use the saved state instead of reporting UNAUTHENTICATED.
    if (!lazy.AuthProvider.currentProviderName) {
      return this.#savedState();
    }
    const { signedIn, hasToUConsent } = lazy.AuthProvider;
    const guestIdentityLimit = GUEST_IDENTITY_LIMITS.has(this.#lastError);
    if (guestIdentityLimit && !signedIn) {
      return [AccessStates.UNAVAILABLE, this.#lastError];
    }
    if (!signedIn || !hasToUConsent) {
      return [AccessStates.UNAUTHENTICATED, null];
    }
    if (this.#lastError && !guestIdentityLimit) {
      return [AccessStates.UNAVAILABLE, this.#lastError];
    }
    return [AccessStates.READY, null];
  }

  /**
   * @param {string} state A state from AccessStates
   * @param {?string} reason A limit from AccessErrors
   */
  #setState(state, reason) {
    if (state === this.#state && reason === this.#reason) {
      return;
    }
    const prevState = this.#state;
    this.#state = state;
    this.#reason = reason;
    if (state !== AccessStates.UNINITIALIZED) {
      this.#lastState = state;
    }
    this.dispatchEvent(
      new CustomEvent("AccessService:StateChanged", {
        detail: { state, prevState, reason },
      })
    );
  }

  /**
   * @returns {[string, ?string]} The saved state and its reason, or
   *   UNINITIALIZED if none was saved or an UNAVAILABLE state has no limit
   */
  #savedState() {
    if (
      this.#lastState === AccessStates.READY ||
      this.#lastState === AccessStates.UNAUTHENTICATED
    ) {
      return [this.#lastState, null];
    }
    if (this.#lastState === AccessStates.UNAVAILABLE && this.#lastError) {
      return [this.#lastState, this.#lastError];
    }
    return [AccessStates.UNINITIALIZED, null];
  }

  /**
   * Reads the last state and limit saved by #save, ignoring unknown values.
   */
  #readSaved() {
    let saved = null;
    try {
      saved = JSON.parse(Services.prefs.getStringPref(LAST_STATE_PREF, ""));
    } catch {}
    this.#lastState = Object.values(AccessStates).includes(saved?.state)
      ? saved.state
      : null;
    this.#lastError = Object.values(AccessErrors).includes(saved?.error)
      ? saved.error
      : null;
  }

  #save() {
    const value =
      this.#lastState || this.#lastError
        ? JSON.stringify({ state: this.#lastState, error: this.#lastError })
        : "";
    if (value === Services.prefs.getStringPref(LAST_STATE_PREF, "")) {
      return;
    }
    if (value) {
      Services.prefs.setStringPref(LAST_STATE_PREF, value);
    } else {
      Services.prefs.clearUserPref(LAST_STATE_PREF);
    }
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
