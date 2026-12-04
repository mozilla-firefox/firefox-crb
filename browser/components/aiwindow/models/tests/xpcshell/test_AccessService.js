/* Any copyright is dedicated to the Public Domain.
 * http://creativecommons.org/publicdomain/zero/1.0/ */

"use strict";

const { AccessService, AccessStates, AuthStates, dailyBudgetResetsAt } =
  ChromeUtils.importESModule(
    "moz-src:///browser/components/aiwindow/models/AccessService.sys.mjs"
  );
const { AuthProvider } = ChromeUtils.importESModule(
  "moz-src:///browser/components/aiwindow/models/AuthProvider.sys.mjs"
);
const { sinon } = ChromeUtils.importESModule(
  "resource://testing-common/Sinon.sys.mjs"
);

const ENABLED_PREF = "browser.smartwindow.enabled";
const LAST_ERROR_PREF = "browser.smartwindow.access.lastError";

const GUEST_KILL_SWITCH_ERROR = { status: 401, error: 15 };
const GUEST_POOL_HOURLY_BUDGET_ERROR = { status: 429, error: 11 };
const DAILY_CHAT_BUDGET_ERROR = { status: 429, error: 1 };
const RATE_LIMIT_ERROR = { status: 429, error: 2 };

function recordStateChanges() {
  const events = [];
  const listener = ({ detail: { state, prevState } }) =>
    events.push({ state, prevState });
  AccessService.addEventListener("AccessService:StateChanged", listener);
  registerCleanupFunction(() =>
    AccessService.removeEventListener("AccessService:StateChanged", listener)
  );
  return events;
}

add_task(function test_getErrorState() {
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
      AccessService.getErrorState(error),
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

  Services.prefs.setBoolPref(ENABLED_PREF, true);
  Assert.equal(
    AccessService.state,
    AccessStates.READY,
    "Enabling Smart Window initializes the service"
  );
  Assert.ok(!AccessService.hasError);
  Assert.equal(AccessService.until, null);
});

add_task(function test_state_changes() {
  AccessService.reset();
  const events = recordStateChanges();

  AccessService.reportError(GUEST_KILL_SWITCH_ERROR);
  AccessService.reportError(GUEST_KILL_SWITCH_ERROR);
  Assert.deepEqual(
    events,
    [{ state: "guest_kill_switch", prevState: "ready" }],
    "Repeating the same limit is not a change"
  );
  Assert.ok(AccessService.hasError);
  Assert.equal(AccessService.until, Infinity, "The kill switch has no end");

  AccessService.reportError(GUEST_POOL_HOURLY_BUDGET_ERROR);
  Assert.deepEqual(events.at(-1), {
    state: "guest_pool_hourly_budget",
    prevState: "guest_kill_switch",
  });
  Assert.greater(AccessService.until, Date.now());

  AccessService.reportError({ status: 500 });
  Assert.equal(events.length, 2, "An error that is not a limit is ignored");

  AccessService.reportSuccess("memories");
  Assert.deepEqual(
    events.at(-1),
    { state: "ready", prevState: "guest_pool_hourly_budget" },
    "Any success ends the guest pool"
  );

  AccessService.reset();
  Assert.equal(events.length, 3, "Resetting when ready is not a change");
});

add_task(function test_daily_budget_is_chat_only() {
  AccessService.reset();

  AccessService.reportError(DAILY_CHAT_BUDGET_ERROR, "memories");
  Assert.equal(
    AccessService.state,
    AccessStates.READY,
    "Another service type's daily budget does not block chat"
  );

  AccessService.reportError(DAILY_CHAT_BUDGET_ERROR, "ai");
  Assert.equal(AccessService.state, AccessStates.DAILY_CHAT_BUDGET);
  AccessService.reportSuccess("memories");
  Assert.equal(
    AccessService.state,
    AccessStates.DAILY_CHAT_BUDGET,
    "Another service type's success does not end chat's daily budget"
  );
  AccessService.reportSuccess("ai");
  Assert.equal(AccessService.state, AccessStates.READY);
});

