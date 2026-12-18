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
  let customCheckbox = win.document.getElementById("customClearOnClose");
  ok(customCheckbox, "custom clear on close checkbox should exist");

  let settingsButton = win.document.getElementById("clearDataSettings");
  ok(settingsButton, "clear data settings button should exist");

  await updateCheckBoxElement(customCheckbox, false);
  await BrowserTestUtils.waitForMutationCondition(
    settingsButton,
    { attributes: true, subtree: true },
    () => isButtonDisabled(settingsButton)
  );
  ok(isButtonDisabled(settingsButton), "button is disabled when unchecked");

  await updateCheckBoxElement(customCheckbox, true);
  await BrowserTestUtils.waitForMutationCondition(
    settingsButton,
    { attributes: true, subtree: true },
    () => !isButtonDisabled(settingsButton)
  );
  ok(!isButtonDisabled(settingsButton), "button is enabled when checked");

  await updateCheckBoxElement(customCheckbox, false);
  await BrowserTestUtils.waitForMutationCondition(
    settingsButton,
    { attributes: true, subtree: true },
    () => isButtonDisabled(settingsButton)
  );
  ok(isButtonDisabled(settingsButton), "button is disabled when unchecked");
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
