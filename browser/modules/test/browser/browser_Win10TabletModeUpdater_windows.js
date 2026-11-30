/* Any copyright is dedicated to the Public Domain.
   http://creativecommons.org/publicdomain/zero/1.0/ */

"use strict";

const TOPIC = "tablet-mode-change";

function countTabletModeObservers() {
  return [...Services.obs.enumerateObservers(TOPIC)].length;
}

function inTabletMode(win) {
  return win.document.documentElement.hasAttribute("win10-tablet-mode");
}

add_task(async function test_each_window_follows_tablet_mode() {
  let observersBefore = countTabletModeObservers();
  let win = await BrowserTestUtils.openNewBrowserWindow();
  Assert.greater(
    countTabletModeObservers(),
    observersBefore,
    "Opening a window adds its observers"
  );

  Services.obs.notifyObservers(null, TOPIC, "win10-tablet-mode");
  Assert.ok(
    inTabletMode(window) && inTabletMode(win),
    "Entering tablet mode sets the attribute in each window"
  );
  Services.obs.notifyObservers(null, TOPIC, "normal-mode");
  Assert.ok(
    !inTabletMode(window) && !inTabletMode(win),
    "Leaving tablet mode removes the attribute from each window"
  );

  await BrowserTestUtils.closeWindow(win);
  Assert.equal(
    countTabletModeObservers(),
    observersBefore,
    "Closing the window removes its observers"
  );
});
