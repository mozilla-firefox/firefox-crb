/* Any copyright is dedicated to the Public Domain.
 * http://creativecommons.org/publicdomain/zero/1.0/ */

"use strict";

describe("Smartbar tab state input tracking", () => {
  describe("when switching between two tabs with sidebars", () => {
    const sandbox = useSandbox();
    let win, tabA, tabB, browserA, conversationA, conversationB, sidebarBrowser;

    beforeEach(() => {
      conversationA = createTabStateConversation();
      conversationB = createTabStateConversation();

      const findStub = sandbox.stub(ChatStore, "findConversationById");
      findStub.withArgs(conversationA.id).resolves(conversationA);
      findStub.withArgs(conversationB.id).resolves(conversationB);
    });

    afterEach(() => {
      conversationA = null;
      conversationB = null;
    });

    const page = useAIWindowPerTest({ engine: true });

    beforeEach(async () => {
      ({ browser: browserA, win } = page);
      tabA = win.gBrowser.selectedTab;

      await navigateFromFullpage(win, browserA, conversationA);

      sidebarBrowser = await waitForSidebarReady(win);

      tabB = await page.openTab("https://example.org/");

      await AIWindowUI.openSidebar(win, conversationB);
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

      await switchSidebarTab(win, tabA);
      Assert.equal(
        getSidebarSmartbar(win).value,
        "",
        "Tab A should start with empty input"
      );
      await typeInSmartbar(sidebarBrowser, "hello");

      await switchSidebarTab(win, tabB);
      Assert.equal(
        getSidebarSmartbar(win).value,
        "world",
        "Tab B should restore its stored input"
      );

      await switchSidebarTab(win, tabA);
      Assert.equal(
        getSidebarSmartbar(win).value,
        "hello",
        "Tab A should restore its stored input"
      );
    });

    it("should default to chat on a tab with no input after leaving a typed URL", async () => {
      await typeInSmartbar(sidebarBrowser, "example.com");
      await waitForSmartbarAction(sidebarBrowser, "navigate");

      await switchSidebarTab(win, tabA);

      const smartbar = getSidebarSmartbar(win);
      Assert.equal(smartbar.value, "", "Tab A has no input");
      Assert.equal(smartbar.smartbarAction, "chat", "Tab A defaults to chat");
      Assert.ok(
        smartbar.querySelector("input-model-select").checkVisibility(),
        "Tab A shows the model switcher"
      );
    });

    it("should navigate again on return to a tab with a typed URL", async () => {
      await typeInSmartbar(sidebarBrowser, "example.com");
      await waitForSmartbarAction(sidebarBrowser, "navigate");
      await switchSidebarTab(win, tabA);
      await typeInSmartbar(sidebarBrowser, "hello");
      await waitForSmartbarAction(sidebarBrowser, "chat");

      await switchSidebarTab(win, tabB);

      const smartbar = getSidebarSmartbar(win);
      Assert.equal(smartbar.value, "example.com", "Tab B's URL is restored");
      Assert.equal(smartbar.smartbarAction, "navigate", "Tab B opens the URL");
      await stubLoadURL(sidebarBrowser, { captureURL: true });
      await submitSmartbar(sidebarBrowser, { action: null });
      const { called } = await getStubLoadURLResult(sidebarBrowser);
      Assert.ok(called, "Enter opens the restored URL");
    });

    it("should keep chat for a restored agent command", async () => {
      await typeInSmartbar(sidebarBrowser, "/watch this page");
      await waitForSmartbarAction(sidebarBrowser, "chat");

      await switchSidebarTab(win, tabA);
      await switchSidebarTab(win, tabB);

      const smartbar = getSidebarSmartbar(win);
      Assert.equal(
        smartbar.value,
        "/watch this page",
        "Tab B's command is restored"
      );
      Assert.equal(smartbar.smartbarAction, "chat", "Tab B sends the command");
    });

    it("should restore each tab's stored context chips on switch", async () => {
      const smartbar = getSidebarSmartbar(win);
      const tabBChip = {
        label: "Example label for Tab B",
        type: "tab",
        url: "https://example.com",
      };
      smartbar.addContextMention(tabBChip);

      await switchSidebarTab(win, tabA);
      Assert.deepEqual(
        getSidebarContextChips(win),
        [],
        "Tab A should start with no context chips"
      );

      await switchSidebarTab(win, tabB);
      Assert.deepEqual(
        getSidebarContextChips(win),
        [tabBChip.url],
        "Tab B should start with one context chip"
      );

      await switchSidebarTab(win, tabA);

      const tabAChip = {
        label: "Example label for Tab A",
        type: "tab",
        url: "https://example.net",
      };
      smartbar.addContextMention(tabAChip);
      Assert.deepEqual(
        getSidebarContextChips(win),
        [tabAChip.url],
        "Tab A should have one context chip"
      );

      await switchSidebarTab(win, tabB);
      await switchSidebarTab(win, tabA);
      Assert.deepEqual(
        getSidebarContextChips(win),
        [tabAChip.url],
        "Tab A should restore its context chip"
      );
    });

    it("should restore a tab's stored context chips when the sidebar reopens", async () => {
      const smartbar = getSidebarSmartbar(win);
      const tabBChip = {
        label: "Example label for Tab B",
        type: "tab",
        url: "https://example.com",
      };
      smartbar.addContextMention(tabBChip);
      Assert.deepEqual(
        getSidebarContextChips(win),
        [tabBChip.url],
        "Tab B should start with one context chip"
      );

      await switchSidebarTab(win, tabA);
      if (AIWindowUI.isSidebarOpen(win)) {
        AIWindowUI.closeSidebar(win);
      }

      const applied = promiseSidebarTabStateApplied(win, tabA);
      await AIWindowUI.openSidebar(win);
      await applied;
      Assert.deepEqual(
        getSidebarContextChips(win),
        [],
        "Reopening the sidebar on tab A should not show tab B's chips"
      );
    });

    it("should clear the context chips when smartbar is submitted, even after switching tabs", async () => {
      const smartbar = getSidebarSmartbar(win);
      const tabBChip = {
        label: "Example label for Tab B",
        type: "tab",
        url: "https://example.com",
      };
      smartbar.addContextMention(tabBChip);
      Assert.deepEqual(
        getSidebarContextChips(win),
        [tabBChip.url],
        "Tab B should start with one context chip"
      );

      await typeInSmartbar(sidebarBrowser, "hey");
      await submitAndWaitForDraftClear(sidebarBrowser);
      await page.engine.respondTo({ purpose: "chat", response: "Mock" });
      await waitForSmartbarIdle(sidebarBrowser);

      Assert.deepEqual(
        getSidebarContextChips(win),
        [],
        "Tab B should have no context chips after submit"
      );

      await switchSidebarTab(win, tabA);
      await switchSidebarTab(win, tabB);

      Assert.deepEqual(
        getSidebarContextChips(win),
        [],
        "Tab B should still have no context chips even after switching from another tab"
      );
    });
  });
});

/**
 * Gets the context chips in the smartbar input header.
 *
 * @param {Window} win
 */
function getSidebarContextChips(win) {
  return getSidebarSmartbar(win).contextChips.map(chip => chip.url);
}
