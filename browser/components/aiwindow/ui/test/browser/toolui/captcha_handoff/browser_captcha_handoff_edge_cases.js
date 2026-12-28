/* Any copyright is dedicated to the Public Domain.
   https://creativecommons.org/publicdomain/zero/1.0/ */

"use strict";

const { ChatConversation } = ChromeUtils.importESModule(
  "moz-src:///browser/components/aiwindow/ui/modules/ChatConversation.sys.mjs"
);
const { ChatMessage } = ChromeUtils.importESModule(
  "moz-src:///browser/components/aiwindow/ui/modules/ChatMessage.sys.mjs"
);
const { ChatStore, MESSAGE_ROLE } = ChromeUtils.importESModule(
  "moz-src:///browser/components/aiwindow/ui/modules/ChatStore.sys.mjs"
);
const { MLTestUtils } = ChromeUtils.importESModule(
  "resource://testing-common/MLTestUtils.sys.mjs"
);
const { setTestFrames, setTestScripts } = ChromeUtils.importESModule(
  "moz-src:///toolkit/components/pageextractor/PageExtractorCaptcha.sys.mjs"
);

const SHOWN_BUTTONS = [
  "smartwindow-captcha-handoff-show-button",
  "smartwindow-captcha-handoff-skip-button",
];

add_setup(async () => {
  // Hidden reads wait for the widget to report in, however slow the machine.
  await SpecialPowers.pushPrefEnv({
    set: [["browser.ml.pageExtractor.captchaWidgetWaitMs", 600000]],
  });
  setTestFrames([`${CAPTCHA_FRAME}*`]);
  setTestScripts([`${CAPTCHA_LOADER}*`]);
  registerCleanupFunction(() => {
    setTestFrames(null);
    setTestScripts(null);
  });
});

/**
 * Moves the chat on to a question that doesn't read anything.
 *
 * @param {MockEngineManager} mockEngineManager
 * @param {ChromeWindow} win
 * @param {MozBrowser} sidebarBrowser
 */
async function moveOn(mockEngineManager, win, sidebarBrowser) {
  await SimpleTest.promiseFocus(win);
  await typeInSmartbar(sidebarBrowser, "What else can you do?");
  await submitSmartbar(sidebarBrowser);
  await mockEngineManager.respondTo({
    purpose: "chat",
    response: "I can read pages for you.",
  });
}

const POPUP_ONLY_TEXT = "A draft typed in the popup.";

/**
 * Adds text that only the popup's page has, then has the model read the page.
 *
 * @param {MockEngineManager} mockEngineManager
 * @param {ChromeWindow} win
 * @param {MozBrowser} sidebarBrowser
 * @param {ChromeWindow} popup
 * @returns {Promise<string>} What the model is sent for the page.
 */
async function readGatePageWithPopupText(
  mockEngineManager,
  win,
  sidebarBrowser,
  popup
) {
  await SpecialPowers.spawn(
    popup.gBrowser.selectedBrowser,
    [POPUP_ONLY_TEXT],
    text => {
      const paragraph = content.document.createElement("p");
      paragraph.textContent = text;
      content.document.body.append(paragraph);
    }
  );
  await SimpleTest.promiseFocus(win);
  await typeInSmartbar(sidebarBrowser, "What does that page say now?");
  await submitSmartbar(sidebarBrowser);
  await mockEngineManager.respondToWithToolCall({
    toolName: GetPageContentTool.name,
    toolParams: { url_list: [GATE_URL] },
  });
  const { request, respond } = await mockEngineManager.captureRequest({
    purpose: "chat",
  });
  respond("The page is an article.");
  return JSON.stringify(request.args.at(-1));
}

