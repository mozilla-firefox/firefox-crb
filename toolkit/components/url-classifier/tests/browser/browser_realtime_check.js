/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

"use strict";

requestLongerTimeout(3);

const SJS_URL = "http://mochi.test:8888/" + TEST_PATH + "searchHashesV5.sjs";
const MALWARE_HOST = "malware.example.com/";
const MALWARE_URL = "https://malware.example.com/";
const TEST1_HOST = "test1.example.com/";
const TEST1_URL = "https://test1.example.com/";
const TEST2_URL = "https://test2.example.com/";
const UNLISTED_URL = "https://example.org/";
// Listed by moztest-malware-simple, which blocks without a completion.
const LOCALLY_LISTED_URL =
  "https://www.itisatrap.org/firefox/its-an-attack.html";
const PAGE_PATH = TEST_PATH + "page.html";
const MALWARE_TABLES = "test-google5-malware-proto,moztest-malware-simple";

const { UrlClassifierTestUtils } = ChromeUtils.importESModule(
  "resource://testing-common/UrlClassifierTestUtils.sys.mjs"
);

const dbService = Cc["@mozilla.org/url-classifier/dbservice;1"].getService(
  Ci.nsIUrlClassifierDBService
);

async function sjs(query) {
  let response = await fetch(SJS_URL + "?" + query);
  return response.text();
}

async function requestCount() {
  return Number(await sjs("action=count"));
}

async function expectOneRequest() {
  await TestUtils.waitForCondition(
    async () => (await requestCount()) >= 1,
    "Waiting for the real-time request"
  );
  is(await requestCount(), 1, "One real-time request is sent");
}

// Resolves with the verdict of the local lists for the URL.
function classifyLocal(url) {
  let principal = Services.scriptSecurityManager.createContentPrincipal(
    Services.io.newURI(url),
    {}
  );
  return new Promise(resolve => {
    Cc["@mozilla.org/url-classifier/dbservice;1"]
      .getService(Ci.nsIURIClassifier)
      .classify(principal, code => resolve(code));
  });
}

async function setupTask(name, ...v5Entry) {
  await SpecialPowers.pushPrefEnv({
    set: [
      [
        "browser.safebrowsing.provider.google5.gethashURL",
        `${SJS_URL}?t=${name}-${Date.now()}&`,
      ],
    ],
  });
  await UrlClassifierTestUtils.addTestV5Entry(...v5Entry);
  dbService.clearCache();
  Services.cache2.clear();
  await sjs("action=reset");
}

async function cleanupTask() {
  dbService.clearCache();
  await sjs("action=reset");
  UrlClassifierTestUtils.cleanupTestV5Entry();
  await SpecialPowers.popPrefEnv();
}

async function openBlocked(url, error = "malwareBlocked", win = window) {
  let tab = BrowserTestUtils.addTab(win.gBrowser, url);
  await BrowserTestUtils.waitForContentEvent(
    tab.linkedBrowser,
    "AboutBlockedLoaded",
    true,
    undefined,
    true
  );
  ok(
    tab.linkedBrowser.documentURI.spec.includes("e=" + error),
    `${url} is blocked with ${error}`
  );
  return tab;
}

async function expectBlocked(url, error = "malwareBlocked", win = window) {
  BrowserTestUtils.removeTab(await openBlocked(url, error, win));
}

async function expectLoaded(url) {
  let tab = BrowserTestUtils.addTab(gBrowser, url);
  await BrowserTestUtils.browserLoaded(tab.linkedBrowser, false, url);
  is(tab.linkedBrowser.documentURI.spec, url, `${url} is not blocked`);
  BrowserTestUtils.removeTab(tab);
}

add_setup(async function () {
  await SpecialPowers.pushPrefEnv({
    set: [
      ["browser.safebrowsing.realTime.enabled", true],
      ["browser.safebrowsing.globalCache.enabled", true],
      ["browser.safebrowsing.provider.google5.enabled", true],
      [
        "browser.safebrowsing.provider.google5.excludeFromGoogleSafeBrowsingKeyCheck",
        true,
      ],
      ["browser.safebrowsing.realTime.simulation.enabled", false],
      ["browser.safebrowsing.provider.test.disableBackoff", false],
    ],
  });
  await UrlClassifierTestUtils.useRealTimeTestRelay(SJS_URL);
  registerCleanupFunction(() =>
    UrlClassifierTestUtils.cleanupRealTimeTestRelay()
  );
});

