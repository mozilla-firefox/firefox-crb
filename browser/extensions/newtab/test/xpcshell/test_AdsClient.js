/* Any copyright is dedicated to the Public Domain.
   http://creativecommons.org/publicdomain/zero/1.0/ */

"use strict";

const { NimbusTestUtils } = ChromeUtils.importESModule(
  "resource://testing-common/NimbusTestUtils.sys.mjs"
);

const lazy = {};
ChromeUtils.defineESModuleGetters(lazy, {
  _AdsClient: "resource://newtab/lib/AdsClient.sys.mjs",
  AdsClient: "resource://newtab/lib/AdsClient.sys.mjs",
  AsyncShutdown: "resource://gre/modules/AsyncShutdown.sys.mjs",
  MozAdsClientBuilder:
    "moz-src:///toolkit/components/uniffi-bindgen-gecko-js/components/generated/RustAdsClient.sys.mjs",
  MozAdsEnvironment:
    "moz-src:///toolkit/components/uniffi-bindgen-gecko-js/components/generated/RustAdsClient.sys.mjs",
  sinon: "resource://testing-common/Sinon.sys.mjs",
  TestUtils: "resource://testing-common/TestUtils.sys.mjs",
});

const PREF_ENDPOINT = "browser.newtabpage.activity-stream.unifiedAds.endpoint";
const PREF_UNIFIED_ADS_ADSCLIENT_ENABLED = "unifiedAds.adsClient.enabled";
const PREF_BLOCKED_LIST = "unifiedAds.blockedAds";

NimbusTestUtils.init(this);

let gSandbox;
add_setup(() => {
  gSandbox = lazy.sinon.createSandbox();
  registerCleanupFunction(() => gSandbox.restore());
});

add_setup(function test_setup_fog() {
  do_get_profile();
  Services.fog.initializeFOG();
});

add_task(function test_isEnabled() {
  Assert.strictEqual(
    lazy.AdsClient.isEnabled({}),
    false,
    "Gated off by default (no pref, no trainhopConfig)"
  );

  Assert.strictEqual(
    lazy.AdsClient.isEnabled(undefined),
    false,
    "Gated off when prefs are missing"
  );

  Assert.strictEqual(
    lazy.AdsClient.isEnabled({ [PREF_UNIFIED_ADS_ADSCLIENT_ENABLED]: true }),
    true,
    "Enabled by the local about:config pref"
  );

  Assert.strictEqual(
    lazy.AdsClient.isEnabled({
      trainhopConfig: { adsClient: { enabled: true } },
    }),
    true,
    "Enabled by trainhopConfig.adsClient.enabled"
  );

  Assert.strictEqual(
    lazy.AdsClient.isEnabled({
      trainhopConfig: { adsClient: { enabled: false } },
    }),
    false,
    "Disabled when trainhopConfig.adsClient.enabled is false"
  );
});

add_task(function test_getBlocks() {
  const deepEqualSorted = (actual, expected, message) =>
    Assert.deepEqual(actual.toSorted(), expected.toSorted(), message);

  deepEqualSorted(
    lazy.AdsClient.getBlocks({}),
    [],
    "Blocks are empty when pref is not present"
  );

  deepEqualSorted(
    lazy.AdsClient.getBlocks({ [PREF_BLOCKED_LIST]: "" }),
    [],
    "Blocks are empty when pref is empty"
  );

  deepEqualSorted(
    lazy.AdsClient.getBlocks({ [PREF_BLOCKED_LIST]: "   " }),
    [],
    "Blocks are empty when pref is blank"
  );

  deepEqualSorted(
    lazy.AdsClient.getBlocks({ [PREF_BLOCKED_LIST]: "foo" }),
    ["foo"],
    "Blocks are present when single value"
  );

  deepEqualSorted(
    lazy.AdsClient.getBlocks({ [PREF_BLOCKED_LIST]: "foo,bar,baz" }),
    ["foo", "bar", "baz"],
    "Blocks are present with multiple value"
  );

  deepEqualSorted(
    lazy.AdsClient.getBlocks({ [PREF_BLOCKED_LIST]: "foo  ,   bar  ,  baz" }),
    ["foo", "bar", "baz"],
    "Blocks trim all entries"
  );

  deepEqualSorted(
    lazy.AdsClient.getBlocks({ [PREF_BLOCKED_LIST]: ",,foo,,bar,baz," }),
    ["foo", "bar", "baz"],
    "Blocks remove all empty entries"
  );

  deepEqualSorted(
    lazy.AdsClient.getBlocks({}, "foo"),
    ["foo"],
    "Blocks are present when pref is not present, but additional block is present as scalar"
  );

  deepEqualSorted(
    lazy.AdsClient.getBlocks({}, ["foo"]),
    ["foo"],
    "Blocks are present when pref is not present, but additional block is present as array"
  );

  deepEqualSorted(
    lazy.AdsClient.getBlocks({}, ["foo", "bar"]),
    ["foo", "bar"],
    "Blocks are present when pref is not present, but additional blocks is present"
  );

  deepEqualSorted(
    lazy.AdsClient.getBlocks({ [PREF_BLOCKED_LIST]: "foo,foo,baz,spam" }, [
      "bar",
      "bar",
      "baz",
      "eggs",
    ]),
    ["foo", "bar", "baz", "spam", "eggs"],
    "Blocks are deduplicated across all inputs"
  );
});

