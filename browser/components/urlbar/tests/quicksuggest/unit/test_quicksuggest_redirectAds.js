/* Any copyright is dedicated to the Public Domain.
 * http://creativecommons.org/publicdomain/zero/1.0/ */

// Tests the `supports_redirect_ads` Merino param and the check that sponsored
// Suggest runs one time for each urlbar session.

"use strict";

const { SEARCH_PARAMS } = MerinoTestUtils;

let gCheckCount = 0;

add_setup(async () => {
  await MerinoTestUtils.server.start();
  await QuickSuggestTestUtils.ensureQuickSuggestInit({
    prefs: [
      ["suggest.quicksuggest.sponsored", true],
      ["quicksuggest.online.available", true],
      ["quicksuggest.online.enabled", true],
    ],
  });
});

function ampFeature() {
  return QuickSuggest.getFeature("AmpSuggestions");
}

function merinoBackend() {
  return QuickSuggest.getFeature("SuggestBackendMerino");
}

function quickSuggestProvider() {
  return ProvidersManager.getInstanceForSap("urlbar").getProvider(
    UrlbarProviderQuickSuggest.name
  );
}

function makeContext(searchString) {
  return createContext(searchString, {
    providers: [UrlbarProviderQuickSuggest.name],
    isPrivate: false,
  });
}

/**
 * Makes `supportsRedirectAds()` count its calls and return a value from
 * `getValue`.
 *
 * @param {() => any} getValue
 */
function setCheck(getValue) {
  gCheckCount = 0;
  MerinoTestUtils.setSupportsRedirectAds(async () => {
    gCheckCount++;
    return getValue();
  });
}

async function doQuery(controller, searchString) {
  await controller.startQuery(makeContext(searchString));
}

function endSession(controller) {
  let context = makeContext("endSession");
  quickSuggestProvider().onSearchSessionEnd(context, controller, {
    selIndex: -1,
    result: { payload: {} },
  });
}

function checkRequests(expected) {
  MerinoTestUtils.server.checkAndClearRequests(
    expected.map(([query, seq, supportsRedirectAds]) => {
      let params = {
        [SEARCH_PARAMS.QUERY]: query,
        [SEARCH_PARAMS.SEQUENCE_NUMBER]: seq,
      };
      params[SEARCH_PARAMS.SUPPORTS_REDIRECT_ADS] = supportsRedirectAds;
      return { params };
    })
  );
}

add_task(async function oneCheckForEachSession() {
  setCheck(() => true);
  let controller = UrlbarTestUtils.mockChildController();

  await doQuery(controller, "aaa");
  await doQuery(controller, "aaab");
  checkRequests([
    ["aaa", 0, "true"],
    ["aaab", 1, "true"],
  ]);
  Assert.equal(gCheckCount, 1, "One check for the session");

  endSession(controller);
  Assert.strictEqual(ampFeature().sessionSupportsRedirectAds, undefined);

  await doQuery(controller, "bbb");
  checkRequests([["bbb", 0, "true"]]);
  Assert.equal(gCheckCount, 2, "A new session checks again");

  endSession(controller);
});

add_task(async function changeAppliesFromNextSession() {
  let value = true;
  setCheck(() => value);
  let controller = UrlbarTestUtils.mockChildController();

  await doQuery(controller, "aaa");
  value = false;
  await doQuery(controller, "aaab");
  checkRequests([
    ["aaa", 0, "true"],
    ["aaab", 1, "true"],
  ]);

  endSession(controller);
  await doQuery(controller, "bbb");
  checkRequests([["bbb", 0, "false"]]);

  endSession(controller);
});

add_task(async function sessionEndsWhileCheckRuns() {
  let { promise, resolve } = Promise.withResolvers();
  setCheck(() => promise);

  let check = ampFeature().checkSessionSupportsRedirectAds();
  endSession(UrlbarTestUtils.mockChildController());
  resolve(true);
  Assert.equal(await check, true, "The caller gets the value");
  Assert.strictEqual(
    ampFeature().sessionSupportsRedirectAds,
    undefined,
    "The value is not kept for the next session"
  );
});