add_task(function test_limit_expires() {
  AccessService.reset();
  let now = Date.now();
  AccessService._now = () => now;
  const events = recordStateChanges();

  try {
    AccessService.reportError(RATE_LIMIT_ERROR);
    Assert.equal(AccessService.state, AccessStates.RATE_LIMIT);

    now += 60 * 1000;
    Assert.equal(
      AccessService.state,
      AccessStates.RATE_LIMIT,
      "An ended limit stays until the state is recomputed"
    );

    AccessService.uninit();
    AccessService.init();
    Assert.equal(
      AccessService.state,
      AccessStates.READY,
      "An ended limit is dropped on init"
    );
    Assert.deepEqual(events.at(-1), {
      state: "ready",
      prevState: "uninitialized",
    });
  } finally {
    AccessService._now = () => Date.now();
    AccessService.reset();
  }
});

add_task(function test_last_error_survives_restart() {
  AccessService.reset();

  AccessService.reportError(GUEST_POOL_HOURLY_BUDGET_ERROR);
  const until = AccessService.until;
  AccessService.uninit();
  Assert.equal(AccessService.state, AccessStates.UNINITIALIZED);
  AccessService.init();
  Assert.equal(AccessService.state, AccessStates.GUEST_POOL_HOURLY_BUDGET);
  Assert.equal(AccessService.until, until, "With the same end");

  AccessService.reportError(GUEST_KILL_SWITCH_ERROR);
  AccessService.uninit();
  AccessService.init();
  Assert.equal(AccessService.state, AccessStates.GUEST_KILL_SWITCH);
  Assert.equal(AccessService.until, Infinity, "An unknown end is kept");

  AccessService.reset();
  Assert.ok(
    !Services.prefs.prefHasUserValue(LAST_ERROR_PREF),
    "Nothing is kept once the limit ends"
  );
});

add_task(function test_auth_impl_switch_resets() {
  AccessService.reportError(GUEST_KILL_SWITCH_ERROR);
  AuthProvider.dispatchEvent(new CustomEvent("AuthProvider:ImplSwitched"));
  Assert.equal(
    AccessService.state,
    AccessStates.READY,
    "Another identity starts without the limit"
  );
});

add_task(function test_auth_state() {
  const sandbox = sinon.createSandbox();
  let providerName = null;
  sandbox.stub(AuthProvider, "currentProviderName").get(() => providerName);
  const details = [];
  const listener = ({ detail }) => details.push(detail);
  AccessService.addEventListener("AccessService:StateChanged", listener);

  try {
    Assert.equal(
      AccessService.authState,
      AuthStates.UNKNOWN,
      "No backend selected yet"
    );

    providerName = "guest";
    Assert.equal(AccessService.authState, AuthStates.GUEST);

    providerName = "fxa";
    AuthProvider.dispatchEvent(
      new CustomEvent("AuthProvider:ImplChanged", {
        detail: { providerName },
      })
    );
    Assert.equal(AccessService.authState, AuthStates.FXA);
    Assert.deepEqual(details, [], "A backend change alone fires nothing");

    AccessService.reportError(RATE_LIMIT_ERROR);
    Assert.deepEqual(
      details,
      [{ state: "rate_limit", prevState: "ready", authState: "fxa" }],
      "Access state changes carry the auth state"
    );
  } finally {
    AccessService.removeEventListener("AccessService:StateChanged", listener);
    AccessService.reset();
    sandbox.restore();
  }
});

add_task(function test_disabling_uninitializes() {
  const events = recordStateChanges();
  Services.prefs.setBoolPref(ENABLED_PREF, false);
  Assert.deepEqual(events, [{ state: "uninitialized", prevState: "ready" }]);
  Services.prefs.clearUserPref(ENABLED_PREF);
});

add_task(function test_dailyBudgetResetsAt() {
  // 2026-11-24 15:00 US/Eastern.
  const now = Date.UTC(2026, 10, 24, 20, 0);
  // 2026-11-25 00:20 US/Eastern.
  Assert.equal(dailyBudgetResetsAt(now), Date.UTC(2026, 10, 25, 5, 20));
});
