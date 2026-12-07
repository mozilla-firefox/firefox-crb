/* Any copyright is dedicated to the Public Domain.
 * http://creativecommons.org/publicdomain/zero/1.0/ */

"use strict";

const { AccessService, AccessStates, AccessReasons, AuthStates } =
  ChromeUtils.importESModule(
    "moz-src:///browser/components/aiwindow/models/AccessService.sys.mjs"
  );
const { AuthProvider } = ChromeUtils.importESModule(
  "moz-src:///browser/components/aiwindow/models/AuthProvider.sys.mjs"
);
const { FxaSignedInWatcher } = ChromeUtils.importESModule(
  "moz-src:///browser/components/aiwindow/models/auth/FxaSignedInWatcher.sys.mjs"
);
const { sinon } = ChromeUtils.importESModule(
  "resource://testing-common/Sinon.sys.mjs"
);

const ENABLED_PREF = "browser.smartwindow.enabled";
const LAST_ERROR_PREF = "browser.smartwindow.access.lastError";
const TOU_PREF = "browser.smartwindow.tos.consentTime";

const GUEST_KILL_SWITCH_ERROR = { status: 401, error: 15 };
const GUEST_POOL_HOURLY_BUDGET_ERROR = { status: 429, error: 11 };
const DAILY_CHAT_BUDGET_ERROR = { status: 429, error: 1 };
const RATE_LIMIT_ERROR = { status: 429, error: 2 };

let signedIn = true;
const sandbox = sinon.createSandbox();
sandbox.stub(AuthProvider, "signedIn").get(() => signedIn);
sandbox.stub(AuthProvider, "getProviderName").resolves("guest");
registerCleanupFunction(() => {
  sandbox.restore();
  Services.prefs.clearUserPref(TOU_PREF);
  Services.prefs.clearUserPref(LAST_ERROR_PREF);
});

function recordStateChanges() {
  const events = [];
  const listener = ({ detail: { state, prevState, reason } }) =>
    events.push({ state, prevState, reason });
  AccessService.addEventListener("AccessService:StateChanged", listener);
  registerCleanupFunction(() =>
    AccessService.removeEventListener("AccessService:StateChanged", listener)
  );
  return events;
}

function notifyFxaChanged() {
  FxaSignedInWatcher.dispatchEvent(
    new Event("FxaSignedInWatcher:StateChanged")
  );
}

add_setup(function () {
  Services.prefs.setIntPref(TOU_PREF, 1735689600);
});

add_task(function test_getErrorReason() {
  const cases = [
    [{ status: 404, error: 15 }, "guest_kill_switch"],
    [GUEST_KILL_SWITCH_ERROR, "guest_kill_switch"],
    [{ status: 403, error: 4 }, "max_signed_in_users"],
    [{ status: 403, error: 12 }, "max_guests"],
    [GUEST_POOL_HOURLY_BUDGET_ERROR, "guest_pool_hourly_budget"],
    [DAILY_CHAT_BUDGET_ERROR, "daily_chat_budget"],
    [RATE_LIMIT_ERROR, "rate_limit"],
    // Streamed errors arrive as an SSE event with no status.
    [{ error: 11 }, "guest_pool_hourly_budget"],
    [{ metadata: { errorMessage: 2 } }, "rate_limit"],
    [{ status: 400, error: 8 }, null],
    [{ status: 401 }, null],
    [null, null],
  ];
  for (const [error, expected] of cases) {
    Assert.equal(
      AccessService.getErrorReason(error),
      expected,
      `${JSON.stringify(error)} is ${expected}`
    );
  }
});

add_task(function test_isRetryable() {
  Assert.ok(AccessService.isRetryable(RATE_LIMIT_ERROR));
  Assert.ok(AccessService.isRetryable({ status: 429, error: 5 }));
  Assert.ok(!AccessService.isRetryable(DAILY_CHAT_BUDGET_ERROR));
  Assert.ok(!AccessService.isRetryable(GUEST_POOL_HOURLY_BUDGET_ERROR));
  Assert.ok(!AccessService.isRetryable({ status: 403, error: 4 }));
});

