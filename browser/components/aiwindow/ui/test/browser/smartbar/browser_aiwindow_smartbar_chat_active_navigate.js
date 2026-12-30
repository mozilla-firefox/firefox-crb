/* Any copyright is dedicated to the Public Domain.
 * http://creativecommons.org/publicdomain/zero/1.0/ */

/**
 * Tests that the Smart bar still recognizes URL-shaped input as a navigation
 * intent while a chat is already active. Without this, queries are suppressed
 * in chat-active state and every Enter press would be routed to chat.
 */

"use strict";

// AI chat content loads Fluent strings asynchronously, which may not complete
// before the test finishes.
PromiseTestUtils.allowMatchingRejectionsGlobally(
  /Missing message.*smartwindow-messages-document-title/
);

describe("Smartbar in chat-active state", () => {
  const page = useSharedAIWindow({ engine: true });
  let browser;

  beforeEach(async () => {
    browser = page.browser;
    await enterChatActiveState(browser, page.engine);
  });

  it("navigates for a URL", async () => {
    await stubLoadURL(browser, { captureURL: true });
    await typeInSmartbar(browser, "https://example.com");
    await waitForSmartbarAction(browser, "navigate");

    await submitSmartbar(browser, { action: null });

    const { called, url } = await getStubLoadURLResult(browser);
    Assert.ok(called, "The load path should run for URL-shaped input");
    Assert.equal(
      url,
      "https://example.com/",
      "The load should receive the fixed-up URL"
    );
  });

  it("searches with a locked search action", async () => {
    await stubOpenSERP(browser);
    // A plain question would normally chat while suppressed; locking "search"
    // must route the suppressed submit through the manual action instead.
    await typeInSmartbar(browser, "tell me about cats");
    await selectExplicitSmartbarAction(browser, "search");
    await waitForSmartbarAction(browser, "search");

    await submitSmartbar(browser, { action: null });

    const searchResult = await getStubOpenSERPResult(browser);
    Assert.ok(
      searchResult.called,
      "A locked search action should submit as a search even in chat-active mode"
    );
    Assert.equal(
      searchResult.terms,
      "tell me about cats",
      `Should have correct search terms`
    );
  });

  it("chats for text that isn't a URL", async () => {
    const input = "tell me a story";
    await stubLoadURL(browser, { captureURL: true });
    const committed = promiseSmartbarCommit(browser);
    await typeInSmartbar(browser, input);
    await waitForSmartbarAction(browser, "chat");

    await submitSmartbar(browser, { action: null });

    const { action } = await committed;
    Assert.equal(
      action,
      "chat",
      `Input "${input}" should submit to chat, not navigate`
    );
    const { called } = await getStubLoadURLResult(browser);
    Assert.ok(!called, `_loadURL should NOT be called for input "${input}"`);
    await finishChatTurn(browser, page.engine);
  });

  // A URL mixed with extra words is not a navigation intent — the smart bar
  // should still send it to the assistant.
  it("chats for a URL with extra words", async () => {
    const input = "https://example.com testword";
    await stubLoadURL(browser, { captureURL: true });
    const committed = promiseSmartbarCommit(browser);
    await typeInSmartbar(browser, input);
    await waitForSmartbarAction(browser, "chat");

    await submitSmartbar(browser, { action: null });

    const { action } = await committed;
    Assert.equal(
      action,
      "chat",
      `Input "${input}" should submit to chat, not navigate`
    );
    const { called } = await getStubLoadURLResult(browser);
    Assert.ok(!called, `_loadURL should NOT be called for input "${input}"`);
    await finishChatTurn(browser, page.engine);
  });
});

describe("Smartbar drop in chat-active state", () => {
  const page = useSharedAIWindow({ engine: true });
  const sandbox = useSandbox();

  it("opens a dropped link with the principal of its page", async () => {
    const { browser } = page;
    await enterChatActiveState(browser, page.engine);
    const { smartbar } = await AIWindowUI.waitForAiWindowReady(browser);
    const loadURL = sandbox
      .stub(smartbar.parentController, "loadURL")
      .returns({});
    const triggeringPrincipal =
      Services.scriptSecurityManager.createContentPrincipalFromOrigin(
        "https://example.org"
      );

    // What a drop does once it has read the link.
    smartbar.value = "https://example.com/";
    smartbar.handleNavigation({ triggeringPrincipal });

    Assert.ok(loadURL.calledOnce, "The link opens");
    Assert.equal(
      loadURL.firstCall.args[0].params.triggeringPrincipal,
      triggeringPrincipal,
      "The load is attributed to the page the link came from"
    );
  });
});

