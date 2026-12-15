/* Any copyright is dedicated to the Public Domain.
   http://creativecommons.org/publicdomain/zero/1.0/ */

"use strict";

const { HistorySwipeAnimation } = ChromeUtils.importESModule(
  "moz-src:///browser/modules/GestureSupport.sys.mjs"
);

add_task(async function test_each_window_has_its_own_instances() {
  let win = await BrowserTestUtils.openNewBrowserWindow();
  await win.gBrowserInit.idleTasksFinished.promise;

  for (let module of [GestureSupport, HistorySwipeAnimation]) {
    let mainInstance = module.forWindow(window);
    let newInstance = module.forWindow(win);
    Assert.ok(
      mainInstance && newInstance,
      `Each window's idle tasks create its ${module.name} instance`
    );
    Assert.notStrictEqual(
      mainInstance,
      newInstance,
      `Each window has its own ${module.name} instance`
    );
  }

  let mainInstances = [
    GestureSupport.forWindow(window),
    HistorySwipeAnimation.forWindow(window),
  ];
  await BrowserTestUtils.closeWindow(win);

  for (let module of [GestureSupport, HistorySwipeAnimation]) {
    Assert.strictEqual(
      module.forWindow(win),
      undefined,
      `Closing a window removes its ${module.name} instance`
    );
  }
  Assert.strictEqual(
    GestureSupport.forWindow(window),
    mainInstances[0],
    "Closing a window leaves the other window's GestureSupport alone"
  );
  Assert.strictEqual(
    HistorySwipeAnimation.forWindow(window),
    mainInstances[1],
    "Closing a window leaves the other window's HistorySwipeAnimation alone"
  );
});