add_task(function test_uninitialized_until_init() {
  Services.prefs.setBoolPref(ENABLED_PREF, false);
  AccessService.init();
  Assert.equal(
    AccessService.state,
    AccessStates.UNINITIALIZED,
    "Smart Window being disabled keeps the service uninitialized"
  );
  Assert.equal(AccessService.reason, null);

  Services.prefs.setBoolPref(ENABLED_PREF, true);
  Assert.equal(
    AccessService.state,
    AccessStates.READY,
    "Enabling Smart Window initializes the service"
  );
  Assert.equal(AccessService.reason, null);
});

add_task(function test_unauthenticated() {
  const events = recordStateChanges();

  signedIn = false;
  notifyFxaChanged();
  Services.prefs.clearUserPref(TOU_PREF);
  signedIn = true;
  AuthProvider.dispatchEvent(new CustomEvent("AuthProvider:ImplChanged"));
  Services.prefs.setIntPref(TOU_PREF, 1735689600);

  Assert.deepEqual(events, [
    { state: "unauthenticated", prevState: "ready", reason: "signed_out" },
    { state: "unauthenticated", prevState: "unauthenticated", reason: "both" },
    {
      state: "unauthenticated",
      prevState: "unauthenticated",
      reason: "no_consent",
    },
    { state: "ready", prevState: "unauthenticated", reason: null },
  ]);
});

add_task(function test_unauthenticated_comes_before_a_limit() {
  AccessService.reportError(RATE_LIMIT_ERROR);
  Assert.equal(AccessService.state, AccessStates.UNAVAILABLE);
  Assert.equal(AccessService.reason, AccessReasons.RATE_LIMIT);

  signedIn = false;
  AuthProvider.dispatchEvent(new Event("AuthProvider:Logout"));
  Assert.equal(AccessService.state, AccessStates.UNAUTHENTICATED);
  Assert.equal(AccessService.reason, AccessReasons.SIGNED_OUT);

  signedIn = true;
  notifyFxaChanged();
  Assert.equal(
    AccessService.state,
    AccessStates.UNAVAILABLE,
    "The limit is back once the user is signed in"
  );
  AccessService.reportSuccess();
});

add_task(function test_state_changes() {
  AccessService.reportSuccess();
  const events = recordStateChanges();

  AccessService.reportError(RATE_LIMIT_ERROR);
  AccessService.reportError(RATE_LIMIT_ERROR);
  Assert.deepEqual(
    events,
    [{ state: "unavailable", prevState: "ready", reason: "rate_limit" }],
    "Repeating the same limit is not a change"
  );

  AccessService.reportError(GUEST_POOL_HOURLY_BUDGET_ERROR);
  Assert.deepEqual(
    events.at(-1),
    {
      state: "unavailable",
      prevState: "unavailable",
      reason: "guest_pool_hourly_budget",
    },
    "Another limit changes the reason"
  );

  AccessService.reportError({ status: 500 });
  Assert.equal(events.length, 2, "An error that is not a limit is ignored");

  AccessService.reportSuccess("memories");
  Assert.deepEqual(
    events.at(-1),
    { state: "ready", prevState: "unavailable", reason: null },
    "Any success ends the guest pool"
  );

  AccessService.reportSuccess();
  Assert.equal(events.length, 3, "A success when ready is not a change");
});

add_task(function test_daily_budget_is_chat_only() {
  AccessService.reportSuccess();

  AccessService.reportError(DAILY_CHAT_BUDGET_ERROR, "memories");
  Assert.equal(
    AccessService.state,
    AccessStates.READY,
    "Another service type's daily budget does not block chat"
  );

  AccessService.reportError(DAILY_CHAT_BUDGET_ERROR, "ai");
  Assert.equal(AccessService.reason, AccessReasons.DAILY_CHAT_BUDGET);
  AccessService.reportSuccess("memories");
  Assert.equal(
    AccessService.reason,
    AccessReasons.DAILY_CHAT_BUDGET,
    "Another service type's success does not end chat's daily budget"
  );
  AccessService.reportSuccess("ai");
  Assert.equal(AccessService.state, AccessStates.READY);
});

