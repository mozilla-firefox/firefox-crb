/* Any copyright is dedicated to the Public Domain.
 * https://creativecommons.org/publicdomain/zero/1.0/ */

"use strict";

const { AppUpdater } = ChromeUtils.importESModule(
  "resource://gre/modules/AppUpdater.sys.mjs"
);
const { StoreUpdateChecker } = ChromeUtils.importESModule(
  "moz-src:///toolkit/mozapps/update/StoreUpdateChecker.sys.mjs"
);
const { UpdateListener } = ChromeUtils.importESModule(
  "resource://gre/modules/UpdateListener.sys.mjs"
);
const { sinon } = ChromeUtils.importESModule(
  "resource://testing-common/Sinon.sys.mjs"
);

let gSandbox;

add_setup(function () {
  gSandbox = sinon.createSandbox();
  registerCleanupFunction(() => gSandbox.restore());
});

async function openAboutDialog() {
  let loaded = BrowserTestUtils.domWindowOpenedAndLoaded(
    null,
    win => win.location.href == "chrome://browser/content/aboutDialog.xhtml"
  );
  window.openAboutDialog();
  let aboutDialog = await loaded;
  // Stop the regular update check so its result can't replace the panel the
  // Microsoft Store check selects.
  aboutDialog.gAppUpdater.stopCurrentCheck();
  return aboutDialog;
}

async function showNoUpdaterPanel(aboutDialog, expectedPanelId) {
  let deck = aboutDialog.document.getElementById("updateDeck");
  aboutDialog.gAppUpdater._onAppUpdateStatus(AppUpdater.STATUS.NO_UPDATER);
  await TestUtils.waitForCondition(
    () => deck.selectedPanel.id == expectedPanelId,
    `Waiting for the ${expectedPanelId} panel`
  );
  return deck.selectedPanel;
}

add_task(async function test_store_update_available() {
  gSandbox.stub(StoreUpdateChecker, "isEnabled").get(() => true);
  gSandbox
    .stub(StoreUpdateChecker, "checkForUpdate")
    .resolves({ storeProductId: "9NZVDKPMR9RD" });
  let openStorePage = gSandbox.stub(UpdateListener, "openStoreUpdatePage");

  let aboutDialog = await openAboutDialog();
  let panel = await showNoUpdaterPanel(aboutDialog, "microsoftStoreUpdate");
  panel.querySelector("button").doCommand();
  Assert.ok(
    openStorePage.calledOnceWith("9NZVDKPMR9RD"),
    "The button opens the Store page of the product"
  );

  await BrowserTestUtils.closeWindow(aboutDialog);
  gSandbox.restore();
});

add_task(async function test_store_no_update() {
  gSandbox.stub(StoreUpdateChecker, "isEnabled").get(() => true);
  gSandbox.stub(StoreUpdateChecker, "checkForUpdate").resolves(null);

  let aboutDialog = await openAboutDialog();
  await showNoUpdaterPanel(aboutDialog, "noUpdatesFound");

  await BrowserTestUtils.closeWindow(aboutDialog);
  gSandbox.restore();
});

add_task(async function test_store_check_failed() {
  gSandbox.stub(StoreUpdateChecker, "isEnabled").get(() => true);
  gSandbox
    .stub(StoreUpdateChecker, "checkForUpdate")
    .rejects(new Error("Store check failed"));

  let aboutDialog = await openAboutDialog();
  await showNoUpdaterPanel(aboutDialog, "checkingFailed");

  await BrowserTestUtils.closeWindow(aboutDialog);
  gSandbox.restore();
});

add_task(async function test_not_a_store_install() {
  gSandbox.stub(StoreUpdateChecker, "isEnabled").get(() => false);
  let checkForUpdate = gSandbox.spy(StoreUpdateChecker, "checkForUpdate");

  let aboutDialog = await openAboutDialog();
  await showNoUpdaterPanel(aboutDialog, "noUpdater");
  Assert.ok(checkForUpdate.notCalled, "The Store is not asked");

  await BrowserTestUtils.closeWindow(aboutDialog);
  gSandbox.restore();
});
