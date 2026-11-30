/* Any copyright is dedicated to the Public Domain.
   http://creativecommons.org/publicdomain/zero/1.0/ */

"use strict";

const PREF = "ui.prefersReducedMotion";

add_task(async function test_each_window_follows_the_media_query() {
  let win = await BrowserTestUtils.openNewBrowserWindow();
  await win.gBrowserInit.idleTasksFinished.promise;

  for (let reduce of [false, true, false]) {
    await SpecialPowers.pushPrefEnv({ set: [[PREF, reduce ? 1 : 0]] });
    for (let w of [window, win]) {
      await TestUtils.waitForCondition(
        () => w.gReduceMotion == reduce,
        `gReduceMotion follows the media query (${reduce})`
      );
      Assert.equal(
        w.gReduceMotion,
        reduce,
        "The window's idle task started reading the media query"
      );
    }
    await SpecialPowers.popPrefEnv();
  }

  win.gReduceMotionOverride = true;
  Assert.ok(win.gReduceMotion, "gReduceMotionOverride takes precedence");
  Assert.equal(
    window.gReduceMotion,
    window.matchMedia("(prefers-reduced-motion: reduce)").matches,
    "Another window's override does not change this window"
  );

  await BrowserTestUtils.closeWindow(win);
});
