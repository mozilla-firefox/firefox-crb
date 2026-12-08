/* Any copyright is dedicated to the Public Domain.
 * https://creativecommons.org/publicdomain/zero/1.0/ */

"use strict";

const { AppMenuNotifications } = ChromeUtils.importESModule(
  "resource://gre/modules/AppMenuNotifications.sys.mjs"
);
const { MockRegistrar } = ChromeUtils.importESModule(
  "resource://testing-common/MockRegistrar.sys.mjs"
);
const { sinon } = ChromeUtils.importESModule(
  "resource://testing-common/Sinon.sys.mjs"
);
const { StoreUpdateChecker } = ChromeUtils.importESModule(
  "moz-src:///toolkit/mozapps/update/StoreUpdateChecker.sys.mjs"
);
const { UpdateListener } = ChromeUtils.importESModule(
  "resource://gre/modules/UpdateListener.sys.mjs"
);

const PREF_ENABLED = "app.update.storeUpdateCheck.enabled";

let gIsStoreInstall = true;
let gStoreUpdate = null;
let gStoreStatus = Cr.NS_OK;
let gLaunchedURIs = [];
let gStoreCheckCount = 0;
let gShouldDeferCallback = false;
let gPendingCallback = null;

function makeStoreUpdate(storeProductId) {
  return {
    QueryInterface: ChromeUtils.generateQI(["nsIStoreUpdate"]),
    storeProductId,
  };
}

add_setup(function () {
  do_get_profile();
  Services.fog.initializeFOG();

  let storeUpdateServiceCID = MockRegistrar.register(
    "@mozilla.org/store-update-service;1",
    {
      QueryInterface: ChromeUtils.generateQI(["nsIStoreUpdateService"]),
      checkForUpdate(callback) {
        gStoreCheckCount++;
        if (gShouldDeferCallback) {
          gPendingCallback = callback;
          return;
        }
        callback.callback(gStoreUpdate, gStoreStatus);
      },
    }
  );
  let protocolServiceCID = MockRegistrar.register(
    "@mozilla.org/uriloader/external-protocol-service;1",
    {
      QueryInterface: ChromeUtils.generateQI(["nsIExternalProtocolService"]),
      getProtocolHandlerInfo(scheme) {
        Assert.equal(scheme, "ms-windows-store", "Asks for the Store handler");
        return {
          preferredAction: Ci.nsIHandlerInfo.alwaysAsk,
          launchWithURI(uri) {
            Assert.equal(
              this.preferredAction,
              Ci.nsIHandlerInfo.useSystemDefault,
              "Launches with the system default handler"
            );
            gLaunchedURIs.push(uri.spec);
          },
        };
      },
    }
  );

  let isStoreInstallStub = sinon
    .stub(StoreUpdateChecker, "isStoreInstall")
    .get(() => gIsStoreInstall);
  Services.prefs.setBoolPref(PREF_ENABLED, true);

  registerCleanupFunction(() => {
    MockRegistrar.unregister(storeUpdateServiceCID);
    MockRegistrar.unregister(protocolServiceCID);
    isStoreInstallStub.restore();
    Services.prefs.clearUserPref(PREF_ENABLED);
  });
});

function reset() {
  UpdateListener.reset();
  gIsStoreInstall = true;
  gStoreUpdate = null;
  gStoreStatus = Cr.NS_OK;
  gLaunchedURIs = [];
  gStoreCheckCount = 0;
  gShouldDeferCallback = false;
  gPendingCallback = null;
}

add_task(async function test_no_update() {
  reset();
  await StoreUpdateChecker.check();
  Assert.equal(
    AppMenuNotifications.activeNotification,
    null,
    "No notification without a Store update"
  );
});

add_task(async function test_failed_check() {
  reset();
  gStoreUpdate = makeStoreUpdate("9NZVDKPMR9RD");
  gStoreStatus = Cr.NS_ERROR_UNEXPECTED;
  await StoreUpdateChecker.check();
  Assert.equal(
    AppMenuNotifications.activeNotification,
    null,
    "No notification when the Store check failed"
  );
});