add_task(async function test_unsafe_malware_blocked() {
  await setupTask("unsafe_malware");

  await expectBlocked(TEST1_URL);
  is(await requestCount(), 1, "One real-time request is sent");

  await cleanupTask();
});

add_task(async function test_unsafe_phishing_blocked() {
  await setupTask("unsafe_phishing");

  await expectBlocked(TEST2_URL, "deceptiveBlocked");

  await cleanupTask();
});

add_task(async function test_multiple_threat_types_use_priority() {
  await setupTask("multiple_threat_types");
  await sjs("action=setHost&host=" + TEST1_HOST + "&type=2,1");

  await expectBlocked(TEST1_URL);

  await cleanupTask();
});

add_task(async function test_negative_cache_hit_no_request() {
  await setupTask("negative_cache");

  await expectLoaded(UNLISTED_URL);
  await expectLoaded(UNLISTED_URL);
  is(await requestCount(), 1, "The second load is answered from the cache");

  await cleanupTask();
});

add_task(async function test_positive_cache_hit_no_request() {
  await setupTask("positive_cache");

  await expectBlocked(TEST1_URL);
  await expectBlocked(TEST1_URL);
  is(await requestCount(), 1, "The second load is answered from the cache");

  await cleanupTask();
});

add_task(async function test_cache_expiry_resends() {
  await setupTask("cache_expiry");

  await expectLoaded(UNLISTED_URL);
  dbService.expireSearchHashesCache();
  await expectLoaded(UNLISTED_URL);
  is(await requestCount(), 2, "An expired entry is requested again");

  await cleanupTask();
});

add_task(async function test_globalcache_hit_skips_request() {
  await setupTask("globalcache_hit", TEST1_HOST);

  await expectLoaded(TEST1_URL);
  is(await requestCount(), 0, "No request for a Global Cache hit");

  await cleanupTask();
});

add_task(async function test_globalcache_unavailable_uses_local_lists() {
  await setupTask("globalcache_unavailable");
  await SpecialPowers.pushPrefEnv({
    set: [["urlclassifier.globalCacheTable", "test-missing-globalcache-proto"]],
  });

  await expectLoaded(UNLISTED_URL);
  is(await requestCount(), 0, "No request without the Global Cache");

  await expectBlocked(MALWARE_URL);

  await SpecialPowers.popPrefEnv();
  await cleanupTask();
});

add_task(async function test_disabled_feature_not_blocked() {
  await setupTask("disabled_feature");
  await SpecialPowers.pushPrefEnv({
    set: [["browser.safebrowsing.malware.enabled", false]],
  });

  await expectLoaded(TEST1_URL);
  is(await requestCount(), 1, "The real-time request is still sent");

  await SpecialPowers.popPrefEnv();
  await cleanupTask();
});

add_task(async function test_non_public_host_uses_local_lists() {
  await setupTask("non_public_host");

  await expectLoaded("http://mochi.test:8888/" + PAGE_PATH);
  await expectLoaded("http://127.0.0.1:8888/" + PAGE_PATH);
  is(await requestCount(), 0, "No request for a non-public host");

  await cleanupTask();
});

add_task(async function test_multi_batch_safe() {
  await setupTask("multi_batch_safe");
  await SpecialPowers.pushPrefEnv({
    set: [["browser.safebrowsing.realTime.noiseEntryCount", 29]],
  });

  await expectLoaded("https://example.org/" + PAGE_PATH);
  let log = JSON.parse(await sjs("action=log"));
  Assert.greater(log.length, 1, "The prefixes are split across requests");
  ok(
    log.every(prefixCount => prefixCount <= 30),
    "No request carries more than 30 prefixes"
  );

  await SpecialPowers.popPrefEnv();
  await cleanupTask();
});

add_task(async function test_multi_batch_unsafe_with_partial_failure() {
  await setupTask("multi_batch_unsafe");
  await SpecialPowers.pushPrefEnv({
    set: [["browser.safebrowsing.realTime.noiseEntryCount", 29]],
  });
  await sjs("action=setMode&mode=error-unless-hit");

  await expectBlocked("https://test1.example.com/" + PAGE_PATH);

  await SpecialPowers.popPrefEnv();
  await cleanupTask();
});

