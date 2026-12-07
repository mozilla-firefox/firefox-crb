/* Any copyright is dedicated to the Public Domain.
 * https://creativecommons.org/publicdomain/zero/1.0/ */

"use strict";

function waitForChecked(command, checked) {
  return BrowserTestUtils.waitForMutationCondition(
    command,
    { attributes: true, attributeFilter: ["checked"] },
    () => command.hasAttribute("checked") == checked
  );
}

add_task(async function test_fullscreen_toggles_only_its_window() {
  let win = await BrowserTestUtils.openNewBrowserWindow();
  let command = win.document.getElementById("View:FullScreen");

  let onFullscreen = BrowserTestUtils.waitForEvent(win, "fullscreen");
  win.fullScreen = true;
  await onFullscreen;
  await waitForChecked(command, true);

  ok(
    win.document.documentElement.hasAttribute("inFullscreen"),
    "The new window is marked as fullscreen"
  );
  ok(
    !document.documentElement.hasAttribute("inFullscreen"),
    "The first window is not marked as fullscreen"
  );
  ok(
    !document.getElementById("View:FullScreen").hasAttribute("checked"),
    "The first window's fullscreen command is not checked"
  );

  onFullscreen = BrowserTestUtils.waitForEvent(win, "fullscreen");
  win.fullScreen = false;
  await onFullscreen;
  await waitForChecked(command, false);
  ok(
    !win.document.documentElement.hasAttribute("inFullscreen"),
    "The new window is no longer marked as fullscreen"
  );

  await BrowserTestUtils.closeWindow(win);
});

add_task(async function test_pointer_lock_warning_is_per_window() {
  let win = await BrowserTestUtils.openNewBrowserWindow();
  await SimpleTest.promiseFocus(win);

  let warning = win.document.getElementById("pointerlock-warning");
  let firstWarning = document.getElementById("pointerlock-warning");

  let shown = BrowserTestUtils.waitForAttribute("onscreen", warning, "");
  win.PointerLock.entered("https://example.com");
  await shown;

  ok(win.PointerLock.isActive, "Pointer lock is active in the new window");
  ok(!PointerLock.isActive, "Pointer lock is not active in the first window");
  ok(
    !firstWarning.hasAttribute("onscreen"),
    "The first window's warning is not shown"
  );

  win.PointerLock.exited();
  ok(!win.PointerLock.isActive, "Pointer lock is no longer active");
  ok(warning.hasAttribute("hidden"), "The new window's warning is hidden");

  await BrowserTestUtils.closeWindow(win);
});