const PREF_OHTTP_ENABLED =
  "browser.newtabpage.activity-stream.unifiedAds.ohttp.enabled";
const PREF_OHTTP_RELAY_URL =
  "browser.newtabpage.activity-stream.discoverystream.ohttp.relayURL";
const PREF_OHTTP_CONFIG_URL =
  "browser.newtabpage.activity-stream.discoverystream.ohttp.configURL";

function setOhttpPrefs(enabled) {
  Services.prefs.setBoolPref(PREF_OHTTP_ENABLED, enabled);
  Services.prefs.setStringPref(PREF_OHTTP_RELAY_URL, "https://relay.url/");
  Services.prefs.setStringPref(
    PREF_OHTTP_CONFIG_URL,
    "https://gateway.url/ohttp-configs"
  );
}

function clearOhttpPrefs() {
  Services.prefs.clearUserPref(PREF_OHTTP_ENABLED);
  Services.prefs.clearUserPref(PREF_OHTTP_RELAY_URL);
  Services.prefs.clearUserPref(PREF_OHTTP_CONFIG_URL);
}

add_task(function test_ohttp_isADefaultRequestOption() {
  const requestOptionsSpy = gSandbox.spy(
    lazy.MozAdsClientBuilder.prototype,
    "requestOptions"
  );

  for (const enabled of [false, true]) {
    setOhttpPrefs(enabled);
    requestOptionsSpy.resetHistory();

    const adsClient = new lazy._AdsClient();
    Assert.ok(adsClient.getClient(), "getClient built a MozAdsClient");
    Assert.ok(requestOptionsSpy.calledOnce, "Default request options are set");
    Assert.strictEqual(
      requestOptionsSpy.firstCall.args[0].ohttp,
      enabled,
      `OHTTP defaults to ${enabled}`
    );
    Assert.strictEqual(
      adsClient.requestOptions({}).ohttp,
      null,
      "Ad requests use the default"
    );
    Assert.strictEqual(
      adsClient.callbackOptions(),
      null,
      "Callbacks use the default"
    );
  }

  Services.prefs.setStringPref(PREF_OHTTP_RELAY_URL, "");
  requestOptionsSpy.resetHistory();
  new lazy._AdsClient().getClient();
  Assert.strictEqual(
    requestOptionsSpy.firstCall.args[0].ohttp,
    false,
    "OHTTP is off when its channel cannot be configured"
  );

  requestOptionsSpy.restore();
  clearOhttpPrefs();
});

// Bindings older than 164 have no default request options.
add_task(function test_ohttp_isSetPerRequestOnOlderVersions() {
  const { prototype } = lazy.MozAdsClientBuilder;
  const descriptor = Object.getOwnPropertyDescriptor(
    prototype,
    "requestOptions"
  );
  const interfacePrototype = Object.getPrototypeOf(prototype);
  const interfaceDescriptor = Object.getOwnPropertyDescriptor(
    interfacePrototype,
    "requestOptions"
  );
  delete prototype.requestOptions;
  delete interfacePrototype.requestOptions;

  try {
    for (const enabled of [false, true]) {
      setOhttpPrefs(enabled);
      const adsClient = new lazy._AdsClient();
      Assert.ok(adsClient.getClient(), "getClient built a MozAdsClient");
      Assert.strictEqual(adsClient.requestOptions({}).ohttp, enabled);
      Assert.strictEqual(adsClient.callbackOptions().ohttp, enabled);
    }
  } finally {
    Object.defineProperty(prototype, "requestOptions", descriptor);
    if (interfaceDescriptor) {
      Object.defineProperty(
        interfacePrototype,
        "requestOptions",
        interfaceDescriptor
      );
    }
    clearOhttpPrefs();
  }
});

