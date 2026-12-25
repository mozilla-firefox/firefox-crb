/* Any copyright is dedicated to the Public Domain.
 * http://creativecommons.org/publicdomain/zero/1.0/ */

"use strict";

describe("Smartbar tab state input tracking", () => {
  describe("when switching between two tabs with sidebars", () => {
    const sandbox = useSandbox();
    let win, tabA, tabB, browserA, conversationA, conversationB, sidebarBrowser;

    beforeEach(() => {
      conversationA = createMockConversation("conv-a");
      conversationB = createMockConversation("conv-b");

      const findStub = sandbox.stub(ChatStore, "findConversationById");
      findStub.withArgs("conv-a").resolves(conversationA);
      findStub.withArgs("conv-b").resolves(conversationB);

      sandbox.stub(Chat, "fetchWithHistory");
      sandbox.stub(openAIEngine, "build").resolves({});
    });

    afterEach(() => {
      conversationA = null;
      conversationB = null;
    });

    const page = useAIWindowPerTest();

    beforeEach(async () => {
      ({ win, browser: browserA } = page);
      tabA = win.gBrowser.selectedTab;

      await navigateFromFullpage(win, browserA, conversationA);

      sidebarBrowser = await waitForSidebarReady(win);

      tabB = await page.openTab("https://example.org/");

      AIWindowUI.openSidebar(win, conversationB);
    });

    afterEach(async () => {
      await BrowserTestUtils.removeTab(tabA, { skipSessionStore: true });
      win = null;
      tabA = null;
      tabB = null;
      browserA = null;
      sidebarBrowser = null;
    });

    it("should restore each tab's stored input on switch", async () => {
      await typeInSmartbar(sidebarBrowser, "world");

      await BrowserTestUtils.switchTab(win.gBrowser, tabA);
      await TestUtils.waitForCondition(
        async () => (await getSidebarInputValue(win)) === "",
        "Tab A should start with empty input"
      );
      await typeInSmartbar(sidebarBrowser, "hello");

      await BrowserTestUtils.switchTab(win.gBrowser, tabB);
      await TestUtils.waitForCondition(
        async () => (await getSidebarInputValue(win)) === "world",
        "Tab B should restore its stored input"
      );

      await BrowserTestUtils.switchTab(win.gBrowser, tabA);
      await TestUtils.waitForCondition(
        async () => (await getSidebarInputValue(win)) === "hello",
        "Tab A should restore its stored input"
      );
    });

    it("should restore each tab's stored context chips on switch", async () => {
      const smartbar =
        sidebarBrowser.contentDocument.querySelector("ai-window").smartbar;
      const tabBChip = {
        type: "tab",
        url: "https://example.com",
        label: "Example label for Tab B",
      };
      smartbar.addContextMention(tabBChip);

      await BrowserTestUtils.switchTab(win.gBrowser, tabA);
      await TestUtils.waitForCondition(async () => {
        const chips = await getSidebarContextChips(win);
        return chips?.length === 0;
      }, "Tab A should start with no context chips");

      await BrowserTestUtils.switchTab(win.gBrowser, tabB);
      await TestUtils.waitForCondition(async () => {
        const chips = await getSidebarContextChips(win);
        return chips?.length === 1 && chips[0] === tabBChip.url;
      }, "Tab B should start with one context chip");

      await BrowserTestUtils.switchTab(win.gBrowser, tabA);

      const tabAChip = {
        type: "tab",
        url: "https://example.net",
        label: "Example label for Tab A",
      };
      smartbar.addContextMention(tabAChip);
      await TestUtils.waitForCondition(async () => {
        const chips = await getSidebarContextChips(win);
        return chips?.length === 1 && chips[0] === tabAChip.url;
      }, "Tab A should have one context chip");

      await BrowserTestUtils.switchTab(win.gBrowser, tabB);
      await BrowserTestUtils.switchTab(win.gBrowser, tabA);
      await TestUtils.waitForCondition(async () => {
        const chips = await getSidebarContextChips(win);
        return chips?.length === 1 && chips[0] === tabAChip.url;
      }, "Tab A should restore its context chip");
    });

    it("should restore a tab's stored context chips when the sidebar reopens", async () => {
      const smartbar =
        sidebarBrowser.contentDocument.querySelector("ai-window").smartbar;
      const tabBChip = {
        type: "tab",
        url: "https://example.com",
        label: "Example label for Tab B",
      };
      smartbar.addContextMention(tabBChip);
      await TestUtils.waitForCondition(async () => {
        const chips = await getSidebarContextChips(win);
        return chips?.length === 1 && chips[0] === tabBChip.url;
      }, "Tab B should start with one context chip");

      await BrowserTestUtils.switchTab(win.gBrowser, tabA);
      if (AIWindowUI.isSidebarOpen(win)) {
        AIWindowUI.closeSidebar(win);
      }

      await AIWindowUI.openSidebar(win);
      await TestUtils.waitForCondition(
        async () => !(await getSidebarContextChips(win))?.length,
        "Reopening the sidebar on tab A should not show tab B's chips"
      );
    });

    it("should clear the context chips when smartbar is submitted, even after switching tabs", async () => {
      const smartbar =
        sidebarBrowser.contentDocument.querySelector("ai-window").smartbar;
      const tabBChip = {
        type: "tab",
        url: "https://example.com",
        label: "Example label for Tab B",
      };
      smartbar.addContextMention(tabBChip);
      await TestUtils.waitForCondition(async () => {
        const chips = await getSidebarContextChips(win);
        return chips?.length === 1 && chips[0] === tabBChip.url;
      }, "Tab B should start with one context chip");

      await typeInSmartbar(sidebarBrowser, "hey");
      await submitSmartbar(sidebarBrowser);
      await waitForSmartbarCleared(sidebarBrowser);

      await TestUtils.waitForCondition(async () => {
        const chips = await getSidebarContextChips(win);
        return chips?.length === 0;
      }, "Tab B should have no context chips after submit");

      await BrowserTestUtils.switchTab(win.gBrowser, tabA);
      await BrowserTestUtils.switchTab(win.gBrowser, tabB);

      await TestUtils.waitForCondition(async () => {
        const chips = await getSidebarContextChips(win);
        return chips?.length === 0;
      }, "Tab B should still have no context chips even after switching from another tab");
    });
  });
});

/**
 * Gets the context chips in the smartbar input header.
 *
 * @param {Window} win
 */
async function getSidebarContextChips(win) {
  if (!AIWindowUI.isSidebarOpen(win)) {
    return null;
  }
  const sidebarBrowser = win.document.getElementById(AIWindowUI.BROWSER_ID);
  const smartbar =
    sidebarBrowser.contentDocument.querySelector("ai-window").smartbar;
  return smartbar.contextChips.map(c => c.url);
}
