/* Any copyright is dedicated to the Public Domain.
   http://creativecommons.org/publicdomain/zero/1.0/ */

"use strict";

const { CaptivePortalWatcher: CaptivePortalWatcherModule } =
  ChromeUtils.importESModule(
    "moz-src:///browser/modules/CaptivePortalWatcher.sys.mjs"
  );

// CaptivePortalWatcher adds an https-only exception for the canonical URL
// each time a portal is detected.
registerCleanupFunction(() =>
  Services.perms.removeByType("https-only-load-insecure")
);

function getNotification(win) {
  return win.gNotificationBox.getNotificationWithValue(
    "captive-portal-detected"
  );
}

async function detectPortal(windows) {
  Services.obs.notifyObservers(null, "captive-portal-login");
  await TestUtils.waitForCondition(
    () => windows.every(getNotification),
    "Waiting for each window to show the captive portal notification"
  );
}

async function freePortal(windows) {
  Services.obs.notifyObservers(null, "captive-portal-login-abort");
  await TestUtils.waitForCondition(
    () => !windows.some(getNotification),
    "Waiting for each window to remove the captive portal notification"
  );
}

add_task(async function test_each_window_has_its_own_instance() {
  let win = await BrowserTestUtils.openNewBrowserWindow();

  Assert.strictEqual(
    window.CaptivePortalWatcher,
    CaptivePortalWatcherModule.forWindow(window),
    "CaptivePortalWatcher is the main window's instance"
  );
  Assert.strictEqual(
    win.CaptivePortalWatcher,
    CaptivePortalWatcherModule.forWindow(win),
    "CaptivePortalWatcher is the new window's instance"
  );
  Assert.notStrictEqual(
    win.CaptivePortalWatcher,
    window.CaptivePortalWatcher,
    "Each window has its own instance"
  );

  await detectPortal([window, win]);
  for (let w of [window, win]) {
    Assert.ok(getNotification(w), "The window shows the notification");
  }
  await freePortal([window, win]);
  for (let w of [window, win]) {
    Assert.ok(!getNotification(w), "The window removed the notification");
  }

  await BrowserTestUtils.closeWindow(win);

  await detectPortal([window]);
  Assert.ok(
    getNotification(window),
    "The remaining window still shows the notification after the other closed"
  );
  await freePortal([window]);
});
