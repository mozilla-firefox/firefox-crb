/* Any copyright is dedicated to the Public Domain.
   http://creativecommons.org/publicdomain/zero/1.0/ */

"use strict";

ChromeUtils.defineESModuleGetters(this, {
  AddonManager: "resource://gre/modules/AddonManager.sys.mjs",
  AddonTestUtils: "resource://testing-common/AddonTestUtils.sys.mjs",
  RedirectAdSupport:
    "moz-src:///browser/components/ads/RedirectAdSupport.sys.mjs",
  RemoteSettings: "resource://services-settings/remote-settings.sys.mjs",
  RS_COLLECTION: "moz-src:///browser/components/ads/RedirectAdSupport.sys.mjs",
  sinon: "resource://testing-common/Sinon.sys.mjs",
});

AddonTestUtils.init(this, false);
AddonTestUtils.createAppInfo(
  "xpcshell@tests.mozilla.org",
  "XPCShell",
  "42",
  "42"
);

const BLOCKER_ID = "blocker@tests.mozilla.org";
const OTHER_ID = "other@tests.mozilla.org";

function blockerRecord(addonId) {
  return {
    type: "redirect-blocker",
    "redirect-blocker": { addon_id: addonId },
  };
}

const BLOCKER_RECORD = blockerRecord(BLOCKER_ID);

let gSandbox;
let gClient;

function setRecords(records) {
  gClient.get.resolves(records);
}

function emitSync(current) {
  return gClient.emit("sync", { data: { current } });
}

async function installAddon(id) {
  let file = AddonTestUtils.createTempWebExtensionFile({
    manifest: { browser_specific_settings: { gecko: { id } } },
  });
  return AddonManager.installTemporaryAddon(file);
}

add_setup(function () {
  gClient = RemoteSettings(RS_COLLECTION);
  registerCleanupFunction(() => RedirectAdSupport._resetForTesting());
});

function setUp() {
  gSandbox = sinon.createSandbox();
  gSandbox.stub(gClient, "get");
  RedirectAdSupport._resetForTesting();
}

function tearDown() {
  RedirectAdSupport._resetForTesting();
  gSandbox.restore();
}

// This task must run first, before the Add-ons Manager starts.
add_task(async function addonManagerNotStarted() {
  setUp();
  setRecords([BLOCKER_RECORD]);
  Assert.ok(!AddonManager.isReady, "Add-ons Manager is not ready yet");
  Assert.equal(await RedirectAdSupport.supportsRedirectAds(), false);

  await AddonTestUtils.promiseStartupManager();
  Assert.equal(
    await RedirectAdSupport.supportsRedirectAds(),
    true,
    "True after the Add-ons Manager starts"
  );
  tearDown();
});

add_task(async function noAddons() {
  setUp();
  setRecords([BLOCKER_RECORD]);
  Assert.equal(await RedirectAdSupport.supportsRedirectAds(), true);
  tearDown();
});

add_task(async function emptyList() {
  setUp();
  setRecords([]);
  let addon = await installAddon(BLOCKER_ID);
  Assert.equal(await RedirectAdSupport.supportsRedirectAds(), true);
  await addon.uninstall();
  tearDown();
});

add_task(async function unlistedAddon() {
  setUp();
  setRecords([BLOCKER_RECORD]);
  let addon = await installAddon(OTHER_ID);
  Assert.equal(await RedirectAdSupport.supportsRedirectAds(), true);
  await addon.uninstall();
  tearDown();
});

add_task(async function listedAddonActive() {
  setUp();
  setRecords([BLOCKER_RECORD]);
  let addon = await installAddon(BLOCKER_ID);
  Assert.equal(await RedirectAdSupport.supportsRedirectAds(), false);

  await addon.disable();
  Assert.equal(
    await RedirectAdSupport.supportsRedirectAds(),
    true,
    "True when the add-on is disabled"
  );

  await addon.enable();
  Assert.equal(
    await RedirectAdSupport.supportsRedirectAds(),
    false,
    "False when the add-on is enabled again"
  );

  await addon.uninstall();
  Assert.equal(
    await RedirectAdSupport.supportsRedirectAds(),
    true,
    "True when the add-on is uninstalled"
  );
  tearDown();
});

add_task(async function addonManagerRejects() {
  setUp();
  setRecords([BLOCKER_RECORD]);
  RedirectAdSupport._setAddonManagerForTesting({
    isReady: true,
    getAddonsByIDs: () => Promise.reject(new Error("test")),
  });
  Assert.equal(await RedirectAdSupport.supportsRedirectAds(), false);
  RedirectAdSupport._setAddonManagerForTesting(null);
  Assert.equal(await RedirectAdSupport.supportsRedirectAds(), true);
  tearDown();
});