add_task(function test_requestOptions_relevance() {
  const RELEVANCE = { t1: 0.3, t2: 0.1 };

  setOhttpPrefs(false);
  let adsClient = new lazy._AdsClient();
  adsClient.getClient();
  Assert.equal(
    adsClient.requestOptions({}, [], RELEVANCE).relevance.size,
    0,
    "Relevance scores are not sent without OHTTP"
  );

  setOhttpPrefs(true);
  adsClient = new lazy._AdsClient();
  adsClient.getClient();
  Assert.deepEqual(
    Object.fromEntries(adsClient.requestOptions({}, [], RELEVANCE).relevance),
    RELEVANCE,
    "Relevance scores are sent over OHTTP"
  );
  Assert.equal(
    adsClient.requestOptions({}, []).relevance.size,
    0,
    "Relevance is empty when no scores are passed"
  );

  clearOhttpPrefs();
});

add_task(function test_getClient_singleton() {
  const adsClient = new lazy._AdsClient();

  const client = adsClient.getClient();
  Assert.ok(client, "getClient builds and returns a MozAdsClient");

  const sameClient = adsClient.getClient();
  Assert.strictEqual(
    sameClient,
    client,
    "getClient returns the same cached singleton"
  );
});

add_task(function test_getClient_setsUserAgent() {
  const userAgentSpy = gSandbox.spy(
    lazy.MozAdsClientBuilder.prototype,
    "userAgent"
  );

  const adsClient = new lazy._AdsClient();
  Assert.ok(adsClient.getClient(), "getClient built a MozAdsClient");

  const expectedUserAgent = Cc[
    "@mozilla.org/network/protocol;1?name=http"
  ].getService(Ci.nsIHttpProtocolHandler).userAgent;
  Assert.ok(
    userAgentSpy.calledOnceWithExactly(expectedUserAgent),
    "The builder receives the browser user agent"
  );

  userAgentSpy.restore();
});

function assertNimbusConfig(expected, message) {
  const { booleanFlags, integerFlags, stringFlags } = new lazy._AdsClient()
    .nimbusConfig;
  Assert.deepEqual(
    {
      booleanFlags: Object.fromEntries(booleanFlags),
      integerFlags: Object.fromEntries(integerFlags),
      stringFlags: Object.fromEntries(stringFlags),
    },
    expected,
    message
  );
}

add_task(async function test_nimbusConfig_mergesEnrollments() {
  const { manager, cleanup } = await NimbusTestUtils.setupTest();
  const enroll = (slug, value, isRollout = false) =>
    manager.enroll(
      NimbusTestUtils.factories.recipe.withFeatureConfig(
        slug,
        { featureId: "adsClientStartup", value },
        { isRollout }
      ),
      "test"
    );

  assertNimbusConfig(
    { booleanFlags: {}, integerFlags: {}, stringFlags: {} },
    "The config is empty without enrollments"
  );

  await enroll("experiment-1", {
    booleanFlags: { ohttp: true },
    integerFlags: { cacheTtlSeconds: 900 },
  });
  await enroll("experiment-2", {
    booleanFlags: { supportsRedirectAds: false },
    stringFlags: { cacheMode: "networkFirst" },
  });
  await enroll(
    "rollout-1",
    {
      booleanFlags: { ohttp: false },
      integerFlags: { cacheMaxSizeMib: 20 },
    },
    true
  );

  assertNimbusConfig(
    {
      booleanFlags: { ohttp: true, supportsRedirectAds: false },
      integerFlags: { cacheMaxSizeMib: 20, cacheTtlSeconds: 900 },
      stringFlags: { cacheMode: "networkFirst" },
    },
    "Enrollments are merged, and an experiment wins over a rollout"
  );
  Assert.ok(
    new lazy._AdsClient().getClient(),
    "getClient builds with the merged config"
  );

  await NimbusTestUtils.cleanupManager(
    ["experiment-1", "experiment-2", "rollout-1"],
    { manager }
  );
  await cleanup();
});

