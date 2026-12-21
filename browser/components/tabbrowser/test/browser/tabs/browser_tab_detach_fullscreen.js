/* Any copyright is dedicated to the Public Domain.
   http://creativecommons.org/publicdomain/zero/1.0/ */

"use strict";

// Only macOS leaves the position of a window detached from fullscreen unset.
// Other platforms need the drop position to select the destination screen.

/**
 * Drags aTab out of the tab strip and returns the properties that would have
 * been passed to the new window, without opening one.
 *
 * @param {MozTabbrowserTab} aTab
 * @returns {object}
 */
async function detachTabWithoutOpeningWindow(aTab) {
  await BrowserTestUtils.allTabOpenAnimationsFinished(window);
  let props;
  let originalFn = gBrowser.replaceTabsWithWindow;
  gBrowser.replaceTabsWithWindow = (contextTab, options) => {
    props = options;
    return null;
  };
  try {
    await EventUtils.synthesizePlainDragAndDrop({
      srcElement: aTab,
      // destElement is null because tab detaching happens due to a
      // drag'n'drop on an invalid drop target.
      destElement: null,
      // Don't move horizontally because that could cause a tab move
      // animation, and there's code to prevent a tab detaching if the dragged
      // tab is released while the animation is running.
      stepX: 0,
      stepY: 100,
    });
  } finally {
    gBrowser.replaceTabsWithWindow = originalFn;
  }
  return props;
}

async function toggleFullScreen() {
  let fullScreenToggled = BrowserTestUtils.waitForEvent(window, "fullscreen");
  document.getElementById("View:FullScreen").doCommand();
  await fullScreenToggled;
}

add_setup(async function () {
  await SpecialPowers.pushPrefEnv({
    // Keep the tab strip visible in fullscreen so that we can drag a tab out
    // of it.
    set: [["browser.fullscreen.autohide", false]],
  });
  registerCleanupFunction(async () => {
    if (window.fullScreen) {
      await toggleFullScreen();
    }
  });
});

add_task(async function test_detach_from_normal_window() {
  let tab = await BrowserTestUtils.openNewForegroundTab(
    gBrowser,
    "about:blank"
  );

  let props = await detachTabWithoutOpeningWindow(tab);
  ok(props, "The tab was detached");
  ok(Number.isFinite(props.screenX), "The drop position was passed along");
  ok(Number.isFinite(props.screenY), "The drop position was passed along");
  ok(
    !props.suppressinitialfullscreen,
    "The new window doesn't need to suppress its initial fullscreen"
  );

  BrowserTestUtils.removeTab(tab);
});

add_task(
  { skip_if: () => AppConstants.platform != "macosx" },
  async function test_drop_onto_other_fullscreen_window() {
    let tab = await BrowserTestUtils.openNewForegroundTab(
      gBrowser,
      "https://example.com/"
    );
    let otherWindow = await BrowserTestUtils.openNewBrowserWindow();

    // Make the other window a fullscreen window under the drop point, like the
    // other window of a Split View when the tab is dropped on its title bar.
    let properties = {
      fullScreen: true,
      screenX: window.screenX,
      screenY: window.screenY,
      outerWidth: window.outerWidth,
      outerHeight: window.outerHeight,
    };
    for (let [name, value] of Object.entries(properties)) {
      Object.defineProperty(otherWindow, name, { value, configurable: true });
    }
    await SimpleTest.promiseFocus(window);

    let props = await detachTabWithoutOpeningWindow(tab);
    ok(!props, "The tab was not detached into a new window");
    ok(!gBrowser.tabs.includes(tab), "The tab left this window");
    is(
      otherWindow.gBrowser.tabs.length,
      2,
      "The tab moved to the other window"
    );
    is(
      otherWindow.gBrowser.tabs.at(-1).linkedBrowser.currentURI.spec,
      "https://example.com/",
      "The moved tab is at the end of the other window's tab strip"
    );

    for (let name of Object.keys(properties)) {
      delete otherWindow[name];
    }
    BrowserTestUtils.removeTab(otherWindow.gBrowser.tabs.at(-1));
    await BrowserTestUtils.closeWindow(otherWindow);
  }
);

add_task(async function test_detach_from_fullscreen_window() {
  let tab = await BrowserTestUtils.openNewForegroundTab(
    gBrowser,
    "about:blank"
  );

  await toggleFullScreen();
  ok(window.fullScreen, "The window is in fullscreen");

  let props = await detachTabWithoutOpeningWindow(tab);
  ok(props, "The tab was detached");
  if (AppConstants.platform == "macosx") {
    ok(
      !("screenX" in props) && !("screenY" in props),
      "The new window picks its own position"
    );
    is(
      props.suppressinitialfullscreen,
      1,
      "The new window doesn't enter fullscreen on its initial show"
    );
  } else {
    ok(Number.isFinite(props.screenX), "The drop position was passed along");
    ok(Number.isFinite(props.screenY), "The drop position was passed along");
  }

  await toggleFullScreen();
  ok(!window.fullScreen, "The window left fullscreen");

  BrowserTestUtils.removeTab(tab);
});

add_task(
  { skip_if: () => AppConstants.platform != "macosx" },
  async function test_single_tab_fullscreen_window_stays() {
    is(gBrowser.tabs.length, 1, "The window has a single tab");

    await toggleFullScreen();
    ok(window.fullScreen, "The window is in fullscreen");

    let movedOrResized = false;
    window.moveTo = window.resizeTo = () => {
      movedOrResized = true;
    };
    try {
      let props = await detachTabWithoutOpeningWindow(gBrowser.selectedTab);
      ok(!props, "The tab was not detached");
    } finally {
      delete window.moveTo;
      delete window.resizeTo;
    }
    ok(!movedOrResized, "The window was neither moved nor resized");
    ok(window.fullScreen, "The window is still in fullscreen");

    await toggleFullScreen();
  }
);
