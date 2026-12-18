/* Any copyright is dedicated to the Public Domain.
   http://creativecommons.org/publicdomain/zero/1.0/ */

"use strict";

const { TrustPanel: TrustPanelModule } = ChromeUtils.importESModule(
  "moz-src:///browser/components/controlcenter/TrustPanel.sys.mjs"
);

add_setup(async function () {
  await SpecialPowers.pushPrefEnv({
    // Hover previews can block opening the trust panel.
    set: [["browser.tabs.hoverPreview.enabled", false]],
  });
});

async function checkPanelHost(win, expectedHost) {
  await UrlbarTestUtils.openTrustPanel(win);
  Assert.equal(
    win.document.getElementById("trustpanel-popup-host").value,
    expectedHost,
    "The window's trust panel shows its own site"
  );
  await UrlbarTestUtils.closeTrustPanel(win);
}

add_task(async function test_each_window_has_its_own_instance() {
  let tab = await BrowserTestUtils.openNewForegroundTab(
    gBrowser,
    "https://example.com"
  );
  let win = await BrowserTestUtils.openNewBrowserWindow();
  BrowserTestUtils.startLoadingURIString(
    win.gBrowser.selectedBrowser,
    "https://example.org"
  );
  await BrowserTestUtils.browserLoaded(win.gBrowser.selectedBrowser);

  Assert.strictEqual(
    window.gTrustPanelHandler,
    TrustPanelModule.forWindow(window),
    "gTrustPanelHandler is the main window's instance"
  );
  Assert.strictEqual(
    win.gTrustPanelHandler,
    TrustPanelModule.forWindow(win),
    "gTrustPanelHandler is the new window's instance"
  );
  Assert.notStrictEqual(
    win.gTrustPanelHandler,
    window.gTrustPanelHandler,
    "Each window has its own instance"
  );

  await checkPanelHost(window, "example.com");
  await checkPanelHost(win, "example.org");

  await BrowserTestUtils.closeWindow(win);

  await checkPanelHost(window, "example.com");

  BrowserTestUtils.removeTab(tab);
});