add_task(async function test_nimbusConfig_dropsMistypedValues() {
  const { manager, cleanup } = await NimbusTestUtils.setupTest();
  await manager.enroll(
    NimbusTestUtils.factories.recipe.withFeatureConfig("experiment-1", {
      featureId: "adsClientStartup",
      value: {
        booleanFlags: { ohttp: "true", supportsRedirectAds: true },
        integerFlags: { cacheTtlSeconds: 1.5, cacheMaxSizeMib: "20" },
        stringFlags: { cacheMode: 1 },
      },
    }),
    "test"
  );

  assertNimbusConfig(
    {
      booleanFlags: { supportsRedirectAds: true },
      integerFlags: {},
      stringFlags: {},
    },
    "Only values of the right type are kept"
  );

  await NimbusTestUtils.cleanupManager(["experiment-1"], { manager });
  await cleanup();
});

add_task(async function test_getClient_opensCacheDatabase() {
  const adsClient = new lazy._AdsClient();
  Assert.ok(adsClient.getClient(), "getClient built a MozAdsClient");

  Assert.ok(
    await IOUtils.exists(adsClient.cacheConfig.dbPath),
    "Building the client opened the SQLite HTTP cache in the profile"
  );
});

add_task(function test_environment_getter() {
  registerCleanupFunction(() => Services.prefs.clearUserPref(PREF_ENDPOINT));

  const adsClient = new lazy._AdsClient();

  Assert.ok(
    adsClient.environment instanceof lazy.MozAdsEnvironment.Prod,
    "Default endpoint maps to Prod"
  );

  Services.prefs.setStringPref(PREF_ENDPOINT, "https://ads.allizom.org/");
  Assert.ok(
    adsClient.environment instanceof lazy.MozAdsEnvironment.Staging,
    "Staging endpoint maps to Staging"
  );

  const customUrl = "https://example.com/";
  Services.prefs.setStringPref(PREF_ENDPOINT, customUrl);
  Assert.ok(
    adsClient.environment instanceof lazy.MozAdsEnvironment.Custom,
    "Other endpoints map to Custom"
  );
  Assert.equal(
    adsClient.environment.v0,
    customUrl,
    "Custom carries the endpoint"
  );

  Assert.ok(adsClient.getClient(), "getClient builds with a Custom endpoint");
});

add_task(function test_buildTelemetry_recordsToGlean() {
  Services.fog.testResetFOG();

  const telemetry = new lazy._AdsClient().buildTelemetry();

  telemetry.recordBuildCacheError("empty_db_path", "the db path is empty");
  Assert.equal(
    Glean.adsClient.buildCacheError.empty_db_path.testGetValue(),
    "the db path is empty",
    "recordBuildCacheError sets ads_client.build_cache_error"
  );

  telemetry.recordClientError("request_ads", "network error");
  Assert.equal(
    Glean.adsClient.clientError.request_ads.testGetValue(),
    "network error",
    "recordClientError sets ads_client.client_error"
  );

  telemetry.recordClientOperationTotal("request_ads");
  telemetry.recordClientOperationTotal("request_ads");
  Assert.equal(
    Glean.adsClient.clientOperationTotal.request_ads.testGetValue(),
    2,
    "recordClientOperationTotal increments ads_client.client_operation_total"
  );

  telemetry.recordDeserializationError("invalid_ad_item", "expected an object");
  Assert.equal(
    Glean.adsClient.deserializationError.invalid_ad_item.testGetValue(),
    "expected an object",
    "recordDeserializationError sets ads_client.deserialization_error"
  );

  telemetry.recordHttpCacheOutcome("hit", "");
  Assert.equal(
    Glean.adsClient.httpCacheOutcome.hit.testGetValue(),
    "",
    "recordHttpCacheOutcome sets ads_client.http_cache_outcome"
  );

  // trim_failed is emitted by MozAdsTelemetryWrapper but was missing from the
  // component's own label list, so make sure it does not land in __other__.
  telemetry.recordHttpCacheOutcome("trim_failed", "trim boom");
  Assert.equal(
    Glean.adsClient.httpCacheOutcome.trim_failed.testGetValue(),
    "trim boom",
    "trim_failed is a declared label"
  );
  Assert.equal(
    Glean.adsClient.httpCacheOutcome.__other__.testGetValue(),
    null,
    "no label overflowed into __other__"
  );
});

