/* Any copyright is dedicated to the Public Domain.
 * http://creativecommons.org/publicdomain/zero/1.0/ */

/**
 * Tests for the new "Manage Exceptions…" button added by Bug 1767271.
 * Only the patch-specific concerns are covered here:
 *   1. The button is rendered in custom history mode.
 *   2. It stays enabled whether or not sanitizeOnShutdown is on.
 *   3. In the dialog, Allow is only enabled while cookies and site data are
 *      cleared on shutdown by default; otherwise Block is.
 *   4. Clicking it opens the permissions sub-dialog wired for
 *      "persist-data-on-shutdown" (not e.g. cookie exceptions).
 *
 * Generic permissions-dialog behaviour (add/save/cancel/remove) is owned by
 * the existing tests under preferences/tests/etp/.
 */

"use strict";

const PERMISSIONS_URL =
  "chrome://browser/content/preferences/dialogs/permissions.xhtml";

registerCleanupFunction(() => {
  Services.prefs.clearUserPref("privacy.history.custom");
  Services.prefs.clearUserPref("privacy.sanitize.sanitizeOnShutdown");
  Services.prefs.clearUserPref("privacy.clearOnShutdown_v2.cookiesAndStorage");
});

async function openPrivacyPaneInCustomMode() {
  Services.prefs.setBoolPref("privacy.history.custom", true);
  await openPreferencesViaOpenPreferencesAPI("panePrivacy", {
    leaveOpen: true,
  });
  return gBrowser.contentDocument;
}

add_task(async function buttonStaysEnabledWhenSanitizeOnShutdownIsOff() {
  Services.prefs.setBoolPref("privacy.sanitize.sanitizeOnShutdown", false);
  let doc = await openPrivacyPaneInCustomMode();

  let button = doc.getElementById("shutdownClearingExceptions");
  ok(button, "shutdownClearingExceptions button is rendered in custom mode");
  ok(!button.disabled, "Button is enabled while sanitizeOnShutdown is false");

  Services.prefs.setBoolPref("privacy.sanitize.sanitizeOnShutdown", true);
  ok(!button.disabled, "Button stays enabled when sanitizeOnShutdown is on");

  BrowserTestUtils.removeTab(gBrowser.selectedTab);
});

async function checkDialogButtons(prefs, expectAllowEnabled) {
  for (let [pref, value] of Object.entries(prefs)) {
    Services.prefs.setBoolPref(pref, value);
  }
  let doc = await openPrivacyPaneInCustomMode();
  let button = doc.getElementById("shutdownClearingExceptions");

  let dialogPromise = promiseLoadSubDialog(PERMISSIONS_URL);
  button.click();
  let dialog = await dialogPromise;

  let url = dialog.document.getElementById("url");
  url.value = "example.com";
  url.dispatchEvent(new Event("input", { bubbles: true }));

  let allow = dialog.document.getElementById("btnAllow");
  let block = dialog.document.getElementById("btnBlock");
  await allow.updateComplete;
  await block.updateComplete;
  ok(!allow.hidden && !block.hidden, "Allow and Block are both shown");
  is(allow.disabled, !expectAllowEnabled, "Allow has the expected state");
  is(block.disabled, expectAllowEnabled, "Block has the expected state");

  dialog.document.querySelector("dialog").getButton("cancel").click();
  BrowserTestUtils.removeTab(gBrowser.selectedTab);
}

add_task(async function dialogButtonsFollowSiteDataClearingDefault() {
  await checkDialogButtons(
    {
      "privacy.sanitize.sanitizeOnShutdown": true,
      "privacy.clearOnShutdown_v2.cookiesAndStorage": true,
    },
    true
  );
  await checkDialogButtons(
    {
      "privacy.sanitize.sanitizeOnShutdown": false,
      "privacy.clearOnShutdown_v2.cookiesAndStorage": true,
    },
    false
  );
  await checkDialogButtons(
    {
      "privacy.sanitize.sanitizeOnShutdown": true,
      "privacy.clearOnShutdown_v2.cookiesAndStorage": false,
    },
    false
  );
});

add_task(async function buttonOpensPermissionsDialogForCorrectType() {
  Services.prefs.setBoolPref("privacy.sanitize.sanitizeOnShutdown", true);
  let doc = await openPrivacyPaneInCustomMode();

  let button = doc.getElementById("shutdownClearingExceptions");
  await BrowserTestUtils.waitForMutationCondition(
    button,
    { attributeFilter: ["disabled"] },
    () => !button.disabled
  );

  let dialogPromise = promiseLoadSubDialog(PERMISSIONS_URL);
  button.click();
  let dialog = await dialogPromise;

  is(
    dialog.document.documentElement.getAttribute("data-l10n-id"),
    "permissions-exceptions-shutdown-clearing-window2",
    "Dialog was opened for the persist-data-on-shutdown permission type"
  );

  dialog.document.querySelector("dialog").getButton("cancel").click();
  BrowserTestUtils.removeTab(gBrowser.selectedTab);
});
