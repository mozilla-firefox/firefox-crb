/* Any copyright is dedicated to the Public Domain.
   http://creativecommons.org/publicdomain/zero/1.0/ */

"use strict";

/**
 * Sets, changes and removes a Primary Password through the real Settings
 * dialogs (changemp.xhtml and removemp.xhtml).
 */

const { OSKeyStoreTestUtils } = ChromeUtils.importESModule(
  "resource://testing-common/OSKeyStoreTestUtils.sys.mjs"
);

const PASSWORD = "securePassword1";
const NEW_PASSWORD = "securePasswordNew";
const CHANGE_DIALOG_URL = "chrome://mozapps/content/preferences/changemp.xhtml";
const REMOVE_DIALOG_URL = "chrome://mozapps/content/preferences/removemp.xhtml";

const l10n = new Localization([
  "branding/brand.ftl",
  "toolkit/preferences/preferences.ftl",
]);

function getToken() {
  return Cc["@mozilla.org/security/internalkeytoken;1"].createInstance(
    Ci.nsIPKCS11Token
  );
}

async function setPrimaryPassword(password) {
  await removePrimaryPasswordIfSet();
  await getToken().changePassword("", password);
  Services.obs.notifyObservers(null, "passwordmgr-primary-pw-changed");
}

async function removePrimaryPasswordIfSet() {
  for (let password of [PASSWORD, NEW_PASSWORD]) {
    let token = getToken();
    if (!token.hasPassword) {
      return;
    }
    await token.changePassword(password, "").catch(() => {});
  }
}

async function openPasswordsPane() {
  await openPreferencesViaOpenPreferencesAPI("panePasswordsAutofill", {
    leaveOpen: true,
  });
  return gBrowser.contentDocument;
}

function clickSettingsControl(doc, id) {
  let control = doc.getElementById(id);
  control.scrollIntoView({ block: "center" });
  EventUtils.synthesizeMouseAtCenter(control, {}, doc.defaultView);
}

/**
 * Resolves once the dialog's password boxes are defined and rendered.
 */
async function waitForDialogInputs(dialogWin) {
  let inputs = [
    ...dialogWin.document.querySelectorAll(
      "moz-input-password, moz-input-text"
    ),
  ];
  Assert.greater(inputs.length, 0, "The dialog has password boxes");
  let tags = new Set(inputs.map(input => input.localName));
  await Promise.all(
    [...tags].map(tag => dialogWin.customElements.whenDefined(tag))
  );
  await Promise.all(inputs.map(input => input.updateComplete));
}

function typeInto(dialogWin, id, text) {
  dialogWin.document.getElementById(id).focus();
  EventUtils.sendString(text, dialogWin);
}

/**
 * Clicks the dialog's OK button and resolves with the text of the alert
 * that follows.
 */
function clickAcceptAndGetAlertText(dialogWin, dialogId) {
  let button = dialogWin.document.getElementById(dialogId).getButton("accept");
  Assert.ok(!button.disabled, "The accept button is enabled");
  // A click outside the dialog closes it without saving.
  let frame = dialogWin.browsingContext.embedderElement;
  let { clientWidth, clientHeight } = frame;
  let rect = button.getBoundingClientRect();
  let inside =
    rect.width > 0 &&
    rect.height > 0 &&
    rect.left >= 0 &&
    rect.top >= 0 &&
    rect.right <= clientWidth &&
    rect.bottom <= clientHeight;
  Assert.ok(
    inside,
    `The accept button is fully inside the visible dialog (button ${rect.left},${rect.top} to ${rect.right},${rect.bottom}, dialog ${clientWidth}x${clientHeight})`
  );
  if (!inside) {
    // Close the Settings tab so the next task starts clean.
    let settingsBrowser = dialogWin.browsingContext.top.embedderElement;
    BrowserTestUtils.removeTab(gBrowser.getTabForBrowser(settingsBrowser));
    throw new Error("Not clicking an accept button outside the dialog");
  }
  let alertText = promiseAlertText();
  EventUtils.synthesizeMouseAtCenter(button, {}, dialogWin);
  return alertText;
}

/**
 * Resolves with the text of the next alert, after clicking its OK button.
 */
async function promiseAlertText() {
  let text;
  await BrowserTestUtils.promiseAlertDialog(null, undefined, {
    callback(win) {
      text = win.document.getElementById("infoBody").textContent;
      win.document.querySelector("dialog").getButton("accept").click();
    },
  });
  return text;
}

async function waitForSettingsState(doc, primaryPasswordSet) {
  let setGroup = doc.getElementById("primaryPasswordSet");
  let notSetGroup = doc.getElementById("primaryPasswordNotSet");
  await BrowserTestUtils.waitForMutationCondition(
    doc.documentElement,
    { attributeFilter: ["hidden"], subtree: true },
    () =>
      BrowserTestUtils.isVisible(setGroup) == primaryPasswordSet &&
      BrowserTestUtils.isVisible(notSetGroup) == !primaryPasswordSet
  );
  Assert.equal(
    BrowserTestUtils.isVisible(doc.getElementById("changePrimaryPassword")),
    primaryPasswordSet,
    "Change Primary Password button visibility matches the state"
  );
  Assert.equal(
    BrowserTestUtils.isVisible(doc.getElementById("addPrimaryPassword")),
    !primaryPasswordSet,
    "Add Primary Password button visibility matches the state"
  );
}