add_task(async function test_failed_check_rejects() {
  reset();
  gStoreStatus = Cr.NS_ERROR_UNEXPECTED;
  await Assert.rejects(
    StoreUpdateChecker.checkForUpdate(),
    e => e.result == Cr.NS_ERROR_UNEXPECTED,
    "checkForUpdate rejects when the Store check failed"
  );
});

add_task(async function test_concurrent_checks_share_one_store_query() {
  reset();
  gStoreUpdate = makeStoreUpdate("9NZVDKPMR9RD");
  gShouldDeferCallback = true;
  let first = StoreUpdateChecker.checkForUpdate();
  let second = StoreUpdateChecker.checkForUpdate();
  Assert.equal(gStoreCheckCount, 1, "The Store is asked once");
  gPendingCallback.callback(gStoreUpdate, Cr.NS_OK);
  let [firstUpdate, secondUpdate] = await Promise.all([first, second]);
  Assert.equal(
    firstUpdate?.storeProductId,
    "9NZVDKPMR9RD",
    "The first caller gets the update"
  );
  Assert.equal(
    secondUpdate?.storeProductId,
    "9NZVDKPMR9RD",
    "The second caller gets it too"
  );
  Assert.equal(
    StoreUpdateChecker.latestUpdate?.storeProductId,
    "9NZVDKPMR9RD",
    "Remembers the update the check found"
  );

  gShouldDeferCallback = false;
  await StoreUpdateChecker.checkForUpdate();
  Assert.equal(gStoreCheckCount, 2, "A later check asks the Store again");
});

add_task(async function test_update_opens_store_page() {
  reset();
  gStoreUpdate = makeStoreUpdate("9NZVDKPMR9RD");
  await StoreUpdateChecker.check();

  let notification = AppMenuNotifications.activeNotification;
  Assert.equal(notification?.id, "update-manual", "Shows the manual update");
  Assert.ok(!notification.dismissed, "Shows the doorhanger the first time");

  await StoreUpdateChecker.check();
  Assert.equal(
    AppMenuNotifications.activeNotification,
    notification,
    "A second check leaves the shown notification alone"
  );
  Assert.ok(!notification.dismissed, "The doorhanger is still showing");

  notification.mainAction.callback(null, true);
  Assert.deepEqual(
    gLaunchedURIs,
    ["ms-windows-store://pdp/?ProductId=9NZVDKPMR9RD"],
    "Opens the Store page for the product"
  );
  AppMenuNotifications.removeNotification("update-manual");

  await StoreUpdateChecker.check();
  Assert.ok(
    AppMenuNotifications.activeNotification.dismissed,
    "Later checks only show the badge and the app menu banner"
  );
});

add_task(async function test_update_without_product_id() {
  reset();
  gStoreUpdate = makeStoreUpdate("");
  await StoreUpdateChecker.check();

  AppMenuNotifications.activeNotification.mainAction.callback(null, true);
  Assert.deepEqual(
    gLaunchedURIs,
    ["ms-windows-store://downloadsandupdates"],
    "Opens the Store's Downloads and updates page"
  );
});

add_task(async function test_pref_disabled() {
  reset();
  gStoreUpdate = makeStoreUpdate("9NZVDKPMR9RD");
  Services.prefs.setBoolPref(PREF_ENABLED, false);
  await StoreUpdateChecker.check();
  Services.prefs.setBoolPref(PREF_ENABLED, true);
  Assert.equal(
    AppMenuNotifications.activeNotification,
    null,
    "No notification with the pref off"
  );
});

add_task(async function test_not_store_install() {
  reset();
  gStoreUpdate = makeStoreUpdate("9NZVDKPMR9RD");
  gIsStoreInstall = false;
  await StoreUpdateChecker.check();
  Assert.equal(
    AppMenuNotifications.activeNotification,
    null,
    "No notification outside the Store package"
  );
});