add_task(async function disablingSponsoredClearsValue() {
  setCheck(() => true);
  let controller = UrlbarTestUtils.mockChildController();

  await doQuery(controller, "aaa");
  checkRequests([["aaa", 0, "true"]]);
  Assert.strictEqual(ampFeature().sessionSupportsRedirectAds, true);

  UrlbarPrefs.set("suggest.quicksuggest.sponsored", false);
  Assert.strictEqual(
    ampFeature().sessionSupportsRedirectAds,
    undefined,
    "Disabling sponsored Suggest clears the value"
  );

  await doQuery(controller, "aaab");
  checkRequests([["aaab", 1, undefined]]);
  Assert.equal(gCheckCount, 1, "No check when sponsored Suggest is disabled");

  UrlbarPrefs.set("suggest.quicksuggest.sponsored", true);
  endSession(controller);
});

add_task(async function checkRejects() {
  setCheck(() => Promise.reject(new Error("test")));
  let controller = UrlbarTestUtils.mockChildController();

  await doQuery(controller, "aaa");
  checkRequests([["aaa", 0, "false"]]);

  endSession(controller);
});

add_task(async function valueIsConvertedToBoolean() {
  for (let [value, expected] of [
    ["yes", "true"],
    [1, "true"],
    [0, "false"],
    [null, "false"],
    [undefined, "false"],
  ]) {
    setCheck(() => value);
    let controller = UrlbarTestUtils.mockChildController();
    await doQuery(controller, "aaa");
    checkRequests([["aaa", 0, expected]]);
    endSession(controller);
  }
});

// A query that starts just before the session ends, for example the query for
// a picked search suggestion, must use the current Merino session.
add_task(async function queryJustBeforeSessionEnd() {
  setCheck(() => true);
  let controller = UrlbarTestUtils.mockChildController();

  await doQuery(controller, "aaa");
  let sessionID = merinoBackend().client.sessionID;
  Assert.ok(sessionID, "Session ID exists");

  let queryPromise = merinoBackend().query("aaab", {
    queryContext: makeContext("aaab"),
  });
  endSession(controller);
  await queryPromise;

  let requests = MerinoTestUtils.server.requests.map(
    req => new URLSearchParams(req.queryString)
  );
  Assert.equal(requests.length, 2);
  Assert.equal(requests[1].get(SEARCH_PARAMS.SESSION_ID), sessionID);
  Assert.equal(requests[1].get(SEARCH_PARAMS.SEQUENCE_NUMBER), "1");
  Assert.equal(requests[1].get(SEARCH_PARAMS.SUPPORTS_REDIRECT_ADS), "true");
  MerinoTestUtils.server.reset();
});

// A query that waits for the first check of a session must not fetch if the
// session ends during the check.
add_task(async function sessionEndsWhileQueryWaitsForCheck() {
  let { promise, resolve } = Promise.withResolvers();
  setCheck(() => promise);
  let controller = UrlbarTestUtils.mockChildController();

  let queryPromise = merinoBackend().query("aaa", {
    queryContext: makeContext("aaa"),
  });
  endSession(controller);
  resolve(true);
  Assert.deepEqual(await queryPromise, [], "No suggestions");
  checkRequests([]);

  setCheck(() => true);
  await doQuery(controller, "bbb");
  checkRequests([["bbb", 0, "true"]]);
  endSession(controller);
});

add_task(async function queryCanceledWhileWaitingForCheck() {
  let { promise, resolve } = Promise.withResolvers();
  setCheck(() => promise);
  let controller = UrlbarTestUtils.mockChildController();

  let context = makeContext("aaa");
  let queryPromise = merinoBackend().query("aaa", { queryContext: context });
  context.canceled = true;
  resolve(true);
  Assert.deepEqual(await queryPromise, [], "No suggestions");
  checkRequests([]);
  endSession(controller);
});
