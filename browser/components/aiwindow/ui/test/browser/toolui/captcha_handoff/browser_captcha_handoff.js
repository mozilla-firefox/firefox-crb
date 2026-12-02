/* Any copyright is dedicated to the Public Domain.
   https://creativecommons.org/publicdomain/zero/1.0/ */

"use strict";

describe("Captcha hand-off", () => {
  let mockEngineManager;
  let win;
  let sidebarBrowser;

  beforeEach(async () => {
    await fetch(`${GATE_URL}?reset`);
    mockEngineManager = new MockEngineManager();
    ({ win, sidebarBrowser } = await openAIWindowWithSidebar());
  });

  afterEach(async () => {
    await closeHandoffPopups();
    await mockEngineManager.cleanupMocks();
    await BrowserTestUtils.closeWindow(win);
    await fetch(`${GATE_URL}?reset`);
  });

  it("offers a blocked page once and opens it in a popup only when asked", async () => {
    Services.fog.testResetFOG();
    const windowCount = BrowserWindowTracker.orderedWindows.length;
    await readCaptchaPage(mockEngineManager, sidebarBrowser, [
      CAPTCHA_URL,
      CAPTCHA_URL,
    ]);

    const pages = await waitForHandoffCard(sidebarBrowser);
    is(pages.length, 1, "A page blocked twice is offered once.");
    is(
      Glean.smartWindow.captchaHandoffShown.testGetValue().length,
      1,
      "A page blocked twice is recorded as shown once."
    );
    Assert.stringContains(
      pages[0],
      "example.com",
      "The card names the site behind the captcha."
    );
    is(
      BrowserWindowTracker.orderedWindows.length,
      windowCount,
      "Nothing opens until the user asks."
    );

    const popup = await openPopupFromCard(sidebarBrowser, CAPTCHA_URL);
    ok(!popup.toolbar.visible, "The page opens in a popup.");
    is(popup.gBrowser.tabs.length, 1, "The popup holds only the page.");
    ok(
      !win.gBrowser.tabs.some(
        tab => tab.linkedBrowser.currentURI.spec === CAPTCHA_URL
      ),
      "The chat's window gets no tab for the page."
    );
  });

  it("offers every page blocked while answering on one card", async () => {
    await readCaptchaPage(
      mockEngineManager,
      sidebarBrowser,
      [CAPTCHA_URL],
      [GATE_URL]
    );
    await TestUtils.waitForCondition(
      async () => (await getHandoffCardPages(sidebarBrowser)).length === 2,
      "The card offers both pages."
    );
    is(
      await getHandoffCardCount(sidebarBrowser),
      1,
      "Both pages are on one card."
    );
  });

  it("brings an open popup to the front rather than opening another", async () => {
    Services.fog.testResetFOG();
    const popup = await openGatePageFromCard(mockEngineManager, sidebarBrowser);
    const windowCount = BrowserWindowTracker.orderedWindows.length;
    await SimpleTest.promiseFocus(win);

    await clickInChat(sidebarBrowser, ".captcha-handoff-open");
    await TestUtils.waitForCondition(
      () => Services.focus.activeWindow === popup,
      "The popup is brought to the front."
    );
    is(
      BrowserWindowTracker.orderedWindows.length,
      windowCount,
      "No second popup opens for the page."
    );
    is(
      Glean.smartWindow.captchaHandoffOpen.testGetValue().length,
      1,
      "Bringing the popup back is not recorded as opening the page."
    );
  });

  it("opens only a page the card offered", async () => {
    await readCaptchaPage(mockEngineManager, sidebarBrowser, [GATE_URL]);
    await waitForHandoffCard(sidebarBrowser);
    const windowCount = BrowserWindowTracker.orderedWindows.length;

    await SpecialPowers.spawn(
      getChatBrowser(sidebarBrowser),
      ["https://example.org/"],
      async url => {
        const chatContent = content.document.querySelector("ai-chat-content");
        const msg = chatContent.wrappedJSObject.conversationState.findLast(
          m => m?.toolUIData?.uiType === "captcha-handoff"
        );
        chatContent.dispatchEvent(
          new content.CustomEvent("AIChatContent:ToolUIUpdate", {
            bubbles: true,
            composed: true,
            detail: Cu.cloneInto(
              {
                messageId: msg.messageId,
                toolCallId: msg.toolUIData.toolCallId,
                updateType: "open-captcha-page",
                updateData: { url },
              },
              content
            ),
          })
        );
      }
    );
    const popup = await openPopupFromCard(sidebarBrowser, GATE_URL);
    is(
      BrowserWindowTracker.orderedWindows.length,
      windowCount + 1,
      "Only the offered page opens."
    );
    is(
      popup.gBrowser.selectedBrowser.currentURI.spec,
      GATE_URL,
      "The popup holds the page the card offered."
    );
  });

  it("does not continue when the popup is closed before the captcha is passed", async () => {
    const popup = await openGatePageFromCard(mockEngineManager, sidebarBrowser);
    await BrowserTestUtils.closeWindow(popup);
    await fetch(`${GATE_URL}?solve`);

    const followUp = "Never mind, what else can you do?";
    await typeInSmartbar(sidebarBrowser, followUp);
    await submitSmartbar(sidebarBrowser);
    const { request, respond } = await mockEngineManager.captureRequest({
      purpose: "chat",
    });
    Assert.deepEqual(
      request.args.at(-1),
      { role: "user", content: followUp },
      "The model is next sent the user's message, not the page."
    );
    Assert.ok(
      !JSON.stringify(request.args).includes("The article behind the check."),
      "The page is never read once its popup is closed."
    );
    respond("I can read pages for you.");
  });

  it("offers to try again once the popup is closed before the captcha is passed", async () => {
    const popup = await openGatePageFromCard(mockEngineManager, sidebarBrowser);
    await waitForHandoffCardButtons(
      sidebarBrowser,
      [
        "smartwindow-captcha-handoff-show-button",
        "smartwindow-captcha-handoff-skip-button",
      ],
      "While the popup is open, the card offers to show it or skip the page."
    );

    await BrowserTestUtils.closeWindow(popup);
    await waitForHandoffCardButtons(
      sidebarBrowser,
      [
        "smartwindow-captcha-handoff-retry-button",
        "smartwindow-captcha-handoff-skip-button",
      ],
      "Once the popup is closed, the card offers to try again or skip."
    );

    const retried = await openPopupFromCard(sidebarBrowser, GATE_URL);
    ok(!retried.closed, "Trying again opens the page in a new popup.");
  });

  it("lets the user skip a page they can't get past", async () => {
    Services.fog.testResetFOG();
    const popup = await openGatePageFromCard(mockEngineManager, sidebarBrowser);
    await waitForHandoffCardButtons(
      sidebarBrowser,
      [
        "smartwindow-captcha-handoff-show-button",
        "smartwindow-captcha-handoff-skip-button",
      ],
      "The card offers to skip the page."
    );

    const closed = BrowserTestUtils.domWindowClosed(popup);
    await clickInChat(sidebarBrowser, ".captcha-handoff-skip");
    await closed;
    await waitForHandoffCardGone(sidebarBrowser);
    ok(popup.closed, "Skipping the page closes its popup.");
    const flowId = blockedReadFlowId();
    Assert.deepEqual(
      Glean.smartWindow.captchaHandoffSkip.testGetValue().map(e => e.extra),
      [{ flow_id: flowId }],
      "Skipping the page is recorded against the blocked read."
    );
    Assert.deepEqual(
      Glean.smartWindow.captchaHandoffAbandoned
        .testGetValue()
        .map(e => e.extra),
      [{ flow_id: flowId }],
      "Its popup closing unread is recorded as abandoned."
    );
    Assert.deepEqual(
      Glean.pageExtractor.phase
        .testGetValue("page-extractor")
        .filter(
          e => e.extra.phase === "captcha-handoff" && e.extra.flow_id === flowId
        )
        .map(e => e.extra.status),
      ["skipped"],
      "PageExtractor records the hand-off as skipped, not abandoned."
    );
  });

  it("opens the page in the container of the chat's tab", async () => {
    const tab = BrowserTestUtils.addTab(win.gBrowser, "about:blank", {
      userContextId: 2,
    });
    win.gBrowser.selectedTab = tab;
    const popup = await openGatePageFromCard(mockEngineManager, sidebarBrowser);
    is(
      popup.gBrowser.selectedBrowser.browsingContext.originAttributes
        .userContextId,
      2,
      "The popup uses the same container as the tab the chat is in."
    );
  });
});
