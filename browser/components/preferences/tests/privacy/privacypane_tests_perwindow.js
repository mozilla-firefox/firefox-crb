// This file gets imported into the same scope as head.js.
/* import-globals-from head.js */

async function runTestOnPrivacyPrefPane(testFunc) {
  info("runTestOnPrivacyPrefPane entered");
  let tab = await BrowserTestUtils.openNewForegroundTab(
    gBrowser,
    "about:preferences",
    true,
    true
  );
  let browser = tab.linkedBrowser;
  info("loaded about:preferences");
  await browser.contentWindow.gotoPref("panePrivacy");
  info("viewing privacy pane, executing testFunc");
  await testFunc(browser.contentWindow);
  BrowserTestUtils.removeTab(tab);
}

function controlChanged(element) {
  element.doCommand();
}

function isButtonDisabled(button) {
  return !!(button.disabled || button.parentDisabled);
}

async function test_dependent_elements_redesigned(win) {
  const SANITIZE_PREF = "privacy.sanitize.sanitizeOnShutdown";
  await SpecialPowers.pushPrefEnv({
    set: [
      [SANITIZE_PREF, false],
      ["browser.privatebrowsing.autostart", false],
    ],
  });

  let checkbox = win.document.getElementById("alwaysClear");
  ok(checkbox, "custom checkbox should exist");
  ok(!checkbox.checked, "custom is unchecked");

  let settingsButton = win.document.getElementById("clearDataSettings");
  ok(settingsButton, "choose what to clear button should exist");
  await TestUtils.waitForCondition(
    () => isButtonDisabled(settingsButton),
    "button is disabled while custom is unchecked"
  );

  let clearInfo = win.document.getElementById("clearOnCloseInfo");
  ok(clearInfo, "clear on close status bar should exist");
  let waitForInfo = (l10nId, msg) =>
    TestUtils.waitForCondition(
      () =>
        BrowserTestUtils.isVisible(clearInfo) &&
        clearInfo.getAttribute("data-l10n-id") == l10nId,
      msg
    );
  await waitForInfo(
    "sitedata-clear-on-close-info-keep",
    "status bar says data is kept while nothing is cleared on quit"
  );

  await updateCheckBoxElement(checkbox, true);
  ok(Services.prefs.getBoolPref(SANITIZE_PREF), "sanitizeOnShutdown is on");
  await TestUtils.waitForCondition(
    () => !isButtonDisabled(settingsButton),
    "button is enabled once custom is checked"
  );
  await waitForInfo(
    "sitedata-clear-on-close-info-delete",
    "status bar says data is deleted once clearing is on"
  );

  let dialogPromise = promiseLoadSubDialog(
    "chrome://browser/content/sanitize_v2.xhtml"
  );
  settingsButton.click();
  let dialogWin = await dialogPromise;
  ok(dialogWin, "clicking choose what to clear opens the dialog");
  let dialogEl = dialogWin.document.querySelector("dialog");
  ok(
    dialogEl.hasAttribute("inClearOnShutdown"),
    "dialog is in clear on shutdown mode"
  );
  dialogEl.cancelDialog();

  await updateCheckBoxElement(checkbox, false);
  ok(!Services.prefs.getBoolPref(SANITIZE_PREF), "sanitizeOnShutdown is off");
  await waitForInfo(
    "sitedata-clear-on-close-info-keep",
    "status bar says data is kept again when unchecked"
  );

  await SpecialPowers.pushPrefEnv({
    set: [
      [SANITIZE_PREF, true],
      ["browser.privatebrowsing.autostart", true],
    ],
  });
  await TestUtils.waitForCondition(
    () => isButtonDisabled(checkbox) && isButtonDisabled(settingsButton),
    "custom and the button are disabled in permanent PBM"
  );
  await waitForInfo(
    "sitedata-delete-on-close-private-browsing4",
    "status bar shows the permanent private browsing message"
  );

  await SpecialPowers.popPrefEnv();
  await SpecialPowers.popPrefEnv();
}

function test_custom_retention(controlToChange) {
  return async function test_custom_retention_fn(win) {
    let neverRemember = win.document.getElementById("privateBrowsingAutoStart");
    ok(neverRemember, "never remember history checkbox should exist");
    ok(!neverRemember.checked, "history is expected to still be remembered");

    let paneChange = waitForPaneChange("sitedataAdvanced", win);
    win.document.getElementById("sitedataAdvancedButton").click();
    await paneChange;

    let control = win.document.querySelector(
      `setting-group[groupid='cookiesAndSiteDataAdvanced'] #${controlToChange}`
    );
    ok(control, "the control to change should exist");
    await updateCheckBoxElement(control, !control.checked);
  };
}

const gPrefCache = new Map();

function cache_preferences(win) {
  let prefs = win.Preferences.getAll();
  for (let pref of prefs) {
    gPrefCache.set(pref.id, pref.value);
  }
}

function reset_preferences(win) {
  let prefs = win.Preferences.getAll();
  // Avoid assigning undefined, which means clearing a "user"/test pref value
  for (let pref of prefs) {
    if (gPrefCache.has(pref.id)) {
      pref.value = gPrefCache.get(pref.id);
    }
  }
}

function run_test_subset(subset) {
  info("subset: " + Array.from(subset, x => x.name).join(",") + "\n");
  let tests = [cache_preferences, ...subset, reset_preferences];
  for (let test of tests) {
    add_task(runTestOnPrivacyPrefPane.bind(undefined, test));
  }
}
