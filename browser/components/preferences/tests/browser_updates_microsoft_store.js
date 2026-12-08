/* Any copyright is dedicated to the Public Domain.
 * https://creativecommons.org/publicdomain/zero/1.0/ */

"use strict";

const { StoreUpdateChecker } = ChromeUtils.importESModule(
  "moz-src:///toolkit/mozapps/update/StoreUpdateChecker.sys.mjs"
);
const { UpdateListener } = ChromeUtils.importESModule(
  "resource://gre/modules/UpdateListener.sys.mjs"
);
const { sinon } = ChromeUtils.importESModule(
  "resource://testing-common/Sinon.sys.mjs"
);

const UPDATES_PANE = "paneAbout";

add_task(async function test_store_update_message_bar() {
  let sandbox = sinon.createSandbox();
  registerCleanupFunction(() => sandbox.restore());
  sandbox.stub(StoreUpdateChecker, "isEnabled").get(() => true);
  sandbox
    .stub(StoreUpdateChecker, "checkForUpdate")
    .resolves({ storeProductId: "9NZVDKPMR9RD" });
  let openStorePage = sandbox.stub(UpdateListener, "openStoreUpdatePage");

  await openPreferencesViaOpenPreferencesAPI(UPDATES_PANE, { leaveOpen: true });
  let win = gBrowser.selectedBrowser.contentWindow;

  let storeUpdateControl = await settingControlRenders(
    "microsoftStoreUpdate",
    win
  );
  await TestUtils.waitForCondition(
    () => BrowserTestUtils.isVisible(storeUpdateControl.controlEl),
    "Waiting for the Microsoft Store update message bar"
  );
  Assert.ok(
    BrowserTestUtils.isHidden(
      getSettingControl("updatesManagedByOS", win).controlEl
    ),
    "The updates managed by OS message bar is hidden"
  );

  let buttonControl = await settingControlRenders(
    "microsoftStoreUpdateButton",
    win
  );
  synthesizeClick(buttonControl.controlEl);
  await TestUtils.waitForCondition(
    () => openStorePage.called,
    "Waiting for the Store page to open"
  );
  Assert.ok(
    openStorePage.calledOnceWith("9NZVDKPMR9RD"),
    "The button opens the Store page of the product"
  );

  gBrowser.removeCurrentTab();
  sandbox.restore();
});

add_task(async function test_no_store_update() {
  let sandbox = sinon.createSandbox();
  registerCleanupFunction(() => sandbox.restore());
  sandbox.stub(StoreUpdateChecker, "isEnabled").get(() => true);
  let checkForUpdate = sandbox
    .stub(StoreUpdateChecker, "checkForUpdate")
    .resolves(null);

  await openPreferencesViaOpenPreferencesAPI(UPDATES_PANE, { leaveOpen: true });
  let win = gBrowser.selectedBrowser.contentWindow;

  let storeUpdateControl = await settingControlRenders(
    "microsoftStoreUpdate",
    win
  );
  await TestUtils.waitForCondition(
    () => checkForUpdate.called,
    "Waiting for the Store check"
  );
  await checkForUpdate.firstCall.returnValue;
  Assert.ok(
    BrowserTestUtils.isHidden(storeUpdateControl.controlEl),
    "The Microsoft Store update message bar is hidden"
  );

  gBrowser.removeCurrentTab();
  sandbox.restore();
});
