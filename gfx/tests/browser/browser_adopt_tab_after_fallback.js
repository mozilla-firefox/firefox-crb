/* Any copyright is dedicated to the Public Domain.
   http://creativecommons.org/publicdomain/zero/1.0/ */

"use strict";

/**
 * Checks that a tab can move between windows opened before and after we fell
 * back to software rendering.
 */

const gfxInfo = Cc["@mozilla.org/gfx/info;1"].getService(Ci.nsIGfxInfo);

function hwCompositingEnabled() {
  let { status } = gfxInfo.getFeatures().hwCompositing;
  return status == "available" || status == "force_enabled";
}

function repaint(browser, color) {
  return SpecialPowers.spawn(browser, [color], async bg => {
    let painted = ContentTaskUtils.waitForEvent(content, "MozAfterPaint");
    content.document.body.style.backgroundColor = bg;
    await painted;
  });
}

add_task(async function test_adopt_tab_after_fallback() {
  Assert.ok(gfxInfo.usingGPUProcess, "Should start with a GPU process");
  Assert.ok(hwCompositingEnabled(), "Should start with hardware compositing");

  let tab = await BrowserTestUtils.openNewForegroundTab(
    gBrowser,
    "data:text/html,<body>Text"
  );
  await repaint(tab.linkedBrowser, "red");

  window.windowUtils.triggerDeviceReset();
  await TestUtils.waitForCondition(
    () => !hwCompositingEnabled(),
    "Waiting for the fallback to software"
  );
  Assert.ok(gfxInfo.usingGPUProcess, "Should still have a GPU process");

  // The tab must be connected to the new compositor of the old window first.
  await repaint(tab.linkedBrowser, "yellow");

  let win = await BrowserTestUtils.openNewBrowserWindow();

  let reinitialized = 0;
  let observer = () => reinitialized++;
  Services.obs.addObserver(observer, "compositor-reinitialized");

  let adoptedTab = win.gBrowser.adoptTab(tab, { selectTab: true });
  // Ensures that the compositor has processed the adoption.
  win.windowUtils.syncFlushCompositor();
  await repaint(adoptedTab.linkedBrowser, "lime");

  Services.obs.removeObserver(observer, "compositor-reinitialized");
  Assert.equal(reinitialized, 0, "Should not have crashed the GPU process");

  await BrowserTestUtils.closeWindow(win);
});
