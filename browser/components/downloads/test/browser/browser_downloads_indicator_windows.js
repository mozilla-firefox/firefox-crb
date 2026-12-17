/* Any copyright is dedicated to the Public Domain.
   http://creativecommons.org/publicdomain/zero/1.0/ */

"use strict";

const {
  DownloadsButton: DownloadsButtonModule,
  DownloadsIndicatorView: DownloadsIndicatorViewModule,
} = ChromeUtils.importESModule(
  "moz-src:///browser/components/downloads/DownloadsIndicator.sys.mjs"
);

function isButtonHidden(win) {
  return win.document.getElementById("downloads-button").hidden;
}

add_setup(async function () {
  await SpecialPowers.pushPrefEnv({
    set: [["browser.download.autohideButton", true]],
  });
  await task_resetState();
});

add_task(async function test_each_window_has_its_own_instances() {
  let win = await BrowserTestUtils.openNewBrowserWindow();

  for (let w of [window, win]) {
    Assert.strictEqual(
      w.DownloadsButton,
      DownloadsButtonModule.forWindow(w),
      "DownloadsButton is the window's instance"
    );
    Assert.strictEqual(
      w.DownloadsIndicatorView,
      DownloadsIndicatorViewModule.forWindow(w),
      "DownloadsIndicatorView is the window's instance"
    );
  }
  Assert.notStrictEqual(
    win.DownloadsButton,
    DownloadsButton,
    "Each window has its own DownloadsButton"
  );
  Assert.notStrictEqual(
    win.DownloadsIndicatorView,
    DownloadsIndicatorView,
    "Each window has its own DownloadsIndicatorView"
  );

  DownloadsButton.hide();
  win.DownloadsButton.hide();
  Assert.ok(
    isButtonHidden(window) && isButtonHidden(win),
    "The button is hidden in both windows"
  );

  win.DownloadsButton.unhide();
  Assert.ok(!isButtonHidden(win), "The new window shows its button");
  Assert.ok(
    isButtonHidden(window),
    "Showing the button in the new window leaves the first window's alone"
  );

  await BrowserTestUtils.closeWindow(win);

  DownloadsButton.unhide();
  Assert.ok(
    !isButtonHidden(window),
    "The remaining window still shows its button after the other closed"
  );
  DownloadsButton.hide();
});
