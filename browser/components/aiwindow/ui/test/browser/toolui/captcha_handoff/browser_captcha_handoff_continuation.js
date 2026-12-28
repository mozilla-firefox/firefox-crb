/* Any copyright is dedicated to the Public Domain.
   https://creativecommons.org/publicdomain/zero/1.0/ */

"use strict";

const { ProfilerTestUtils } = ChromeUtils.importESModule(
  "resource://testing-common/ProfilerTestUtils.sys.mjs"
);

describe("Captcha hand-off continuation", () => {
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

  it("continues from the page the user got past, not the one they skipped", async () => {
    Services.fog.testResetFOG();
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

    const skippedOpened = BrowserTestUtils.waitForNewWindow({
      url: CAPTCHA_URL,
    });
    await clickInChat(sidebarBrowser, ".captcha-handoff-open", 0);
    const skipped = await skippedOpened;
    popups.add(skipped);
    const skippedClosed = BrowserTestUtils.domWindowClosed(skipped);
    await SimpleTest.promiseFocus(win);
    await clickInChat(sidebarBrowser, ".captcha-handoff-skip");
    await skippedClosed;
    await TestUtils.waitForCondition(
      async () => (await getHandoffCardPages(sidebarBrowser)).length === 1,
      "Skipping one page leaves the other on the card."
    );

    const popup = await openPopupFromCard(sidebarBrowser, GATE_URL);
    const closed = BrowserTestUtils.domWindowClosed(popup);
    await passGateCheck(popup);
    const { request, respond } = await mockEngineManager.captureRequest({
      purpose: "chat",
    });
    const continued = request.args.findLast(
      m => m.role === "assistant" && m.tool_calls
    );
    is(
      JSON.parse(continued.tool_calls[0].function.arguments).url_list.length,
      1,
      "The chat continues by reading only one of the pages."
    );
    Assert.stringContains(
      JSON.stringify(request.args.at(-1)),
      "The article behind the check.",
      "The model is sent that page."
    );
    respond("The page is an article.");
    await closed;
    await waitForHandoffCardGone(sidebarBrowser);
    is(
      Glean.smartWindow.captchaHandoffSkip.testGetValue()?.length,
      1,
      "Only the skipped page is recorded as skipped."
    );
  });

  it("continues the chat from the page once the user gets past the captcha", async () => {
    const popup = await openGatePageFromCard(mockEngineManager, sidebarBrowser);
    const challenged = popupChecked("challenged", popup);
    await BrowserTestUtils.reloadTab(popup.gBrowser.selectedTab);
    await challenged;
    ok(!popup.closed, "The popup stays open while the captcha still shows.");

    const closed = BrowserTestUtils.domWindowClosed(popup);
    await passGateCheck(popup);
    const { request, respond } = await mockEngineManager.captureRequest({
      purpose: "chat",
    });
    Assert.stringContains(
      JSON.stringify(request),
      "The article behind the check.",
      "The first thing the model is sent is the page behind the captcha."
    );
    await closed;
    ok(popup.closed, "The popup is gone once its page was read.");
    await waitForHandoffCardGone(sidebarBrowser);

    const answer = "The page is an article.";
    respond(answer);
    await TestUtils.waitForCondition(async () => {
      const last = (await getSidebarChatMessages(sidebarBrowser)).at(-1);
      return last?.role === "assistant" && last.message.endsWith(answer);
    }, "The model's answer from the page is shown.");
    ok(
      !win.gBrowser.tabs.some(
        tab => tab.linkedBrowser.currentURI.spec === GATE_URL
      ),
      "The page was read from the popup, not a tab of its own."
    );
  });

  it("times the continued answer's first token from the model's reply", async () => {
    const popup = await openGatePageFromCard(mockEngineManager, sidebarBrowser);
    await ProfilerTestUtils.startProfilerForMarkerTests();
    let profile;
    try {
      const closed = BrowserTestUtils.domWindowClosed(popup);
      await passGateCheck(popup);
      const { respond } = await mockEngineManager.captureRequest({
        purpose: "chat",
      });
      const answer = "The page is an article.";
      respond(answer);
      await closed;
      await TestUtils.waitForCondition(async () => {
        const last = (await getSidebarChatMessages(sidebarBrowser)).at(-1);
        return last?.role === "assistant" && last.message.endsWith(answer);
      }, "The model's answer from the page is shown.");
      profile = await ProfilerTestUtils.stopNowAndGetProfile();
    } finally {
      if (Services.profiler.IsActive()) {
        await Services.profiler.StopProfiler();
      }
    }

    const markers = ProfilerTestUtils.getThreads(profile).flatMap(thread =>
      ProfilerTestUtils.getInflatedMarkerData(thread)
        .filter(marker => marker.name === "SmartWindow")
        .map(marker => ({
          ...marker,
          text: thread.stringTable[marker.data?.name],
        }))
    );
    const requestStart = markers.findLast(
      marker => marker.text === "chat-server-request-start"
    );
    const firstToken = markers.findLast(
      marker => marker.text === "Time to first token (TTFT)"
    );
    ok(
      requestStart && firstToken,
      "The continued answer recorded its request start and first token."
    );
    Assert.greaterOrEqual(
      firstToken.endTime,
      requestStart.startTime,
      "The first token is the model's, after the page read that ran for it."
    );
  });

  it("records the continued answer's latency from the model's reply", async () => {
    const popup = await openGatePageFromCard(mockEngineManager, sidebarBrowser);
    Services.fog.testResetFOG();
    const closed = BrowserTestUtils.domWindowClosed(popup);
    await passGateCheck(popup);
    const { respond } = await mockEngineManager.captureRequest({
      purpose: "chat",
    });
    await closed;
    const modelDelayMs = 500;
    // eslint-disable-next-line mozilla/no-arbitrary-setTimeout
    await new Promise(resolve => setTimeout(resolve, modelDelayMs));
    const answer = "The page is an article.";
    respond(answer);
    await TestUtils.waitForCondition(async () => {
      const last = (await getSidebarChatMessages(sidebarBrowser)).at(-1);
      return last?.role === "assistant" && last.message.endsWith(answer);
    }, "The model's answer from the page is shown.");

    const firstCharacter = await TestUtils.waitForCondition(
      () => Glean.smartWindow.timeToFirstCharacter.testGetValue(),
      "The continued answer's first character is recorded."
    );
    is(firstCharacter.length, 1, "The first character is recorded once.");
    Assert.greaterOrEqual(
      Number(firstCharacter[0].extra.latency),
      modelDelayMs,
      "The first character is the model's, not the page read run for it."
    );
    Assert.strictEqual(
      Glean.smartWindow.timeToFirstActionLog.testGetValue(),
      null,
      "The page read the hand-off asked for is not timed as the model's first action."
    );
  });

  it("continues once an answer still in progress is done", async () => {
    await mockEngineManager.respondTo({
      purpose: "convo-starters-sidebar",
      response: "A suggested conversation starter.",
    });
    await typeInSmartbar(sidebarBrowser, "What does that page say?");
    await submitSmartbar(sidebarBrowser);
    await mockEngineManager.respondTo({
      purpose: "chat",
      response: {
        text: "",
        tokens: null,
        isPrompt: false,
        toolCalls: [
          {
            id: "call_get_page_content_0",
            function: {
              name: GetPageContentTool.name,
              arguments: JSON.stringify({ url_list: [GATE_URL] }),
            },
          },
        ],
      },
    });
    const { respond: answerBlockedRead } =
      await mockEngineManager.captureRequest({ purpose: "chat" });
    await waitForHandoffCard(sidebarBrowser);
    const popup = await openPopupFromCard(sidebarBrowser, GATE_URL);

    const passed = popupChecked("passed", popup);
    await passGateCheck(popup);
    await passed;
    answerBlockedRead(CAPTCHA_REPLY);
    await mockEngineManager.respondTo({
      purpose: "title-generation",
      response: "Page read",
    });

    const { request, respond } = await mockEngineManager.captureRequest({
      purpose: "chat",
    });
    Assert.stringContains(
      JSON.stringify(request),
      "The article behind the check.",
      "The page is read once the earlier answer is done."
    );
    respond("The page is an article.");
  });

  it("does not continue a turn the user has moved on from", async () => {
    Services.fog.testResetFOG();
    const popup = await openGatePageFromCard(mockEngineManager, sidebarBrowser);

    await SimpleTest.promiseFocus(win);
    await typeInSmartbar(sidebarBrowser, "What else can you do?");
    await submitSmartbar(sidebarBrowser);
    await mockEngineManager.respondTo({
      purpose: "chat",
      response: "I can read pages for you.",
    });
    const aiWindow = sidebarBrowser.contentDocument.querySelector("ai-window");
    await TestUtils.waitForCondition(
      () => !aiWindow.isGenerating,
      "The newer turn finishes."
    );

    await passGateCheck(popup);
    await waitForHandoffCardGone(sidebarBrowser);

    const followUp = "And what is that page about?";
    await SimpleTest.promiseFocus(win);
    await typeInSmartbar(sidebarBrowser, followUp);
    await submitSmartbar(sidebarBrowser);
    const { request, respond } = await mockEngineManager.captureRequest({
      purpose: "chat",
    });
    Assert.deepEqual(
      request.args.at(-1),
      { role: "user", content: followUp },
      "No turn starts for the earlier question."
    );
    ok(
      !JSON.stringify(request.args).includes("The article behind the check."),
      "The page in the popup is left unread."
    );
    respond("I can't tell yet.");
    ok(!popup.closed, "The popup stays open for the user.");

    await BrowserTestUtils.closeWindow(popup);
    is(
      Glean.smartWindow.captchaHandoffSolved.testGetValue()?.length,
      1,
      "Getting past the captcha counts as solved though the chat moved on."
    );
    Assert.strictEqual(
      Glean.smartWindow.captchaHandoffAbandoned.testGetValue(),
      null,
      "It is not recorded as abandoned."
    );
  });

  it("does not continue a newer turn from an earlier turn's card", async () => {
    await readCaptchaPage(mockEngineManager, sidebarBrowser, [GATE_URL]);
    await waitForHandoffCard(sidebarBrowser);

    await SimpleTest.promiseFocus(win);
    await typeInSmartbar(sidebarBrowser, "What else can you do?");
    await submitSmartbar(sidebarBrowser);
    await mockEngineManager.respondTo({
      purpose: "chat",
      response: "I can read pages for you.",
    });
    const aiWindow = sidebarBrowser.contentDocument.querySelector("ai-window");
    await TestUtils.waitForCondition(
      () => !aiWindow.isGenerating,
      "The newer turn finishes."
    );

    const popup = await openPopupFromCard(sidebarBrowser, GATE_URL);
    await passGateCheck(popup);
    await waitForHandoffCardGone(sidebarBrowser);
    await TestUtils.waitForCondition(
      () => !aiWindow.isGenerating,
      "No turn starts for the earlier question."
    );

    const followUp = "And what is that page about?";
    await SimpleTest.promiseFocus(win);
    await typeInSmartbar(sidebarBrowser, followUp);
    await submitSmartbar(sidebarBrowser);
    const { request, respond } = await mockEngineManager.captureRequest({
      purpose: "chat",
    });
    Assert.deepEqual(
      request.args.at(-1),
      { role: "user", content: followUp },
      "The newer turn is not continued from the earlier turn's page."
    );
    ok(
      !JSON.stringify(request.args).includes("The article behind the check."),
      "The page in the popup is left unread."
    );
    respond("I can't tell yet.");
    ok(!popup.closed, "The popup stays open for the user.");
  });
});