add_task(function test_limit_lasts_until_success() {
  AccessService.reportSuccess();

  AccessService.reportError(RATE_LIMIT_ERROR);
  AccessService.uninit();
  Assert.equal(AccessService.state, AccessStates.UNINITIALIZED);
  AccessService.init();
  Assert.equal(
    AccessService.reason,
    AccessReasons.RATE_LIMIT,
    "The limit survives a restart"
  );

  AccessService.reportSuccess();
  Assert.equal(AccessService.state, AccessStates.READY);
  Assert.ok(
    !Services.prefs.prefHasUserValue(LAST_ERROR_PREF),
    "Nothing is kept once the limit ends"
  );

  Services.prefs.setStringPref(LAST_ERROR_PREF, "not_a_limit");
  AccessService.uninit();
  AccessService.init();
  Assert.equal(
    AccessService.state,
    AccessStates.READY,
    "An unknown saved value is ignored"
  );
  Services.prefs.clearUserPref(LAST_ERROR_PREF);
});

add_task(function test_auth_impl_switch_resets() {
  AccessService.reportError(RATE_LIMIT_ERROR);
  AuthProvider.dispatchEvent(new CustomEvent("AuthProvider:ImplSwitched"));
  Assert.equal(
    AccessService.state,
    AccessStates.READY,
    "Another identity starts without the limit"
  );
});

add_task(function test_guest_identity_limits() {
  for (const [error, reason] of [
    [GUEST_KILL_SWITCH_ERROR, AccessReasons.GUEST_KILL_SWITCH],
    [{ status: 403, error: 12 }, AccessReasons.MAX_GUESTS],
  ]) {
    AccessService.reportSuccess();
    signedIn = false;
    AccessService.reportError(error);
    Assert.equal(
      AccessService.state,
      AccessStates.UNAVAILABLE,
      `${reason} comes before unauthenticated`
    );
    Assert.equal(AccessService.reason, reason);

    AuthProvider.dispatchEvent(new CustomEvent("AuthProvider:ImplSwitched"));
    Assert.equal(
      AccessService.reason,
      reason,
      `${reason} survives the switch to the account backend`
    );

    signedIn = true;
    notifyFxaChanged();
    Assert.equal(
      AccessService.state,
      AccessStates.READY,
      `${reason} does not apply once signed in`
    );
    Assert.ok(
      !Services.prefs.prefHasUserValue(LAST_ERROR_PREF),
      `${reason} is cleared on sign-in`
    );

    signedIn = false;
    notifyFxaChanged();
    Assert.equal(
      AccessService.reason,
      AccessReasons.SIGNED_OUT,
      `${reason} does not come back after signing out`
    );
    signedIn = true;
    notifyFxaChanged();
  }
  AccessService.reportSuccess();
});

add_task(function test_auth_state() {
  const providerSandbox = sinon.createSandbox();
  let providerName = null;
  providerSandbox
    .stub(AuthProvider, "currentProviderName")
    .get(() => providerName);
  const details = [];
  const listener = ({ detail }) => details.push(detail);
  AccessService.addEventListener("AccessService:StateChanged", listener);

  try {
    Assert.equal(
      AccessService.authState,
      AuthStates.UNKNOWN,
      "No backend selected yet"
    );

    providerName = "fxa";
    AuthProvider.dispatchEvent(new CustomEvent("AuthProvider:ImplChanged"));
    Assert.equal(AccessService.authState, AuthStates.FXA);
    Assert.deepEqual(details, [], "A backend change alone fires nothing");

    AccessService.reportError(RATE_LIMIT_ERROR);
    Assert.deepEqual(
      details,
      [
        {
          state: "unavailable",
          prevState: "ready",
          reason: "rate_limit",
          authState: "fxa",
        },
      ],
      "State changes carry the auth state"
    );
  } finally {
    AccessService.removeEventListener("AccessService:StateChanged", listener);
    AccessService.reportSuccess();
    providerSandbox.restore();
  }
});

add_task(function test_disabling_uninitializes() {
  const events = recordStateChanges();
  Services.prefs.setBoolPref(ENABLED_PREF, false);
  Assert.deepEqual(events, [
    { state: "uninitialized", prevState: "ready", reason: null },
  ]);
  Services.prefs.clearUserPref(ENABLED_PREF);
});