add_setup(async function () {
  await SpecialPowers.pushPrefEnv({
    set: [
      [OSKeyStoreTestUtils.TEST_ONLY_REAUTH, ""],
      // The helpers below change the token directly, not the lockstore key.
      ["security.lockstore.unlock.enabled", false],
    ],
  });
  Assert.ok(!getToken().hasPassword, "No Primary Password is set at start");
  registerCleanupFunction(removePrimaryPasswordIfSet);
});

add_task(
  {
    // The OS login can only be faked in builds on the "default" channel.
    skip_if: () =>
      LoginHelper.getOSAuthEnabled() &&
      !OSKeyStoreTestUtils.canTestOSKeyStoreLogin(),
  },
  async function test_add_primary_password() {
    let doc = await openPasswordsPane();
    await waitForSettingsState(doc, false);

    let dialogLoaded = promiseLoadSubDialog(CHANGE_DIALOG_URL);
    // Settings asks for OS authentication first where the platform supports it.
    let osAuthDone = LoginHelper.getOSAuthEnabled()
      ? OSKeyStoreTestUtils.waitForOSKeyStoreLogin(true)
      : Promise.resolve();
    clickSettingsControl(doc, "addPrimaryPassword");
    await osAuthDone;
    let dialogWin = await dialogLoaded;
    await waitForDialogInputs(dialogWin);
    let dialogDoc = dialogWin.document;

    Assert.ok(
      BrowserTestUtils.isHidden(dialogDoc.getElementById("oldpw")),
      "Current password field is hidden when no Primary Password is set"
    );
    let notSetMessage = dialogDoc.getElementById("message");
    Assert.ok(
      BrowserTestUtils.isVisible(notSetMessage),
      "'Not set' message is shown in place of the current password"
    );
    Assert.ok(notSetMessage.disabled, "'Not set' message cannot be edited");
    let acceptButton = dialogDoc.getElementById("changemp").getButton("accept");
    Assert.ok(acceptButton.disabled, "OK is disabled before typing");

    typeInto(dialogWin, "pw1", PASSWORD);
    Assert.ok(acceptButton.disabled, "OK is disabled until both fields match");
    typeInto(dialogWin, "pw2", PASSWORD);

    let alertText = clickAcceptAndGetAlertText(dialogWin, "changemp");
    Assert.equal(
      await alertText,
      await l10n.formatValue("pp-change-ok"),
      "Success alert is shown"
    );

    Assert.ok(getToken().hasPassword, "Primary Password is set");
    await waitForSettingsState(doc, true);

    BrowserTestUtils.removeTab(gBrowser.selectedTab);
    await getToken().changePassword(PASSWORD, "");
  }
);

add_task(async function test_change_primary_password() {
  await setPrimaryPassword(PASSWORD);
  let doc = await openPasswordsPane();
  await waitForSettingsState(doc, true);

  let dialogLoaded = promiseLoadSubDialog(CHANGE_DIALOG_URL);
  clickSettingsControl(doc, "changePrimaryPassword");
  let dialogWin = await dialogLoaded;
  await waitForDialogInputs(dialogWin);

  Assert.ok(
    BrowserTestUtils.isVisible(dialogWin.document.getElementById("oldpw")),
    "Current password field is shown when a Primary Password is set"
  );
  typeInto(dialogWin, "oldpw", PASSWORD);
  typeInto(dialogWin, "pw1", NEW_PASSWORD);
  typeInto(dialogWin, "pw2", NEW_PASSWORD);

  let alertText = clickAcceptAndGetAlertText(dialogWin, "changemp");
  Assert.equal(
    await alertText,
    await l10n.formatValue("pp-change-ok"),
    "Success alert is shown"
  );
  await waitForSettingsState(doc, true);
  BrowserTestUtils.removeTab(gBrowser.selectedTab);

  await Assert.rejects(
    getToken().changePassword(PASSWORD, ""),
    /./,
    "The old Primary Password no longer works"
  );
  await getToken().changePassword(NEW_PASSWORD, "");
  Assert.ok(
    !getToken().hasPassword,
    "The new Primary Password works and could remove it"
  );
});

add_task(async function test_remove_primary_password() {
  await setPrimaryPassword(PASSWORD);
  let doc = await openPasswordsPane();
  await waitForSettingsState(doc, true);

  let dialogLoaded = promiseLoadSubDialog(REMOVE_DIALOG_URL);
  clickSettingsControl(doc, "turnOffPrimaryPassword");
  let dialogWin = await dialogLoaded;
  await waitForDialogInputs(dialogWin);

  typeInto(dialogWin, "password", PASSWORD);
  let alertText = clickAcceptAndGetAlertText(dialogWin, "removemp");
  Assert.equal(
    await alertText,
    await l10n.formatValue("settings-pp-erased-ok"),
    "Removal alert is shown"
  );

  Assert.ok(!getToken().hasPassword, "Primary Password is removed");
  await waitForSettingsState(doc, false);

  BrowserTestUtils.removeTab(gBrowser.selectedTab);
});
