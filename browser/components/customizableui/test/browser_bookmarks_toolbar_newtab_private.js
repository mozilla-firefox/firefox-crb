/* Any copyright is dedicated to the Public Domain.
 * http://creativecommons.org/publicdomain/zero/1.0/ */

describe("Bookmarks toolbar in a private window", () => {
  let win;

  beforeEach(async () => {
    win = await BrowserTestUtils.openNewBrowserWindow({ private: true });
  });

  afterEach(async () => {
    if (win) {
      await BrowserTestUtils.closeWindow(win);
    }
  });

  it("shows the toolbar on a new tab after hiding it on an ordinary page", async () => {
    const { document, gBrowser } = win;
    const toolbar = document.getElementById("PersonalToolbar");
    const collapsedChanges = {
      attributes: true,
      attributeFilter: ["collapsed"],
    };

    await BrowserTestUtils.openNewForegroundTab(
      gBrowser,
      "data:text/html,<title>Private browsing test</title>"
    );
    await BrowserTestUtils.waitForMutationCondition(
      toolbar,
      collapsedChanges,
      () => toolbar.collapsed
    );

    const tabOpened = BrowserTestUtils.waitForEvent(
      gBrowser.tabContainer,
      "TabOpen"
    );
    document.getElementById("tabs-newtab-button").click();
    const { target: tab } = await tabOpened;
    Assert.equal(gBrowser.selectedTab, tab, "The new private tab is selected");

    await BrowserTestUtils.waitForMutationCondition(
      toolbar,
      collapsedChanges,
      () => !toolbar.collapsed
    );
    Assert.ok(
      BrowserTestUtils.isVisible(toolbar),
      "The bookmarks toolbar is visible on the new private tab"
    );
  });
});