// A trainhopped New Tab can run on a Firefox whose libxul predates these
// metrics, and the runtime registration that backfills them is not awaited.
add_task(function test_buildTelemetry_survivesMissingMetrics() {
  Services.fog.testResetFOG();

  const telemetry = new lazy._AdsClient().buildTelemetry(() => undefined);

  telemetry.recordBuildCacheError("empty_db_path", "boom");
  telemetry.recordClientError("request_ads", "boom");
  telemetry.recordClientOperationTotal("request_ads");
  telemetry.recordDeserializationError("invalid_ad_item", "boom");
  telemetry.recordHttpCacheOutcome("hit", "");

  // Reaching here means nothing threw. Also check nothing fell back to the
  // real category behind our back.
  Assert.equal(
    Glean.adsClient.clientError.request_ads.testGetValue(),
    null,
    "no string metric recorded when ads_client is not registered"
  );
  Assert.equal(
    Glean.adsClient.clientOperationTotal.request_ads.testGetValue(),
    null,
    "no counter incremented when ads_client is not registered"
  );
});

// The category is resolved per recording, so metrics registered after the
// client was built are still picked up.
add_task(function test_buildTelemetry_resolvesMetricsLate() {
  Services.fog.testResetFOG();

  let category;
  const telemetry = new lazy._AdsClient().buildTelemetry(() => category);

  telemetry.recordClientError("report_ad", "dropped while unregistered");
  Assert.equal(
    Glean.adsClient.clientError.report_ad.testGetValue(),
    null,
    "recordings before registration are dropped"
  );

  category = Glean.adsClient;
  telemetry.recordClientError("report_ad", "recorded once available");

  Assert.equal(
    Glean.adsClient.clientError.report_ad.testGetValue(),
    "recorded once available",
    "the late-registered category is used without rebuilding the client"
  );
});

add_task(async function test_shutdown_blocker() {
  Services.prefs.setBoolPref("toolkit.asyncshutdown.testing", true);

  const adsClient = new lazy._AdsClient();
  Assert.ok(
    !adsClient.hasShutdown,
    "adsClient should not be uninitialized yet"
  );

  const client = adsClient.getClient();
  Assert.ok(client, "getClient builds and returns a MozAdsClient");

  await lazy.TestUtils.waitForTick();
  gSandbox.spy(adsClient, "uninit");

  // Simulate shutdown.
  lazy.AsyncShutdown.profileChangeTeardown._trigger();
  await lazy.TestUtils.waitForTick();
  await lazy.TestUtils.waitForCondition(
    () => adsClient.uninit.calledOnce,
    "The `uninit` function should be called on shutdown"
  );
  Assert.ok(adsClient.hasShutdown, "adsClient should now be uninitialized");

  lazy.AsyncShutdown.profileChangeTeardown._reset();
  Services.prefs.clearUserPref("toolkit.asyncshutdown.testing");
  gSandbox.restore();
});

add_task(async function test_dont_register_blocker_if_in_shutdown() {
  // Test a corner case: the AdsClient is initialized during shutdown.
  //
  // In this case it shouldn't register a shutdown blocker, because it's too late to do that.
  // Instead, it should just stop the initialization (which is lazy and only triggers on getClient()) and return `null`.
  //
  // See adjacent bug for ContextRelevancyManager https://bugzilla.mozilla.org/show_bug.cgi?id=1990569
  Services.prefs.setBoolPref("toolkit.asyncshutdown.testing", true);
  await lazy.TestUtils.waitForTick();

  const adsClient = new lazy._AdsClient();
  Assert.ok(!adsClient.hasShutdown, "adsClient not be uninitialized yet");
  gSandbox.spy(adsClient, "uninit");

  // Simulate shutdown.
  lazy.AsyncShutdown.profileChangeTeardown._trigger();
  Assert.ok(
    !adsClient.hasShutdown,
    "adsClient should not have shut down before creation"
  );

  // Now attempt to create instance, but ensure it doesn't create.
  // `uninit` function will not get called here.
  Assert.equal(
    adsClient.getClient(),
    null,
    "adsClient should be null on creation if past profileChangeTeardown"
  );

  lazy.AsyncShutdown.profileChangeTeardown._reset();
  Services.prefs.clearUserPref("toolkit.asyncshutdown.testing");
  gSandbox.restore();
});