add_task(async function test_classify_does_not_use_realtime() {
  await setupTask("classify_local_only");
  is(
    await classifyLocal(TEST1_URL),
    Cr.NS_OK,
    "Classify() only checks the local lists"
  );
  is(await requestCount(), 0, "Classify() sends no real-time request");
  await cleanupTask();
});

add_task(async function test_classify_realtime_unavailable() {
  let classifier = Cc["@mozilla.org/url-classifier/dbservice;1"].getService(
    Ci.nsIURIClassifier
  );
  ok(
    !classifier.classifyRealTime(
      Services.scriptSecurityManager.getSystemPrincipal(),
      () => {}
    ),
    "No real-time check for the system principal"
  );
  await SpecialPowers.pushPrefEnv({
    set: [["browser.safebrowsing.realTime.enabled", false]],
  });
  ok(
    !classifier.classifyRealTime(
      Services.scriptSecurityManager.createContentPrincipal(
        Services.io.newURI(TEST1_URL),
        {}
      ),
      () => {}
    ),
    "No real-time check with real-time mode off"
  );
  await SpecialPowers.popPrefEnv();
});

add_task(async function test_realtime_safe_does_not_unblock_local_hit() {
  await setupTask("safe_vs_local");
  await SpecialPowers.pushPrefEnv({
    set: [["urlclassifier.malwareTable", MALWARE_TABLES]],
  });
  await expectBlocked(LOCALLY_LISTED_URL);
  await expectOneRequest();
  await SpecialPowers.popPrefEnv();
  await cleanupTask();
});

add_task(async function test_local_hit_does_not_wait_for_realtime() {
  await setupTask("local_no_wait");
  await SpecialPowers.pushPrefEnv({
    set: [
      ["urlclassifier.malwareTable", MALWARE_TABLES],
      ["browser.safebrowsing.realTime.ohttpTimeout_ms", 60000],
    ],
  });
  await sjs("action=setMode&mode=hang");
  await expectBlocked(LOCALLY_LISTED_URL);
  await expectOneRequest();
  await sjs("action=release");
  await SpecialPowers.popPrefEnv();
  await cleanupTask();
});

add_task(async function test_clean_page_waits_for_realtime() {
  await setupTask("clean_waits", TEST1_HOST);
  await SpecialPowers.pushPrefEnv({
    set: [["browser.safebrowsing.realTime.ohttpTimeout_ms", 60000]],
  });
  await sjs("action=setMode&mode=hang");
  let tab = BrowserTestUtils.addTab(gBrowser, UNLISTED_URL);
  let loaded = false;
  let loadPromise = BrowserTestUtils.browserLoaded(
    tab.linkedBrowser,
    false,
    UNLISTED_URL
  ).then(() => (loaded = true));
  await expectOneRequest();
  is(
    await classifyLocal(UNLISTED_URL),
    Cr.NS_OK,
    "The local lists have answered for the page"
  );
  await expectLoaded(TEST1_URL);
  ok(!loaded, "The page waits for the real-time verdict");
  await sjs("action=release");
  await loadPromise;
  BrowserTestUtils.removeTab(tab);
  await SpecialPowers.popPrefEnv();
  await cleanupTask();
});

add_task(async function test_unsure_loads_page() {
  for (let mode of ["error-once", "empty-once", "malformed-once"]) {
    await setupTask("unsure_" + mode);
    await sjs("action=setMode&mode=" + mode);
    await expectLoaded(TEST1_URL);
    is(await requestCount(), 1, `${mode}: one request, no fallback request`);
    await cleanupTask();
  }
});

add_task(async function test_response_without_cache_duration_blocks() {
  await setupTask("no_cache_duration");
  await sjs("action=setMode&mode=no-duration-once");
  await expectBlocked(TEST1_URL);
  is(await requestCount(), 1, "One real-time request is sent");
  await expectBlocked(TEST1_URL);
  is(
    await requestCount(),
    2,
    "The response without cache_duration is not cached"
  );
  await cleanupTask();
});

