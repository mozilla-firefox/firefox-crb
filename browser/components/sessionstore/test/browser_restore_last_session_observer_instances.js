/* Any copyright is dedicated to the Public Domain.
   http://creativecommons.org/publicdomain/zero/1.0/ */

"use strict";

const { sinon } = ChromeUtils.importESModule(
  "resource://testing-common/Sinon.sys.mjs"
);

function isRestoreEnabled(win) {
  return !win.document
    .getElementById("Browser:RestoreLastSession")
    .hasAttribute("disabled");
}

add_task(async function test_each_window_tracks_the_last_session() {
  Assert.ok(
    !isRestoreEnabled(window),
    "The main window starts with nothing to restore"
  );

  let sandbox = sinon.createSandbox();
  registerCleanupFunction(() => sandbox.restore());
  sandbox.stub(SessionStore, "canRestoreLastSession").get(() => true);

  let win = await BrowserTestUtils.openNewBrowserWindow();
  await TestUtils.waitForCondition(
    () => isRestoreEnabled(win),
    "The category entry enables restoring in the new window"
  );
  Assert.ok(
    !isRestoreEnabled(window),
    "Opening a window leaves the main window's command alone"
  );

  Services.obs.notifyObservers(null, "sessionstore-last-session-cleared");
  Assert.ok(
    !isRestoreEnabled(win),
    "Clearing the last session disables restoring in the new window"
  );

  Services.obs.notifyObservers(null, "sessionstore-last-session-re-enable");
  Assert.ok(
    isRestoreEnabled(win),
    "Re-enabling the last session enables restoring in the new window"
  );
  Assert.ok(
    !isRestoreEnabled(window),
    "The main window, which had nothing to restore, does not observe"
  );

  await BrowserTestUtils.closeWindow(win);
  sandbox.restore();
});
