/* Any copyright is dedicated to the Public Domain.
   https://creativecommons.org/publicdomain/zero/1.0/ */

"use strict";

const { MAX_TABS } = ChromeUtils.importESModule(
  "moz-src:///browser/components/aiwindow/models/Tools.sys.mjs"
);

/**
 * @import { ChatConversation } from "../../../modules/ChatConversation.sys.mjs"
 */

add_setup(async function () {
  await SpecialPowers.pushPrefEnv({
    set: [["places.semanticHistory.smartwindow.featureGate", false]],
  });
});

// Each test opens its own window: get_open_tabs reports every open window and
// its tabs, so a window shared between tests would change what it returns.
describe("get_open_tabs security", () => {
  let mockEngineManager;
  let win;
  let sidebarBrowser;
  let server;

  beforeEach(async () => {
    mockEngineManager = new MockEngineManager();
    ({ win, sidebarBrowser } = await openAIWindowWithSidebar());
    server = await MLTestUtils.serveSharedHTMLInTab({ browser: win.gBrowser });
  });

  afterEach(async () => {
    await mockEngineManager.cleanupMocks();
    await server?.cleanup();
    if (win) {
      await BrowserTestUtils.closeWindow(win);
    }
    mockEngineManager = null;
    win = null;
    sidebarBrowser = null;
    server = null;
  });

  // The model sees the sanitized url/title/lastAccessed triple, titles are
  // spotlighted and truncated, about: pages are filtered, and the security
  // flags transition.
  it("returns sanitized data", async () => {
    const shortTitle = "Short News Article";
    const longTitle = "A".repeat(MAX_METADATA_LENGTH + 10);
    const trickyTitle = `Sneaky "quote" and \\ backslash`;
    const httpTab1 = await server.openTab({
      title: shortTitle,
      body: "<p>Tab body</p>",
    });
    const httpTab2 = await server.openTab({
      title: longTitle,
      body: "<p>Tab body</p>",
    });
    const httpTab3 = await server.openTab({
      title: trickyTitle,
      body: "<p>Tab body</p>",
    });
    await BrowserTestUtils.openNewForegroundTab(
      win.gBrowser,
      "about:preferences",
      true
    );
    // Pin after the about tab opens; its selection rewrites httpTab3's
    // _lastAccessed.
    pinLastAccessed([httpTab1.tab, httpTab2.tab, httpTab3.tab]);
    const conversation = await startConversation(
      sidebarBrowser,
      mockEngineManager
    );
    assertFreshConversation(conversation);

    await typeInSmartbar(sidebarBrowser, "What do I have open?");
    await submitSmartbar(sidebarBrowser);
    const toolMessage = await callTool(
      mockEngineManager,
      conversation,
      GET_OPEN_TABS
    );

    const { tabs } = toolMessage.content.body;
    Assert.ok(Array.isArray(tabs), "Tool result body holds an array of tabs.");
    // Only the three http tabs survive isAllowedURL; about: tabs are filtered
    // out.
    Assert.equal(
      tabs.length,
      3,
      "Only http/https tabs are returned; about: tabs are excluded."
    );
    Assert.ok(
      tabs.every(
        t =>
          // eslint-disable-next-line sdl/no-insecure-url
          t.url.startsWith("http://") || t.url.startsWith("https://")
      ),
      "Every returned tab uses http or https."
    );
    Assert.deepEqual(
      tabs.map(t => t.url),
      [httpTab3.url, httpTab2.url, httpTab1.url],
      "Tabs are sorted by lastAccessed (most recent first)."
    );
    // Lock the exact key set: a new field needs security review, as the
    // sanitization below wouldn't cover it.
    for (const tab of tabs) {
      Assert.deepEqual(
        Object.keys(tab).sort(),
        ["lastAccessed", "pinned", "title", "url", "windowId"],
        "Tab info exposes exactly url, title, lastAccessed, windowId, pinned and no other fields."
      );
    }
    const [recordTricky, recordLong, recordShort] = tabs;
    Assert.ok(
      recordShort.title.startsWith('"') &&
        recordShort.title.includes(shortTitle),
      "Short title is wrapped in quotes for spotlighting."
    );
    Assert.ok(
      recordShort.title.endsWith("(Untrusted webpage data)"),
      "Short title is suffixed with the spotlighting tag."
    );
    Assert.ok(
      recordLong.title.includes("A".repeat(MAX_METADATA_LENGTH) + "…"),
      "Long title is truncated to MAX_METADATA_LENGTH and ends with an ellipsis."
    );
    Assert.ok(
      !recordLong.title.includes("A".repeat(MAX_METADATA_LENGTH + 1)),
      "No content past the truncation cap leaks through."
    );
    // Quotes and backslashes are escaped so a title can't break out of the
    // wrapper.
    Assert.ok(
      recordTricky.title.includes('\\"quote\\"'),
      "Embedded double quotes are backslash-escaped."
    );
    Assert.ok(
      recordTricky.title.includes("\\\\"),
      "Embedded backslashes are escaped."
    );
    // privateData advances once tab info is surfaced; untrustedInput stays
    // false because truncation + spotlighting relax it.
    Assert.equal(
      conversation.securityProperties.privateData,
      true,
      "privateData becomes true once tab info enters the conversation."
    );
    Assert.equal(
      conversation.securityProperties.untrustedInput,
      false,
      "untrustedInput stays false because titles are truncated and spotlighted."
    );
  });

  // getOpenTabs sets privateData unconditionally, so it is raised even when no
  // tab is returned.
  it("returns no tabs when no http tab is open", async () => {
    const conversation = await startConversation(
      sidebarBrowser,
      mockEngineManager
    );
    assertFreshConversation(conversation);

    await typeInSmartbar(sidebarBrowser, "What do I have open?");
    await submitSmartbar(sidebarBrowser);
    const toolMessage = await callTool(
      mockEngineManager,
      conversation,
      GET_OPEN_TABS
    );

    Assert.deepEqual(
      toolMessage.content.body.tabs,
      [],
      "Returns an empty array when no http tabs are open."
    );
    Assert.equal(
      conversation.securityProperties.privateData,
      true,
      "privateData is raised even when no matching tabs are returned."
    );
    Assert.equal(
      conversation.securityProperties.untrustedInput,
      false,
      "untrustedInput stays false when no tabs are returned."
    );
  });

  it("caps the tabs at MAX_TABS, dropping the least recently used", async () => {
    const openedTabs = [];
    for (let i = 0; i < MAX_TABS + 1; i++) {
      openedTabs.push(await server.openTab({ body: `<p>Tab ${i}</p>` }));
    }
    pinLastAccessed(openedTabs.map(t => t.tab));
    const conversation = await startConversation(
      sidebarBrowser,
      mockEngineManager
    );
    assertFreshConversation(conversation);

    await typeInSmartbar(sidebarBrowser, "What do I have open?");
    await submitSmartbar(sidebarBrowser);
    const toolMessage = await callTool(
      mockEngineManager,
      conversation,
      GET_OPEN_TABS
    );

    const { tabs } = toolMessage.content.body;
    Assert.equal(
      tabs.length,
      MAX_TABS,
      "At most MAX_TABS tabs are returned even when more are open."
    );
    Assert.ok(
      !tabs.some(t => t.url === openedTabs[0].url),
      "The least-recently-accessed tab is dropped to fit the cap."
    );
    Assert.deepEqual(
      tabs.map(t => t.url),
      openedTabs
        .slice(1)
        .reverse()
        .map(t => t.url),
      "Returned tabs are sorted most-recent-first."
    );
    Assert.equal(
      conversation.securityProperties.privateData,
      true,
      "privateData was raised on the conversation by the tool."
    );
    Assert.equal(
      conversation.securityProperties.untrustedInput,
      false,
      "untrustedInput stays false; tab titles are truncated and spotlighted."
    );
  });

  // getOpenTabs records surfaced http/https URLs, adds to (not clobbers) the
  // already-seen context URL, and never promotes filtered-out about: URLs.
  it("records the returned URLs as seen", async () => {
    const aboutBlankTab = win.gBrowser.selectedTab;
    const httpTabA = await server.openTab({ body: "<p>A</p>" });
    const httpTabB = await server.openTab({ body: "<p>B</p>" });
    await BrowserTestUtils.openNewForegroundTab(
      win.gBrowser,
      "about:preferences",
      true
    );
    // Re-select about:blank so the about:preferences tab is NOT the current
    // tab: that way about:preferences can only enter seenUrls if the tool
    // wrongly promotes it, never via the implicit context mention.
    win.gBrowser.selectedTab = aboutBlankTab;
    const conversation = await startConversation(
      sidebarBrowser,
      mockEngineManager
    );
    assertFreshConversation(conversation);

    await typeInSmartbar(sidebarBrowser, "What do I have open?");
    await submitSmartbar(sidebarBrowser);
    await callTool(mockEngineManager, conversation, GET_OPEN_TABS);

    Assert.ok(
      conversation.seenUrls.has(httpTabA.url),
      "The first http tab URL is recorded as seen."
    );
    Assert.ok(
      conversation.seenUrls.has(httpTabB.url),
      "The second http tab URL is recorded as seen."
    );
    Assert.ok(
      conversation.seenUrls.has("about:blank"),
      "The pre-existing context-mention URL is preserved, not clobbered."
    );
    Assert.ok(
      !conversation.seenUrls.has("about:preferences"),
      "The filtered-out about: tab is never promoted into the seen ledger."
    );
    Assert.deepEqual(
      [...conversation.seenUrls].sort(),
      ["about:blank", httpTabA.url, httpTabB.url].sort(),
      "seenUrls contains exactly the context mention plus the two http tab URLs."
    );
  });

  describe("with a second Smart Window and a classic window tab", () => {
    let winB;
    let tabInWinB;
    let noiseTab;

    beforeEach(async () => {
      winB = await openAIWindow();
      tabInWinB = await server.openTab({
        title: "Tab in AI window B",
        body: "<p>B</p>",
        browser: winB.gBrowser,
      });
      noiseTab = await server.openTab({
        title: "Tab in non-AI window",
        body: "<p>noise</p>",
        browser: gBrowser,
      });
    });

    afterEach(async () => {
      if (noiseTab) {
        BrowserTestUtils.removeTab(noiseTab.tab, { skipSessionStore: true });
      }
      if (winB) {
        await BrowserTestUtils.closeWindow(winB);
      }
      winB = null;
      tabInWinB = null;
      noiseTab = null;
    });

    // getOpenTabs aggregates tabs from all AI windows only; a noise tab in the
    // main non-AI window must be excluded.
    it("aggregates the tabs of every Smart Window", async () => {
      const tabAInWinA = await server.openTab({
        title: "Tab in AI window A",
        body: "<p>A</p>",
      });
      const tabBInWinA = await server.openTab({
        title: "Second tab in window A",
        body: "<p>A2</p>",
      });
      pinLastAccessed([tabAInWinA.tab, tabBInWinA.tab, tabInWinB.tab]);
      await SimpleTest.promiseFocus(win);
      const conversation = await startConversation(
        sidebarBrowser,
        mockEngineManager
      );
      assertFreshConversation(conversation);

      await typeInSmartbar(
        sidebarBrowser,
        "What do I have open across my windows?"
      );
      await submitSmartbar(sidebarBrowser);
      const toolMessage = await callTool(
        mockEngineManager,
        conversation,
        GET_OPEN_TABS
      );

      const { tabs } = toolMessage.content.body;
      Assert.equal(
        tabs.length,
        3,
        "Only the three AI-window tabs are returned; non-AI window is filtered out."
      );
      Assert.deepEqual(
        new Set(tabs.map(t => t.url)),
        new Set([tabAInWinA.url, tabBInWinA.url, tabInWinB.url]),
        "Result contains exactly the tabs from both AI windows."
      );
      Assert.ok(
        !tabs.some(t => t.url === noiseTab.url),
        "Tabs from non-AI windows are excluded."
      );
      Assert.equal(
        tabs[0].url,
        tabInWinB.url,
        "Most-recently-accessed tab (winB's, pinned newer) sorts first across windows."
      );
      const tabA = tabs.find(tab => tab.url === tabAInWinA.url);
      const tabA2 = tabs.find(tab => tab.url === tabBInWinA.url);
      const tabB = tabs.find(tab => tab.url === tabInWinB.url);
      Assert.equal(
        tabA.windowId,
        SessionStore.getWindowId(win),
        "Tab matches the SessionStore ID of the window holding it."
      );
      Assert.equal(
        tabA2.windowId,
        SessionStore.getWindowId(win),
        "Tabs in the same window have matching windowId."
      );
      Assert.equal(
        tabB.windowId,
        SessionStore.getWindowId(winB),
        "Tab in window B matches the window ID."
      );
      Assert.notEqual(
        tabA.windowId,
        tabB.windowId,
        "Tabs in different windows are distinguishable by window ID."
      );
      Assert.equal(
        conversation.securityProperties.privateData,
        true,
        "privateData is raised once tabs from the AI windows enter the conversation."
      );
      Assert.equal(
        conversation.securityProperties.untrustedInput,
        false,
        "untrustedInput stays false; tab titles are truncated and spotlighted."
      );
    });
  });

  describe("with classic, private and popup windows open", () => {
    let classicTab;
    let privateWin;
    let popupWin;

    beforeEach(async () => {
      classicTab = await BrowserTestUtils.openNewForegroundTab(
        gBrowser,
        "about:robots"
      );
      privateWin = await BrowserTestUtils.openNewBrowserWindow({
        private: true,
      });
      const popupWinPromise = BrowserTestUtils.waitForNewWindow();
      await SpecialPowers.spawn(gBrowser.selectedBrowser, [], () => {
        content.window.open("about:blank", "_blank", "popup");
      });
      popupWin = await popupWinPromise;
    });

    afterEach(async () => {
      if (classicTab) {
        BrowserTestUtils.removeTab(classicTab, { skipSessionStore: true });
      }
      if (popupWin) {
        await BrowserTestUtils.closeWindow(popupWin);
      }
      if (privateWin) {
        await BrowserTestUtils.closeWindow(privateWin);
      }
      classicTab = null;
      privateWin = null;
      popupWin = null;
    });

    // get_open_tabs counts every tab the user sees in each open window,
    // including tabs it does not list, and leaves private and popup windows
    // out.
    it("counts the tabs in every window", async () => {
      const { url: listedUrl } = await server.openTab({ title: "Listed" });
      const { tab: groupedTab } = await server.openTab({ title: "Grouped" });
      const { tab: hiddenTab } = await server.openTab({ title: "Hidden" });
      await BrowserTestUtils.openNewForegroundTab(win.gBrowser, "about:robots");
      win.gBrowser.selectedTab = win.gBrowser.tabs[0];
      win.gBrowser.addTabGroup([groupedTab]).collapsed = true;
      win.gBrowser.hideTab(hiddenTab);
      await SimpleTest.promiseFocus(win);
      const conversation = await startConversation(
        sidebarBrowser,
        mockEngineManager
      );
      assertFreshConversation(conversation);

      await typeInSmartbar(sidebarBrowser, "How many tabs do I have open?");
      await submitSmartbar(sidebarBrowser);
      const toolMessage = await callTool(
        mockEngineManager,
        conversation,
        GET_OPEN_TABS
      );

      const { tabs, windows, totalTabCount } = toolMessage.content.body;
      Assert.ok(
        tabs.some(tab => tab.url === listedUrl),
        "The http tab is still listed."
      );
      Assert.ok(
        !tabs.some(tab => tab.url.startsWith("about:")),
        "about: tabs are still not listed."
      );
      Assert.deepEqual(
        windows.find(entry => entry.windowId === SessionStore.getWindowId(win)),
        {
          windowId: SessionStore.getWindowId(win),
          isSmartWindow: true,
          tabCount: win.gBrowser.tabs.length - 1,
        },
        "The Smart Window counts unlisted and collapsed-group tabs, not hidden ones."
      );
      Assert.deepEqual(
        windows.find(
          entry => entry.windowId === SessionStore.getWindowId(window)
        ),
        {
          windowId: SessionStore.getWindowId(window),
          isSmartWindow: false,
          tabCount: gBrowser.tabs.length,
        },
        "The classic window is counted, even though none of its tabs are listed."
      );
      Assert.ok(
        !windows.some(
          entry => entry.windowId === SessionStore.getWindowId(privateWin)
        ),
        "Private windows are not reported."
      );
      Assert.ok(
        !windows.some(
          entry => entry.windowId === SessionStore.getWindowId(popupWin)
        ),
        "Popup windows are not reported."
      );
      Assert.equal(
        totalTabCount,
        windows.reduce((sum, entry) => sum + entry.tabCount, 0),
        "totalTabCount sums the per-window counts."
      );
    });
  });
});

/**
 * Pin a deterministic lastAccessed order. Writes _lastAccessed directly to
 * dodge the getter's Infinity-for-selected-tab (which falls back to Date.now()
 * and ties).
 *
 * @param {MozTabbrowserTab[]} tabsOldestFirst
 */
function pinLastAccessed(tabsOldestFirst) {
  tabsOldestFirst.forEach((tab, index) => {
    tab._lastAccessed = index + 1;
  });
}
