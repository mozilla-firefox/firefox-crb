/* Any copyright is dedicated to the Public Domain.
   http://creativecommons.org/publicdomain/zero/1.0/ */

"use strict";

const { AeroPeek } = ChromeUtils.importESModule(
  "resource:///modules/WindowsPreviewPerTab.sys.mjs"
);

function hasPreviews(win) {
  return AeroPeek.windows.some(tabWindow => tabWindow.win == win);
}

add_task(async function test_each_window_registers_its_previews() {
  await SpecialPowers.pushPrefEnv({
    set: [["browser.taskbar.previews.enable", true]],
  });
  Assert.ok(hasPreviews(window), "Enabling previews registers the window");

  let win = await BrowserTestUtils.openNewBrowserWindow();
  await win.gBrowserInit.idleTasksFinished.promise;
  Assert.ok(hasPreviews(win), "The new window's idle task registers it");

  await BrowserTestUtils.closeWindow(win);
  Assert.ok(!hasPreviews(win), "Closing the window unregisters it");
  Assert.ok(hasPreviews(window), "The other window stays registered");

  await SpecialPowers.popPrefEnv();
});
