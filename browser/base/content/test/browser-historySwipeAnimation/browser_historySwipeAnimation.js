/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

const { HistorySwipeAnimation } = ChromeUtils.importESModule(
  "moz-src:///browser/modules/GestureSupport.sys.mjs"
);

function test() {
  waitForExplicitFinish();

  BrowserCommands.openTab();
  let tab = gBrowser.selectedTab;
  registerCleanupFunction(function () {
    gBrowser.removeTab(tab);
  });

  let historySwipeAnimation = HistorySwipeAnimation.forWindow(window);
  ok(historySwipeAnimation, "HistorySwipeAnimation exists for the window.");

  if (!historySwipeAnimation._isSupported()) {
    is(
      historySwipeAnimation.active,
      false,
      "History swipe animation is not " +
        "active when not supported by the platform."
    );
    finish();
    return;
  }

  is(
    historySwipeAnimation.active,
    true,
    "History swipe animation support " +
      "was successfully initialized when supported."
  );

  test0();

  function test0() {
    // Test uninit of HistorySwipeAnimation.
    // This test MUST be the last one to execute.
    HistorySwipeAnimation.uninit(window);
    is(
      historySwipeAnimation.active,
      false,
      "History swipe animation support was successfully uninitialized"
    );
    registerCleanupFunction(() => HistorySwipeAnimation.init(window));
    finish();
  }
}
