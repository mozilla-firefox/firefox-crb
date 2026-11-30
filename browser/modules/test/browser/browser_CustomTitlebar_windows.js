/* Any copyright is dedicated to the Public Domain.
   http://creativecommons.org/publicdomain/zero/1.0/ */

"use strict";

const PREF = "browser.tabs.inTitlebar";

function hasCustomTitlebar(win) {
  return win.document.documentElement.hasAttribute("customtitlebar");
}

add_task(async function test_each_window_applies_its_own_state() {
  let win = await BrowserTestUtils.openNewBrowserWindow();

  if (!win.CustomTitlebar.systemSupported) {
    Assert.ok(
      !hasCustomTitlebar(win) && !hasCustomTitlebar(window),
      "Without system support no window gets a custom titlebar"
    );
    await BrowserTestUtils.closeWindow(win);
    return;
  }

  await SpecialPowers.pushPrefEnv({ set: [[PREF, 1]] });
  await TestUtils.waitForCondition(
    () => hasCustomTitlebar(win) && hasCustomTitlebar(window),
    "Turning the pref on gives both windows a custom titlebar"
  );

  win.CustomTitlebar.allowedBy("test", false);
  Assert.ok(
    !hasCustomTitlebar(win),
    "A condition set in the new window turns off its custom titlebar"
  );
  Assert.ok(
    hasCustomTitlebar(window),
    "The condition leaves the other window's custom titlebar on"
  );
  window.CustomTitlebar.allowedBy("other", false);
  window.CustomTitlebar.allowedBy("other", true);
  Assert.ok(
    hasCustomTitlebar(window),
    "Updating the other window ignores the new window's condition"
  );
  win.CustomTitlebar.allowedBy("test", true);
  Assert.ok(
    hasCustomTitlebar(win),
    "Clearing the condition turns the new window's custom titlebar back on"
  );

  await SpecialPowers.pushPrefEnv({ set: [[PREF, 0]] });
  await TestUtils.waitForCondition(
    () => !hasCustomTitlebar(win) && !hasCustomTitlebar(window),
    "Turning the pref off removes both windows' custom titlebars"
  );

  await SpecialPowers.popPrefEnv();
  await SpecialPowers.popPrefEnv();
  await BrowserTestUtils.closeWindow(win);
});