describe("Smartbar draft when a chat starts", () => {
  const page = useSharedAIWindow({ engine: true });

  it("switches a typed prompt from search to chat", async () => {
    const { aiWindow, browser, starter } = await typeDraft(page.win, "cats");
    await waitForSmartbarAction(browser, "search");

    await startChatFromStarter(page.engine, starter);

    Assert.ok(aiWindow.classList.contains("chat-active"), "A chat started");
    Assert.equal(aiWindow.smartbar.value, "cats", "The draft is kept");
    Assert.equal(
      aiWindow.smartbar.smartbarAction,
      "chat",
      "Submitting the draft continues the chat"
    );
  });

  it("keeps navigating to a typed URL", async () => {
    const { aiWindow, browser, starter } = await typeDraft(
      page.win,
      "example.com"
    );
    await waitForSmartbarAction(browser, "navigate");

    await startChatFromStarter(page.engine, starter);

    Assert.ok(aiWindow.classList.contains("chat-active"), "A chat started");
    Assert.equal(aiWindow.smartbar.value, "example.com", "The draft is kept");
    Assert.equal(
      aiWindow.smartbar.smartbarAction,
      "navigate",
      "Submitting the draft opens the URL"
    );
  });
});

/**
 * Drives the smart window into chat-active state and waits for the streamed
 * response to finish, so the smartbar is permanently suppressed but no longer
 * showing the "stop" CTA when we start typing the next message.
 *
 * @param {MozBrowser} browser
 * @param {MockEngineManager} mockEngineManager
 */
async function enterChatActiveState(browser, mockEngineManager) {
  await getAichatBrowser(browser);
  await typeInSmartbar(browser, "hello");
  const aiWindow = AIWindowUI.findAiWindow(browser);
  const rendered = promiseAssistantMessageRendered(browser);
  const finished = promiseChatTurnFinished(aiWindow);
  await submitSmartbar(browser);

  await mockEngineManager.respondTo({
    purpose: "chat",
    response: "Hello from mock.",
  });
  await rendered;
  await finished;

  await waitForAttribute(
    aiWindow,
    "class",
    () => aiWindow.classList.contains("chat-active"),
    "Wait for chat-active class"
  );
  Assert.ok(
    aiWindow.smartbar._permanentlySuppressStartQuery,
    "smartbar queries should be permanently suppressed in chat-active state"
  );
}

/**
 * Answers the second chat turn and waits for it to finish streaming. The mock
 * engine does not auto-respond, and a turn aborted mid-flight would surface
 * as an uncaught rejection.
 *
 * @param {MozBrowser} browser
 * @param {MockEngineManager} mockEngineManager
 */
async function finishChatTurn(browser, mockEngineManager) {
  const finished = promiseChatTurnFinished(AIWindowUI.findAiWindow(browser));
  await mockEngineManager.respondTo({
    purpose: "chat",
    response: "Second response from mock.",
  });
  const { detail } = await finished;
  Assert.equal(detail.outcome, "completed", "The follow-up turn completed");
}

/**
 * Types a draft on a new tab that shows starters.
 *
 * @param {ChromeWindow} win
 * @param {string} draft
 * @returns {Promise<{aiWindow: Element, browser: MozBrowser, starter: Element}>}
 */
async function typeDraft(win, draft) {
  const { aiWindow, browser, buttons } = await openStartersPage(win);
  await typeInSmartbar(browser, draft);
  return { aiWindow, browser, starter: buttons[0] };
}

/**
 * Clicks a starter and answers the chat it starts.
 *
 * @param {MockEngineManager} engine
 * @param {Element} starter
 */
async function startChatFromStarter(engine, starter) {
  starter.click();
  await engine.respondTo({ purpose: "chat", response: "Hello from mock." });
}
