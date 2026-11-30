/* Any copyright is dedicated to the Public Domain.
   http://creativecommons.org/publicdomain/zero/1.0/ */

"use strict";

function assertNoCategoryDispatchErrors(message) {
  Assert.deepEqual(
    Glean.browserUtils.categoryDispatchError.testGetValue() ?? [],
    [],
    message
  );
}

add_task(async function test_each_window_switches_its_own_buttons() {
  Services.fog.testResetFOG();
  let win1 = await BrowserTestUtils.openNewBrowserWindow();
  let win2 = await BrowserTestUtils.openNewBrowserWindow();
  assertNoCategoryDispatchErrors(
    "No category consumer threw while opening the windows"
  );
  let reload1 = win1.document.getElementById("reload-button");
  let reload2 = win2.document.getElementById("reload-button");

  BrowserTestUtils.startLoadingURIString(
    win1.gBrowser.selectedBrowser,
    "https://example.com/"
  );
  await BrowserTestUtils.browserLoaded(win1.gBrowser.selectedBrowser);
  await TestUtils.waitForCondition(
    () => !reload1.disabled && !reload1.hasAttribute("displaystop"),
    "win1 shows an enabled reload button after the load"
  );
  let reload2Disabled = reload2.disabled;

  win1.CombinedStopReload.switchToStop(null, null);
  Assert.ok(reload1.hasAttribute("displaystop"), "win1 shows stop");
  Assert.ok(!reload2.hasAttribute("displaystop"), "win2 still shows reload");

  win1.CombinedStopReload.switchToReload();
  Assert.ok(!reload1.hasAttribute("displaystop"), "win1 shows reload again");
  Assert.ok(reload1.disabled, "win1's reload button is briefly disabled");
  Assert.equal(
    reload2.disabled,
    reload2Disabled,
    "win2's reload button is unchanged"
  );
  await TestUtils.waitForCondition(
    () => !reload1.disabled,
    "win1's reload button is enabled again"
  );

  await BrowserTestUtils.closeWindow(win1);

  win2.CombinedStopReload.switchToStop(null, null);
  Assert.ok(
    reload2.hasAttribute("displaystop"),
    "Closing another window leaves win2's buttons working"
  );
  win2.CombinedStopReload.switchToReload();
  Assert.ok(!reload2.hasAttribute("displaystop"), "win2 shows reload again");

  await BrowserTestUtils.closeWindow(win2);
  assertNoCategoryDispatchErrors(
    "No category consumer threw while closing the windows"
  );
});
