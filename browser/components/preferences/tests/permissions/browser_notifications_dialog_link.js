/* Any copyright is dedicated to the Public Domain.
   http://creativecommons.org/publicdomain/zero/1.0/ */

"use strict";

const PERMISSIONS_URL =
  "chrome://browser/content/preferences/dialogs/sitePermissions.xhtml";

async function waitForNotificationsDialog(browser) {
  await TestUtils.waitForCondition(
    () =>
      browser.contentWindow?.gSubDialog?._dialogs.some(
        dialog =>
          dialog._frame.contentWindow?.location.toString() == PERMISSIONS_URL
      ),
    "Waiting for the site permissions dialog"
  );
  let dialog = browser.contentWindow.gSubDialog._dialogs.find(
    d => d._frame.contentWindow.location.toString() == PERMISSIONS_URL
  );
  await dialog._frame.contentDocument.mozSubdialogReady;
  return dialog;
}

function getOpenDialogCount(browser) {
  return browser.contentWindow?.gSubDialog?._dialogs.length ?? 0;
}

add_task(async function test_hash_opens_dialog() {
  let tab = await BrowserTestUtils.openNewForegroundTab(
    gBrowser,
    "about:preferences#permissionsData-notifications"
  );
  let dialog = await waitForNotificationsDialog(tab.linkedBrowser);
  is(
    dialog._frame.contentWindow.gSitePermissionsManager._type,
    "desktop-notification",
    "The dialog manages notification permissions"
  );
  is(
    tab.linkedBrowser.contentWindow.location.hash,
    "#permissionsData",
    "The hash no longer has the subcategory"
  );
  BrowserTestUtils.removeTab(tab);
});

add_task(async function test_openPreferences_opens_dialog() {
  await openPermissionsPane({ leaveOpen: true });
  let tab = gBrowser.selectedTab;
  is(getOpenDialogCount(tab.linkedBrowser), 0, "No dialog is open yet");

  openPreferences("panePermissionsData-notifications");
  await waitForNotificationsDialog(tab.linkedBrowser);
  is(gBrowser.selectedTab, tab, "The existing preferences tab was reused");
  BrowserTestUtils.removeTab(tab);
});

add_task(async function test_plain_hash_opens_no_dialog() {
  await openPermissionsPane({ leaveOpen: true });
  let tab = gBrowser.selectedTab;
  await TestUtils.waitForTick();
  is(getOpenDialogCount(tab.linkedBrowser), 0, "No dialog is open");
  BrowserTestUtils.removeTab(tab);
});
