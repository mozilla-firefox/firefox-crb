/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

add_task(async function test_bookmarks_toolbar_on_private_new_tab() {
  await SpecialPowers.pushPrefEnv({
    set: [
      ["browser.privatebrowsing.felt-privacy-v1", true],
      ["browser.toolbars.bookmarks.visibility", "newtab"],
    ],
  });

  // Start on an ordinary page so the toolbar has to become visible again.
  const url = "data:text/html,<title>Private browsing test</title>";
  const win = await BrowserTestUtils.openNewBrowserWindow({ private: true });
  try {
    await BrowserTestUtils.withNewTab(
      { gBrowser: win.gBrowser, url },
      async () => {
        const toolbar = win.document.getElementById("PersonalToolbar");
        await TestUtils.waitForCondition(
          () => toolbar.collapsed,
          "Only Show on New Tab hides the toolbar on a normal page"
        );
        const opened = BrowserTestUtils.waitForEvent(
          win.gBrowser.tabContainer,
          "TabOpen"
        );
        win.document.getElementById("tabs-newtab-button").click();
        const { target: tab } = await opened;
        try {
          Assert.equal(win.gBrowser.selectedTab, tab);
          await TestUtils.waitForCondition(
            () => BrowserTestUtils.isVisible(toolbar),
            "The bookmarks toolbar is visible on the new private tab"
          );
        } finally {
          BrowserTestUtils.removeTab(tab);
        }
      }
    );
  } finally {
    await BrowserTestUtils.closeWindow(win);
  }
});
