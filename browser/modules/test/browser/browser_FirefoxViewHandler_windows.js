/* Any copyright is dedicated to the Public Domain.
   http://creativecommons.org/publicdomain/zero/1.0/ */

"use strict";

const BUTTON_ID = "firefox-view-button";

add_task(async function test_each_window_has_its_own_firefox_view_tab() {
  CustomizableUI.addWidgetToArea(BUTTON_ID, CustomizableUI.AREA_NAVBAR, 0);
  registerCleanupFunction(() => CustomizableUI.reset());

  let win1 = await BrowserTestUtils.openNewBrowserWindow();
  let win2 = await BrowserTestUtils.openNewBrowserWindow();

  win1.FirefoxViewHandler.openTab();
  let tab1 = win1.FirefoxViewHandler.tab;
  Assert.ok(tab1, "win1 has a Firefox View tab");
  Assert.equal(tab1.documentGlobal, win1, "The tab is in win1");
  Assert.equal(win1.gBrowser.selectedTab, tab1, "win1 selected its tab");
  Assert.strictEqual(
    win2.FirefoxViewHandler.tab,
    null,
    "win2 has no Firefox View tab"
  );

  win2.FirefoxViewHandler.openTab();
  let tab2 = win2.FirefoxViewHandler.tab;
  Assert.ok(tab2 && tab2 != tab1, "win2 has its own Firefox View tab");
  Assert.equal(tab2.documentGlobal, win2, "The tab is in win2");
  Assert.equal(
    win1.FirefoxViewHandler.tab,
    tab1,
    "win1 keeps its Firefox View tab"
  );

  win2.gBrowser.removeTab(tab2);
  Assert.strictEqual(
    win2.FirefoxViewHandler.tab,
    null,
    "Closing win2's tab clears win2's Firefox View tab"
  );
  Assert.equal(
    win1.FirefoxViewHandler.tab,
    tab1,
    "Closing win2's tab leaves win1's Firefox View tab"
  );
  win2.FirefoxViewHandler.openTab();
  tab2 = win2.FirefoxViewHandler.tab;

  CustomizableUI.removeWidgetFromArea(BUTTON_ID);
  for (let [win, tab] of [
    [win1, tab1],
    [win2, tab2],
  ]) {
    Assert.ok(
      !tab.isConnected,
      "The window's init listens for the button's removal and closes its tab"
    );
    Assert.strictEqual(
      win.FirefoxViewHandler.tab,
      null,
      "The window has no Firefox View tab after the button is removed"
    );
  }

  await BrowserTestUtils.closeWindow(win1);
  CustomizableUI.addWidgetToArea(BUTTON_ID, CustomizableUI.AREA_NAVBAR, 0);
  Assert.ok(
    win2.document.getElementById(BUTTON_ID),
    "Adding the button back after a window closed still works"
  );

  await BrowserTestUtils.closeWindow(win2);
});
