/* Any copyright is dedicated to the Public Domain.
 * http://creativecommons.org/publicdomain/zero/1.0/ */

/**
 * The "Create AI Tab" entries in tab context menus:
 * when they show, and the background tab activating one opens.
 */

"use strict";

ChromeUtils.defineESModuleGetters(this, {
  NewTabPagePreloading:
    "moz-src:///browser/components/tabbrowser/NewTabPagePreloading.sys.mjs",
});

const TEST_URL = "https://example.com/";

describe("Create AI Tab menu triggers in a Smart Window", () => {
  const page = useSharedAITabWindow({ engine: true });

  describe("tab context menu", () => {
    describe("on an http tab", () => {
      let gTab;
      let gMenu;

      beforeEach(async () => {
        gTab = await BrowserTestUtils.openNewForegroundTab(
          page.win.gBrowser,
          TEST_URL
        );
        gMenu = await openTabContextMenu(page.win, gTab);
      });

      it("shows the entry", async () => {
        Assert.ok(
          !page.win.document.getElementById("context_createAITab").hidden,
          "Create AI Tab is shown for an http tab"
        );
        await hidePopupAndWait(gMenu);
      });

      it("opens a background tab whose chat asks for the tab URL", async () => {
        const aiTab = await activateAndWaitForAITab(page.win, () =>
          activateItemAndWait(
            gMenu,
            page.win.document.getElementById("context_createAITab")
          )
        );
        await assertAITabCreationPrompt(aiTab, [TEST_URL], page.engine);
      });

      it("opens another tab and conversation on a second activation", async () => {
        const aiTab = await activateAndWaitForAITab(page.win, () =>
          activateItemAndWait(
            gMenu,
            page.win.document.getElementById("context_createAITab")
          )
        );
        await assertAITabCreationPrompt(aiTab, [TEST_URL], page.engine);

        const secondAITab = await activateAndWaitForAITab(
          page.win,
          async () => {
            const menu = await openTabContextMenu(page.win, gTab);
            await activateItemAndWait(
              menu,
              page.win.document.getElementById("context_createAITab")
            );
          }
        );
        Assert.notEqual(secondAITab, aiTab, "Each activation opens a new tab");
        Assert.notEqual(
          getTabConversation(secondAITab).id,
          getTabConversation(aiTab).id,
          "Each activation starts a new conversation"
        );
        await assertAITabCreationPrompt(secondAITab, [TEST_URL], page.engine);
      });
    });

    describe("with a preloaded new tab page", () => {
      let gTab;
      let gPreloadedBrowser;
      usePrefs([["browser.newtab.preload", true]]);

      beforeEach(async () => {
        gTab = await BrowserTestUtils.openNewForegroundTab(
          page.win.gBrowser,
          TEST_URL
        );
        NewTabPagePreloading.maybeCreatePreloadedBrowser(page.win);
        await TestUtils.waitForCondition(
          () =>
            page.win.gBrowser.preloadedBrowser?.contentDocument?.querySelector(
              "ai-window"
            )?.conversation,
          "Wait for the preloaded new tab page's chat to connect"
        );
        gPreloadedBrowser = page.win.gBrowser.preloadedBrowser;
      });

      afterEach(() => {
        NewTabPagePreloading.removePreloadedBrowser(page.win);
      });

      it("submits into the preloaded page", async () => {
        const aiTab = await activateAndWaitForAITab(
          page.win,
          async () => {
            const menu = await openTabContextMenu(page.win, gTab);
            await activateItemAndWait(
              menu,
              page.win.document.getElementById("context_createAITab")
            );
          },
          { expectCurrentChatUntouched: false }
        );
        Assert.equal(
          aiTab.linkedBrowser,
          gPreloadedBrowser,
          "The new tab took the preloaded new tab page"
        );
        await assertAITabCreationPrompt(aiTab, [TEST_URL], page.engine);
      });
    });

    describe("on a non-http tab", () => {
      it("hides the entry", async () => {
        // The Smart Window's own tab is a chrome page.
        const menu = await openTabContextMenu(
          page.win,
          page.win.gBrowser.selectedTab
        );
        Assert.ok(
          page.win.document.getElementById("context_createAITab").hidden,
          "Create AI Tab is hidden for a non-http tab"
        );
        await hidePopupAndWait(menu);
      });
    });

    describe("with the AI Tab pref off", () => {
      usePrefs([["browser.smartwindow.aitab.enabled", false]]);

      it("hides the entry", async () => {
        const tab = await BrowserTestUtils.openNewForegroundTab(
          page.win.gBrowser,
          TEST_URL
        );
        const menu = await openTabContextMenu(page.win, tab);
        Assert.ok(
          page.win.document.getElementById("context_createAITab").hidden,
          "Create AI Tab is hidden when the AI Tab pref is off"
        );
        await hidePopupAndWait(menu);
      });
    });
  });
});

describe("Create AI Tab menu triggers in a classic window", () => {
  const tabs = useTabs();
  let gTab;
  usePrefs([
    ["browser.smartwindow.aitab.enabled", true],
    ["browser.smartwindow.aitab.menus", true],
  ]);

  beforeEach(async () => {
    gTab = await tabs.open(TEST_URL);
  });

  it("hides the entry in the tab context menu", async () => {
    const menu = await openTabContextMenu(window, gTab);
    Assert.ok(
      window.document.getElementById("context_createAITab").hidden,
      "Create AI Tab is hidden in a classic window"
    );
    await hidePopupAndWait(menu);
  });
});
