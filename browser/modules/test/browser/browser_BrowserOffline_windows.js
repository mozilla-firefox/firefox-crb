/* Any copyright is dedicated to the Public Domain.
   http://creativecommons.org/publicdomain/zero/1.0/ */

"use strict";

function isChecked(win) {
  return win.document
    .getElementById("cmd_toggleOfflineStatus")
    .hasAttribute("checked");
}

add_task(async function test_each_window_updates_its_own_command() {
  registerCleanupFunction(() => {
    Services.io.offline = false;
  });

  let win1 = await BrowserTestUtils.openNewBrowserWindow();
  let win2 = await BrowserTestUtils.openNewBrowserWindow();
  for (let win of [win1, win2]) {
    Assert.ok(!isChecked(win), "Not checked when online");
  }

  win1.BrowserOffline.toggleOfflineStatus();
  Assert.ok(Services.io.offline, "toggleOfflineStatus goes offline");
  for (let win of [window, win1, win2]) {
    Assert.ok(isChecked(win), "Checked in every window");
  }
  if (AppConstants.platform == "macosx") {
    Assert.ok(
      isChecked(Services.appShell.hiddenDOMWindow),
      "Checked in the macOS hidden window"
    );
  }

  await BrowserTestUtils.closeWindow(win1);

  win2.BrowserOffline.toggleOfflineStatus();
  Assert.ok(!Services.io.offline, "toggleOfflineStatus goes back online");
  for (let win of [window, win2]) {
    Assert.ok(!isChecked(win), "The remaining windows' commands are updated");
  }

  await BrowserTestUtils.closeWindow(win2);
});
