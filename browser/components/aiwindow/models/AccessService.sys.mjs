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
// Keeps the last refusal across restarts, so the state is right before the
// next request.
const LAST_ERROR_PREF = "browser.smartwindow.access.lastError";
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
 *  AccessReasons for why the state is UNAUTHENTICATED or UNAVAILABLE.
 * @property {string} UNINITIALIZED
 *  The service has not been initialized, or Smart Window is disabled.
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
 * @typedef {object} AccessReasons
 *  Why the state is UNAUTHENTICATED or UNAVAILABLE.
 * @property {string} SIGNED_OUT
 *  UNAUTHENTICATED: the user accepted the Terms of Use but is not signed in.
 * @property {string} NO_CONSENT
 *  UNAUTHENTICATED: the user is signed in but has not accepted the Terms of
 *  Use.
 * @property {string} BOTH
 *  UNAUTHENTICATED: the user is not signed in and has not accepted the Terms
 *  of Use.
 * @property {string} GUEST_KILL_SWITCH
 *  UNAVAILABLE: guest access is turned off for every guest. Applies while the
 *  user is not signed in, who needs a Mozilla account instead.
 * @property {string} MAX_SIGNED_IN_USERS
 *  UNAVAILABLE: MLPA has as many signed-in users as it allows. Only blocks new
 *  users.
 * @property {string} MAX_GUESTS
 *  UNAVAILABLE: MLPA gave out all the guest identities it allows. Only blocks
 *  new guests, so applies while the user is not signed in.
 * @property {string} GUEST_POOL_HOURLY_BUDGET
 *  UNAVAILABLE: guests used up the hourly budget they share.
 * @property {string} DAILY_CHAT_BUDGET
 *  UNAVAILABLE: the user used up their daily chat budget.
 * @property {string} RATE_LIMIT
 *  UNAVAILABLE: too many requests in a short time.
 */
export const AccessReasons = Object.freeze({
  SIGNED_OUT: "signed_out",
  NO_CONSENT: "no_consent",
  BOTH: "both",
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
  [MLPAErrors.DAILY_BUDGET_EXCEEDED, AccessReasons.DAILY_CHAT_BUDGET],
  [MLPAErrors.RATE_LIMITED, AccessReasons.RATE_LIMIT],
  [MLPAErrors.MAX_USERS_REACHED, AccessReasons.MAX_SIGNED_IN_USERS],
  [
    MLPAErrors.GUEST_POOL_BUDGET_EXCEEDED,
    AccessReasons.GUEST_POOL_HOURLY_BUDGET,
  ],
  [MLPAErrors.GUEST_CAP_REACHED, AccessReasons.MAX_GUESTS],
  [MLPAErrors.GUESTS_DISABLED, AccessReasons.GUEST_KILL_SWITCH],
]);

const MLPA_REASONS = new Set(MLPA_CODES.values());

// Limits that stop a user who is not signed in from using Smart Window as a
// guest. They are shown instead of UNAUTHENTICATED, so the user learns why they
// have to sign in, and are cleared once they do. When guest access fails,
// Smart Window falls back to Mozilla accounts, which does not clear them.
const GUEST_IDENTITY_LIMITS = new Set([
  AccessReasons.GUEST_KILL_SWITCH,
  AccessReasons.MAX_GUESTS,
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
 *  detail: { state, prevState, reason, authState }
 */
class AccessServiceSingleton extends EventTarget {
  #state = AccessStates.UNINITIALIZED;
  #reason = null;
  #initialized = false;

  /**
   * The limit MLPA last refused a request for, from AccessReasons.
   *
   * @type {?string}
   */
  #lastError = null;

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
   * @returns {?string} Why the state is UNAUTHENTICATED or UNAVAILABLE, from
   *   AccessReasons, or null in the other states.
   */
  get reason() {
    return this.#reason;
  }

  /**
   * @returns {string} The current state from AuthStates.
   */
  get authState() {
    return lazy.AuthProvider.currentProviderName ?? AuthStates.UNKNOWN;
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
    // Chooses the auth backend, which fires ImplChanged, so whether the user
    // is signed in is known.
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
   * @returns {?string} A limit from AccessReasons, or null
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
    return !reason || reason === AccessReasons.RATE_LIMIT;
  }

  /**
   * Records a request MLPA refused because of a limit.
   *
   * @param {object} error
   * @param {string} [serviceType] The MLPA service type of the request
   * @returns {?string} The limit from AccessReasons, or null if the error is
   *   not a limit
   */
  reportError(error, serviceType = lazy.SERVICE_TYPES.AI) {
    const reason = this.getErrorReason(error);
    if (
      reason &&
      (reason !== AccessReasons.DAILY_CHAT_BUDGET ||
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
      (this.#lastError !== AccessReasons.DAILY_CHAT_BUDGET ||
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
   * @param {?string} reason A limit from AccessReasons, or null
   */
  #setLastError(reason) {
    this.#lastError = reason;
    if (reason) {
      Services.prefs.setStringPref(LAST_ERROR_PREF, reason);
    } else {
      Services.prefs.clearUserPref(LAST_ERROR_PREF);
    }
    this.#updateState();
  }

  #updateState() {
    this.#setState(...this.#computeState());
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
    const { signedIn } = lazy.AuthProvider;
    const guestIdentityLimit = GUEST_IDENTITY_LIMITS.has(this.#lastError);
    if (guestIdentityLimit && !signedIn) {
      return [AccessStates.UNAVAILABLE, this.#lastError];
    }
    const denialReason = lazy.AuthProvider.getDenialReason(signedIn);
    if (denialReason !== "none") {
      return [AccessStates.UNAUTHENTICATED, denialReason];
    }
    if (this.#lastError && !guestIdentityLimit) {
      return [AccessStates.UNAVAILABLE, this.#lastError];
    }
    return [AccessStates.READY, null];
  }

  /**
   * @param {string} state A state from AccessStates
   * @param {?string} reason A reason from AccessReasons
   */
  #setState(state, reason) {
    if (state === this.#state && reason === this.#reason) {
      return;
    }
    const prevState = this.#state;
    this.#state = state;
    this.#reason = reason;
    this.dispatchEvent(
      new CustomEvent("AccessService:StateChanged", {
        detail: { state, prevState, reason, authState: this.authState },
      })
    );
  }

  /**
   * @returns {?string} The saved limit from AccessReasons, or null
   */
  #readLastError() {
    const reason = Services.prefs.getStringPref(LAST_ERROR_PREF, "");
    return MLPA_REASONS.has(reason) ? reason : null;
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
