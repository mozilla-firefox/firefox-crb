/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

add_task(async function test_bookmarks_toolbar_on_private_new_tab() {
  await SpecialPowers.pushPrefEnv({
    set: [["browser.toolbars.bookmarks.visibility", "newtab"]],
  });

  const win = await BrowserTestUtils.openNewBrowserWindow({ private: true });
  try {
    const { document, gBrowser } = win;
    const toolbar = document.getElementById("PersonalToolbar");

    // Start on an ordinary page so the toolbar has to become visible again.
    await BrowserTestUtils.openNewForegroundTab(
      gBrowser,
      "data:text/html,<title>Private browsing test</title>"
    );
    await TestUtils.waitForCondition(
      () => toolbar.collapsed,
      "Only Show on New Tab hides the toolbar on a normal page"
    );

    const tabOpened = BrowserTestUtils.waitForEvent(
      gBrowser.tabContainer,
      "TabOpen"
    );
    document.getElementById("tabs-newtab-button").click();
    const { target: tab } = await tabOpened;
    Assert.equal(gBrowser.selectedTab, tab, "The new private tab is selected");
    await TestUtils.waitForCondition(
      () => !toolbar.collapsed && BrowserTestUtils.isVisible(toolbar),
      "The bookmarks toolbar is visible on the new private tab"
    );
  } finally {
    await BrowserTestUtils.closeWindow(win);
  }
});