add_task(async function test_timeout_loads_page() {
  await setupTask("timeout");
  await SpecialPowers.pushPrefEnv({
    set: [["browser.safebrowsing.realTime.ohttpTimeout_ms", 500]],
  });
  await sjs("action=setMode&mode=hang");
  await expectLoaded(TEST1_URL);
  await sjs("action=release");
  await SpecialPowers.popPrefEnv();
  await cleanupTask();
});

add_task(async function test_unsure_keeps_local_verdict() {
  await setupTask("unsure_local");
  await SpecialPowers.pushPrefEnv({
    set: [["urlclassifier.malwareTable", MALWARE_TABLES]],
  });
  await sjs("action=setMode&mode=error-unless-hit");
  await expectBlocked(LOCALLY_LISTED_URL);
  await SpecialPowers.popPrefEnv();
  await cleanupTask();
});

add_task(async function test_shared_cache_answers_both_checks() {
  await setupTask("shared_cache");
  await expectBlocked(MALWARE_URL);
  let count = await requestCount();
  await expectBlocked(MALWARE_URL);
  is(await requestCount(), count, "The second load sends no request");
  await cleanupTask();
});

add_task(async function test_redirect_to_unsafe_host_blocked() {
  await setupTask("redirect");
  await expectBlocked(
    "https://example.org/" +
      TEST_PATH +
      "redirect.sjs?" +
      encodeURIComponent(TEST1_URL)
  );
  await cleanupTask();
});

add_task(async function test_redirect_from_unsafe_host_blocked() {
  await setupTask("redirect_from");
  await expectBlocked(
    TEST1_URL + TEST_PATH + "redirect.sjs?" + encodeURIComponent(UNLISTED_URL)
  );
  await cleanupTask();
});

add_task(async function test_tab_closed_while_realtime_pending() {
  await setupTask("tab_closed");
  await SpecialPowers.pushPrefEnv({
    set: [["browser.safebrowsing.realTime.ohttpTimeout_ms", 60000]],
  });
  await sjs("action=setMode&mode=hang");
  let tab = BrowserTestUtils.addTab(gBrowser, TEST1_URL);
  await expectOneRequest();
  BrowserTestUtils.removeTab(tab);
  await sjs("action=release");
  await expectBlocked(TEST1_URL);
  await SpecialPowers.popPrefEnv();
  await cleanupTask();
});

add_task(async function test_bypass_classifier_after_realtime_block() {
  await setupTask("bypass");
  let tab = await openBlocked(TEST1_URL);
  let loaded = BrowserTestUtils.browserLoaded(
    tab.linkedBrowser,
    false,
    TEST1_URL
  );
  tab.linkedBrowser.loadURI(Services.io.newURI(TEST1_URL), {
    flags: Ci.nsIWebNavigation.LOAD_FLAGS_BYPASS_CLASSIFIER,
    triggeringPrincipal: Services.scriptSecurityManager.getSystemPrincipal(),
  });
  await loaded;
  is(await requestCount(), 1, "The bypassed load sends no request");
  BrowserTestUtils.removeTab(tab);
  await cleanupTask();
});

add_task(async function test_safe_browsing_permission_skips_realtime() {
  await setupTask("permission");
  await SpecialPowers.pushPermissions([
    { type: "safe-browsing", allow: true, context: TEST1_URL },
  ]);
  await expectLoaded(TEST1_URL);
  is(await requestCount(), 0, "No request for an allowed site");
  await SpecialPowers.popPermissions();
  await cleanupTask();
});

add_task(async function test_path_and_query_on_listed_host_blocked() {
  await setupTask("path_query");
  await expectBlocked(TEST1_URL + "dir/page.html?q=1");
  await cleanupTask();
});

add_task(async function test_private_window_blocked() {
  await setupTask("private");
  let win = await BrowserTestUtils.openNewBrowserWindow({ private: true });
  await expectBlocked(TEST1_URL, "malwareBlocked", win);
  await BrowserTestUtils.closeWindow(win);
  await cleanupTask();
});

add_task(async function test_concurrent_loads_blocked() {
  await setupTask("concurrent");
  await Promise.all([expectBlocked(TEST1_URL), expectBlocked(TEST1_URL)]);
  await cleanupTask();
});