add_task(async function concurrentCallersShareOneLoad() {
  setUp();
  let { promise, resolve } = Promise.withResolvers();
  gClient.get.returns(promise);
  let calls = [
    RedirectAdSupport.supportsRedirectAds(),
    RedirectAdSupport.supportsRedirectAds(),
  ];
  resolve([BLOCKER_RECORD]);
  Assert.deepEqual(await Promise.all(calls), [true, true]);
  Assert.equal(gClient.get.callCount, 1, "One load");

  await RedirectAdSupport.supportsRedirectAds();
  Assert.equal(gClient.get.callCount, 1, "No load after the list is loaded");
  tearDown();
});

add_task(async function badLoadIsRetried() {
  for (let makeBad of [
    () => gClient.get.rejects(new Error("test")),
    () => gClient.get.throws(new Error("test")),
    () => gClient.get.resolves({ not: "an array" }),
    () => gClient.get.resolves(null),
  ]) {
    setUp();
    makeBad();
    Assert.equal(
      await RedirectAdSupport.supportsRedirectAds(),
      false,
      "False when the list is not loaded"
    );

    setRecords([BLOCKER_RECORD]);
    Assert.equal(
      await RedirectAdSupport.supportsRedirectAds(),
      true,
      "The next call loads the list again"
    );
    Assert.equal(gClient.get.callCount, 2);
    tearDown();
  }
});

add_task(async function syncReplacesList() {
  setUp();
  setRecords([]);
  let addon = await installAddon(BLOCKER_ID);
  Assert.equal(await RedirectAdSupport.supportsRedirectAds(), true);

  await emitSync([BLOCKER_RECORD]);
  Assert.equal(
    await RedirectAdSupport.supportsRedirectAds(),
    false,
    "The synced list applies with no restart"
  );

  await emitSync({ not: "an array" });
  Assert.equal(
    await RedirectAdSupport.supportsRedirectAds(),
    false,
    "Sync data that is not valid keeps the previous list"
  );

  await emitSync([]);
  Assert.equal(await RedirectAdSupport.supportsRedirectAds(), true);
  Assert.equal(gClient.get.callCount, 1);

  await addon.uninstall();
  tearDown();
});

add_task(async function recordFiltering() {
  setUp();
  let warnings = [];
  let consoleStorage = Cc["@mozilla.org/consoleAPI-storage;1"].getService(
    Ci.nsIConsoleAPIStorage
  );
  let listener = event => {
    if (event.level == "warn" && event.prefix == "RedirectAdSupport") {
      warnings.push(event);
    }
  };
  consoleStorage.addLogEventListener(
    listener,
    Services.scriptSecurityManager.getSystemPrincipal()
  );
  setRecords([
    { type: "other-type", "other-type": { addon_id: OTHER_ID } },
    { type: "other-type" },
    { type: "redirect-blocker" },
    { type: "redirect-blocker", "redirect-blocker": {} },
    blockerRecord(""),
    blockerRecord(42),
    { type: "redirect-blocker", addon_id: OTHER_ID },
    BLOCKER_RECORD,
  ]);
  let other = await installAddon(OTHER_ID);
  Assert.equal(
    await RedirectAdSupport.supportsRedirectAds(),
    true,
    "Records of other types are ignored"
  );

  let blocker = await installAddon(BLOCKER_ID);
  Assert.equal(
    await RedirectAdSupport.supportsRedirectAds(),
    false,
    "The valid record still applies"
  );
  consoleStorage.removeLogEventListener(listener);
  Assert.equal(
    warnings.length,
    5,
    "One warning for each redirect-blocker record with a bad addon_id, none for other types"
  );

  await other.uninstall();
  await blocker.uninstall();
  tearDown();
});

// Uses the real Remote Settings client, with no stub.
add_task(async function realClient() {
  RedirectAdSupport._resetForTesting();
  await gClient.db.clear();
  Assert.equal(
    await RedirectAdSupport.supportsRedirectAds(),
    false,
    "False when the collection has no local data, no dump, and cannot sync"
  );

  await gClient.db.importChanges({}, Date.now(), []);
  Assert.equal(
    await RedirectAdSupport.supportsRedirectAds(),
    true,
    "The next call tries again, and a collection with no records gives true"
  );

  RedirectAdSupport._resetForTesting();
  await gClient.db.importChanges(
    {},
    Date.now(),
    [{ id: "blocker", ...BLOCKER_RECORD }],
    { clear: true }
  );
  let addon = await installAddon(BLOCKER_ID);
  Assert.equal(
    await RedirectAdSupport.supportsRedirectAds(),
    false,
    "False when a listed add-on is active"
  );

  await addon.uninstall();
  await gClient.db.clear();
  RedirectAdSupport._resetForTesting();
});