describe("Captcha hand-off edge cases", () => {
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

  it("keeps waiting while a captcha widget still shows in the popup", async () => {
    await readCaptchaPage(mockEngineManager, sidebarBrowser, [FRAME_GATE_URL]);
    await waitForHandoffCard(sidebarBrowser);
    const blocked = popupChecked("blocked");
    const popup = await openPopupFromCard(sidebarBrowser, FRAME_GATE_URL);

    await blocked;
    ok(!popup.closed, "The popup stays open while the widget shows.");
    await waitForHandoffCardButtons(
      sidebarBrowser,
      SHOWN_BUTTONS,
      "The card still waits on the popup."
    );

    const closed = BrowserTestUtils.domWindowClosed(popup);
    await passGateCheck(popup);
    const { request, respond } = await mockEngineManager.captureRequest({
      purpose: "chat",
    });
    Assert.stringContains(
      JSON.stringify(request),
      "The article behind the check.",
      "Once the widget is gone, the chat continues from the page."
    );
    respond("The page is an article.");
    await closed;
  });

  it("offers a page the user has open in a tab when it shows only a captcha", async () => {
    const tab = BrowserTestUtils.addTab(win.gBrowser, FRAME_GATE_URL);
    await BrowserTestUtils.browserLoaded(tab.linkedBrowser);
    win.gBrowser.selectedTab = tab;

    await readCaptchaPage(mockEngineManager, sidebarBrowser, [FRAME_GATE_URL]);

    const pages = await waitForHandoffCard(sidebarBrowser);
    is(
      pages.length,
      1,
      "The open tab's captcha is not read as the page's content."
    );
  });

  it("does not read a page on another site the user moves to in the popup", async () => {
    const { url: otherSiteUrl, cleanup } = MLTestUtils.serveHTML()
      .html`<p>Your account settings and saved addresses.</p>`;
    try {
      const popup = await openGatePageFromCard(
        mockEngineManager,
        sidebarBrowser
      );
      const challenged = popupChecked("challenged", popup);
      await BrowserTestUtils.reloadTab(popup.gBrowser.selectedTab);
      await challenged;

      const checkedElsewhere = TestUtils.topicObserved(
        "smartwindow-captcha-handoff-checked",
        subject => subject === popup
      );
      const browser = popup.gBrowser.selectedBrowser;
      BrowserTestUtils.startLoadingURIString(browser, otherSiteUrl);
      await BrowserTestUtils.browserLoaded(browser, false, otherSiteUrl);
      await checkedElsewhere;

      const card = AIWindow.getActiveConversation(win).messages.find(
        message => message.toolUIData?.uiType === "captcha-handoff"
      );
      is(
        card?.toolUIData.properties.pages.length,
        1,
        "The card still waits on the page it offered."
      );
      const aiWindow =
        sidebarBrowser.contentDocument.querySelector("ai-window");
      await TestUtils.waitForCondition(
        () => !aiWindow.isGenerating,
        "The chat does not start a turn from the other site's page."
      );

      const followUp = "What else can you do?";
      await SimpleTest.promiseFocus(win);
      await typeInSmartbar(sidebarBrowser, followUp);
      await submitSmartbar(sidebarBrowser);
      const { request, respond } = await mockEngineManager.captureRequest({
        purpose: "chat",
      });
      Assert.deepEqual(
        request.args.at(-1),
        { role: "user", content: followUp },
        "The chat does not continue from a page on another site."
      );
      ok(
        !JSON.stringify(request.args).includes("Your account settings"),
        "The other site's page is never sent to the model."
      );
      respond("I can read pages for you.");
    } finally {
      await cleanup();
    }
  });

  it("opens a fresh popup when the page's old one already got past the captcha", async () => {
    await readCaptchaPage(mockEngineManager, sidebarBrowser, [FRAME_GATE_URL]);
    await waitForHandoffCard(sidebarBrowser);
    const popup = await openPopupFromCard(sidebarBrowser, FRAME_GATE_URL);
    await moveOn(mockEngineManager, win, sidebarBrowser);
    await passGateCheck(popup);
    await waitForHandoffCardGone(sidebarBrowser);

    await fetch(`${GATE_URL}?reset`);
    await BrowserTestUtils.reloadTab(popup.gBrowser.selectedTab);
    await SimpleTest.promiseFocus(win);
    await askAboutPages(
      mockEngineManager,
      sidebarBrowser,
      "What does that page say now?",
      [FRAME_GATE_URL]
    );
    await waitForHandoffCard(sidebarBrowser);

    const closed = BrowserTestUtils.domWindowClosed(popup);
    const fresh = await openPopupFromCard(sidebarBrowser, FRAME_GATE_URL);
    await closed;
    isnot(fresh, popup, "A new popup opens for the page.");
    ok(!fresh.closed, "The new popup waits on the captcha.");
  });

  it("reads the page the user got to as it stands in the popup", async () => {
    const popup = await openGatePageFromCard(mockEngineManager, sidebarBrowser);
    await moveOn(mockEngineManager, win, sidebarBrowser);
    const passed = popupChecked("passed", popup);
    await passGateCheck(popup);
    await passed;

    Assert.stringContains(
      await readGatePageWithPopupText(
        mockEngineManager,
        win,
        sidebarBrowser,
        popup
      ),
      POPUP_ONLY_TEXT,
      "The model is sent the popup's own page."
    );
  });

  it("does not read a page the popup loads after the one that passed", async () => {
    const popup = await openGatePageFromCard(mockEngineManager, sidebarBrowser);
    await moveOn(mockEngineManager, win, sidebarBrowser);
    const passed = popupChecked("passed", popup);
    await passGateCheck(popup);
    await passed;
    await BrowserTestUtils.reloadTab(popup.gBrowser.selectedTab);

    const read = await readGatePageWithPopupText(
      mockEngineManager,
      win,
      sidebarBrowser,
      popup
    );
    Assert.stringContains(
      read,
      "The article behind the check.",
      "The page is read on its own."
    );
    ok(
      !read.includes(POPUP_ONLY_TEXT),
      "What the later page in the popup shows is never sent to the model."
    );
  });

  it("continues each chat only from the popup it opened", async () => {
    const other = await openAIWindowWithSidebar();
    try {
      await SimpleTest.promiseFocus(win);
      const popup = await openGatePageFromCard(
        mockEngineManager,
        sidebarBrowser
      );
      await SimpleTest.promiseFocus(other.win);
      const otherPopup = await openGatePageFromCard(
        mockEngineManager,
        other.sidebarBrowser
      );
      isnot(otherPopup, popup, "Each chat opens a popup of its own.");

      const closed = BrowserTestUtils.domWindowClosed(popup);
      await passGateCheck(popup);
      const { request, respond } = await mockEngineManager.captureRequest({
        purpose: "chat",
      });
      Assert.stringContains(
        JSON.stringify(request),
        "The article behind the check.",
        "The chat is sent the page from its own popup."
      );
      respond("The page is an article.");
      await closed;

      ok(!otherPopup.closed, "The other chat's popup stays open.");
      await waitForHandoffCardButtons(
        other.sidebarBrowser,
        SHOWN_BUTTONS,
        "The other chat still waits on its own popup."
      );
    } finally {
      await BrowserTestUtils.closeWindow(other.win);
    }
  });

  it("does not count closing the popup during a check as a failed read", async () => {
    Services.fog.testResetFOG();
    await readCaptchaPage(mockEngineManager, sidebarBrowser, [BUSY_GATE_URL]);
    await waitForHandoffCard(sidebarBrowser);
    const popup = await openPopupFromCard(sidebarBrowser, BUSY_GATE_URL);
    const browser = popup.gBrowser.selectedBrowser;

    await fetch(`${GATE_URL}?solve`);
    await BrowserTestUtils.reloadTab(popup.gBrowser.selectedTab);
    await TestUtils.waitForCondition(
      () =>
        browser.browsingContext.currentWindowGlobal?.getExistingActor(
          "PageExtractor"
        ),
      "The popup starts reading its page."
    );
    ok(!popup.closed, "The read is still going when the user closes it.");
    await BrowserTestUtils.closeWindow(popup);

    const checks = await TestUtils.waitForCondition(() => {
      const found = Glean.pageExtractor.phase
        .testGetValue("page-extractor")
        ?.filter(
          e =>
            e.extra.phase === "captcha-handoff-check" &&
            e.extra.status !== "challenged"
        );
      return found?.length ? found : null;
    }, "The read cut short by closing the popup is recorded.");
    Assert.deepEqual(
      checks.map(e => e.extra.status),
      ["unavailable"],
      "A read cut short by the user closing the popup is not an error."
    );
    is(
      Glean.smartWindow.captchaHandoffAbandoned.testGetValue()?.length,
      1,
      "The hand-off is recorded as abandoned."
    );
  });

  it("opens a popup from a private chat in a private window", async () => {
    const privateWin = await BrowserTestUtils.openNewBrowserWindow({
      aiWindow: true,
      private: true,
    });
    try {
      ok(
        PrivateBrowsingUtils.isWindowPrivate(privateWin) &&
          privateWin.document.documentElement.hasAttribute("ai-window"),
        "The chat is in a private Smart Window."
      );
      const { sidebarBrowser: privateSidebar } =
        await openAIWindowSidebar(privateWin);
      const popup = await openGatePageFromCard(
        mockEngineManager,
        privateSidebar
      );
      ok(
        PrivateBrowsingUtils.isWindowPrivate(popup),
        "The popup is private like the chat."
      );
    } finally {
      await BrowserTestUtils.closeWindow(privateWin);
    }
  });

  it("offers a restored card's pages afresh, and opens only web pages", async () => {
    const conversation = new ChatConversation({
      title: "Restored hand-off",
      pageUrl: new URL("https://example.com/"),
    });
    conversation.messages = [
      new ChatMessage({
        ordinal: 0,
        role: MESSAGE_ROLE.USER,
        content: { type: "text", body: "What does that page say?" },
      }),
      new ChatMessage({
        ordinal: 1,
        role: MESSAGE_ROLE.ASSISTANT,
        content: { type: "text", body: CAPTCHA_REPLY },
        toolUIData: {
          uiType: "captcha-handoff",
          toolCallId: "call_restored",
          properties: {
            pages: [
              { url: "file:///etc/hosts", popup: "closed" },
              { url: GATE_URL, popup: "open" },
            ],
          },
        },
      }),
    ];
    await ChatStore.updateConversation(conversation);
    registerCleanupFunction(() =>
      ChatStore.deleteConversationById(conversation.id)
    );

    const restored = await ChatStore.findConversationById(conversation.id);
    sidebarBrowser.contentDocument.dispatchEvent(
      new sidebarBrowser.contentWindow.CustomEvent("OpenConversation", {
        detail: restored,
      })
    );
    await waitForHandoffCardButtons(
      sidebarBrowser,
      [
        "smartwindow-captcha-handoff-open-button",
        "smartwindow-captcha-handoff-open-button",
      ],
      "A restored card offers each page as if no popup had been opened."
    );

    const windowCount = BrowserWindowTracker.orderedWindows.length;
    await clickInChat(sidebarBrowser, ".captcha-handoff-open", 0);
    const popup = await openPopupFromCard(sidebarBrowser, GATE_URL);
    is(
      BrowserWindowTracker.orderedWindows.length,
      windowCount + 1,
      "Only the web page opens, not the file."
    );
    is(
      popup.gBrowser.selectedBrowser.currentURI.spec,
      GATE_URL,
      "The popup holds the web page."
    );
  });
});
