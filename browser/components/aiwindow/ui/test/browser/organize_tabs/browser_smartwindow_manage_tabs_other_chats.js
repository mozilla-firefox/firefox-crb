/* Any copyright is dedicated to the Public Domain.
 * http://creativecommons.org/publicdomain/zero/1.0/ */

"use strict";

add_setup(async function () {
  await SpecialPowers.pushPrefEnv({
    set: [
      ["dom.security.https_first", false],
      ["places.semanticHistory.smartwindow.featureGate", false],
    ],
  });
});

function toolCallResponse(id, name, args) {
  return {
    text: "",
    tokens: null,
    isPrompt: false,
    toolCalls: [{ id, function: { name, arguments: JSON.stringify(args) } }],
  };
}

async function openOtherChat(win, mockEngineManager) {
  const tab = await BrowserTestUtils.openNewForegroundTab(
    win.gBrowser,
    AIWINDOW_URL
  );
  await typeInSmartbar(tab.linkedBrowser, "hello");
  await submitSmartbar(tab.linkedBrowser);
  await mockEngineManager.respondTo({ purpose: "chat", response: "Hi" });
  const chatId = await TestUtils.waitForCondition(
    () => AIWindow.getChatTabConversationId(tab),
    "The other chat has a conversation"
  );
  return { tab, chatId };
}

async function sendMessage(browser) {
  await typeInSmartbar(browser, "hello");
  await submitSmartbar(browser);
}

async function respondWithToolCall(mockEngineManager, id, name, args) {
  const { request, respond } = await mockEngineManager.captureRequest({
    purpose: "chat",
  });
  respond(toolCallResponse(id, name, args));
  return request;
}

async function readToolResult(mockEngineManager, callId) {
  const { request, respond } = await mockEngineManager.captureRequest({
    purpose: "chat",
  });
  const message = request.args.find(
    ({ role, tool_call_id }) => role === "tool" && tool_call_id === callId
  );
  return { result: JSON.parse(message.content), request, respond };
}

async function readConfirmationCard(browser) {
  const aichatBrowser = await getAichatBrowser(browser);
  return SpecialPowers.spawn(aichatBrowser, [], async () => {
    const { shadowRoot } = content.document.querySelector("ai-chat-content");
    await ContentTaskUtils.waitForMutationCondition(
      shadowRoot,
      { childList: true, subtree: true },
      () => shadowRoot.querySelector("ai-website-confirmation")
    );
    const card = shadowRoot.querySelector("ai-website-confirmation");
    await card.updateComplete;
    return {
      checked: Array.from(
        card.shadowRoot.querySelectorAll("ai-website-select"),
        row => row.wrappedJSObject.checked
      ),
    };
  });
}

async function tickConfirmationRow(browser, index) {
  const aichatBrowser = await getAichatBrowser(browser);
  await SpecialPowers.spawn(aichatBrowser, [index], async rowIndex => {
    const card = content.document
      .querySelector("ai-chat-content")
      .shadowRoot.querySelector("ai-website-confirmation");
    const row = card.shadowRoot.querySelectorAll("ai-website-select")[rowIndex];
    row.shadowRoot
      .querySelector("moz-checkbox")
      .shadowRoot.querySelector("input")
      .click();
    await ContentTaskUtils.waitForCondition(
      () => row.wrappedJSObject.checked,
      "The row is ticked"
    );
    await card.updateComplete;
  });
}

async function confirmCard(browser) {
  const aichatBrowser = await getAichatBrowser(browser);
  await SpecialPowers.spawn(aichatBrowser, [], async () => {
    content.document
      .querySelector("ai-chat-content")
      .shadowRoot.querySelector("ai-website-confirmation")
      .shadowRoot.querySelector("moz-button[type='primary']")
      .click();
  });
}

async function readResultCard(browser) {
  const aichatBrowser = await getAichatBrowser(browser);
  return SpecialPowers.spawn(aichatBrowser, [], async () => {
    const { shadowRoot } = content.document.querySelector("ai-chat-content");
    await ContentTaskUtils.waitForMutationCondition(
      shadowRoot,
      { childList: true, subtree: true },
      () => shadowRoot.querySelector("ai-action-confirmation")
    );
    const card = shadowRoot.querySelector("ai-action-confirmation");
    await card.updateComplete;
    card.shadowRoot.querySelector(".action-confirmation-summary").click();
    await card.updateComplete;
    const row = card.shadowRoot.querySelector("ai-action-confirmation-tab-row");
    await row.updateComplete;
    return {
      tabIsLink: row.shadowRoot.querySelector(".tab-row").hasAttribute("href"),
    };
  });
}

async function undoResultCard(browser) {
  const aichatBrowser = await getAichatBrowser(browser);
  await SpecialPowers.spawn(aichatBrowser, [], async () => {
    content.document
      .querySelector("ai-chat-content")
      .shadowRoot.querySelector("ai-action-confirmation")
      .shadowRoot.querySelector(".action-confirmation-undo")
      .click();
  });
}

describe("manage_tabs with other chats", () => {
  let mockEngineManager;
  let win;
  let chatTab;
  let browser;

  beforeEach(async () => {
    Services.fog.testResetFOG();
    mockEngineManager = new MockEngineManager();
    win = await openAIWindow();
    chatTab = win.gBrowser.selectedTab;
    browser = chatTab.linkedBrowser;
  });

  afterEach(async () => {
    await mockEngineManager.cleanupMocks();
    await BrowserTestUtils.closeWindow(win);
  });

  it("lists other chats only when asked, never the asking chat", async () => {
    const otherChat = await openOtherChat(win, mockEngineManager);
    await BrowserTestUtils.switchTab(win.gBrowser, chatTab);

    await sendMessage(browser);
    await respondWithToolCall(
      mockEngineManager,
      "call_default",
      "get_open_tabs",
      {}
    );
    const { result: defaultTabs, respond } = await readToolResult(
      mockEngineManager,
      "call_default"
    );
    respond(
      toolCallResponse("call_with_chats", "get_open_tabs", {
        include_chat_tabs: true,
      })
    );
    const { result: tabsWithChats } = await readToolResult(
      mockEngineManager,
      "call_with_chats"
    );

    Assert.ok(
      !defaultTabs.tabs.some(tab => tab.chatId),
      "Chats are left out by default"
    );
    Assert.deepEqual(
      tabsWithChats.tabs.filter(tab => tab.chatId).map(tab => tab.chatId),
      [otherChat.chatId],
      "Only the other chat is listed, not the asking one"
    );
  });

  it("only acts on chats get_open_tabs listed", async () => {
    const otherChat = await openOtherChat(win, mockEngineManager);
    await BrowserTestUtils.switchTab(win.gBrowser, chatTab);

    await sendMessage(browser);
    await respondWithToolCall(
      mockEngineManager,
      "call_not_a_list",
      "manage_tabs",
      { action: "close_tabs", url_tokens: [], chat_ids: otherChat.chatId }
    );
    const notAList = await readToolResult(mockEngineManager, "call_not_a_list");
    notAList.respond(
      toolCallResponse("call_unlisted_chat", "manage_tabs", {
        action: "close_tabs",
        url_tokens: [],
        chat_ids: [otherChat.chatId],
      })
    );
    const unlisted = await readToolResult(
      mockEngineManager,
      "call_unlisted_chat"
    );
    unlisted.respond({
      text: "",
      tokens: null,
      isPrompt: false,
      toolCalls: [],
    });

    Assert.ok(
      notAList.result.startsWith("Error: invalid arguments for manage_tabs"),
      "chat_ids must be a list"
    );
    Assert.equal(
      unlisted.result,
      "Error: No valid URL tokens or chat IDs were provided to manage_tabs. Call get_open_tabs with include_chat_tabs to get current chat IDs.",
      "A chat get_open_tabs didn't list is ignored"
    );
    Assert.ok(otherChat.tab.isConnected, "The other chat stays open");
  });

  it("closes another chat after confirmation and undoes it", async () => {
    const otherChat = await openOtherChat(win, mockEngineManager);
    await BrowserTestUtils.switchTab(win.gBrowser, chatTab);

    await sendMessage(browser);
    await respondWithToolCall(
      mockEngineManager,
      "call_get_open_tabs",
      "get_open_tabs",
      { include_chat_tabs: true }
    );
    const { request, respond } = await readToolResult(
      mockEngineManager,
      "call_get_open_tabs"
    );
    respond(
      toolCallResponse("call_close_chat", "manage_tabs", {
        action: "close_tabs",
        ask_confirmation: false,
        url_tokens: [],
        chat_ids: [otherChat.chatId],
      })
    );
    await readConfirmationCard(browser);
    await confirmCard(browser);
    await TestUtils.waitForCondition(
      () => !otherChat.tab.isConnected,
      "The other chat is closed"
    );
    const resultCard = await readResultCard(browser);

    const args = JSON.stringify(request.args);
    Assert.ok(args.includes(otherChat.chatId), "The model is told the chat");
    Assert.ok(!args.includes(AIWINDOW_URL), "The model is not told its URL");
    Assert.deepEqual(
      Glean.smartWindow.browserActionPrompt
        .testGetValue()
        .map(event => event.extra.reason),
      ["chat_tab"],
      "The prompt records that a chat needed confirmation"
    );
    Assert.ok(!resultCard.tabIsLink, "The closed chat isn't shown as a link");

    await undoResultCard(browser);
    const restoredChat = await TestUtils.waitForCondition(
      () =>
        win.gBrowser.tabs.find(
          tab => AIWindow.getChatTabConversationId(tab) === otherChat.chatId
        ),
      "Undo brings the other chat back"
    );
    await TestUtils.waitForCondition(
      () => !restoredChat.hasAttribute("busy"),
      "The restored chat finished loading"
    );
    await BrowserTestUtils.switchTab(win.gBrowser, restoredChat);
    await BrowserTestUtils.switchTab(win.gBrowser, chatTab);

    await sendMessage(browser);
    const followUp = await mockEngineManager.captureRequest({
      purpose: "chat",
    });
    followUp.respond({
      text: "",
      tokens: null,
      isPrompt: false,
      toolCalls: [],
    });

    Assert.ok(
      !JSON.stringify(followUp.request.args).includes(AIWINDOW_URL),
      "The model is not told the closed chat's URL"
    );
  });

  it("offers other chats unticked when grouping them", async () => {
    const otherChat = await openOtherChat(win, mockEngineManager);
    await BrowserTestUtils.switchTab(win.gBrowser, chatTab);

    await sendMessage(browser);
    await respondWithToolCall(
      mockEngineManager,
      "call_get_open_tabs",
      "get_open_tabs",
      { include_chat_tabs: true }
    );
    await respondWithToolCall(
      mockEngineManager,
      "call_group_chat",
      "manage_tabs",
      {
        action: "group_tabs",
        ask_confirmation: false,
        url_tokens: [],
        chat_ids: [otherChat.chatId],
        label: "Trip",
      }
    );
    const card = await readConfirmationCard(browser);
    await tickConfirmationRow(browser, 0);
    await confirmCard(browser);
    await TestUtils.waitForCondition(
      () => otherChat.tab.group,
      "The other chat is grouped"
    );

    Assert.deepEqual(
      card.checked,
      [false, false],
      "The other chat and this chat are offered unticked, even without ask_confirmation"
    );
    Assert.deepEqual(
      otherChat.tab.group.tabs,
      [otherChat.tab],
      "Only the ticked chat is grouped"
    );
    Assert.equal(otherChat.tab.group.label, "Trip", "The group has the label");
  });

  it("closes an empty chat", async () => {
    const emptyChat = BrowserTestUtils.addTab(win.gBrowser, AIWINDOW_URL);
    await BrowserTestUtils.browserLoaded(emptyChat.linkedBrowser, {
      wantLoad: AIWINDOW_URL,
    });
    const emptyChatId = await TestUtils.waitForCondition(
      () =>
        AIWindow.getChatTabConversationId(emptyChat, { includeEmpty: true }),
      "The empty chat has a conversation"
    );

    await sendMessage(browser);
    await respondWithToolCall(
      mockEngineManager,
      "call_get_open_tabs",
      "get_open_tabs",
      { include_chat_tabs: true }
    );
    const { result, respond } = await readToolResult(
      mockEngineManager,
      "call_get_open_tabs"
    );
    respond(
      toolCallResponse("call_close_chat", "manage_tabs", {
        action: "close_tabs",
        ask_confirmation: false,
        url_tokens: [],
        chat_ids: [emptyChatId],
      })
    );
    await readConfirmationCard(browser);
    await confirmCard(browser);
    await TestUtils.waitForCondition(
      () => !emptyChat.isConnected,
      "The empty chat is closed"
    );

    Assert.equal(
      result.tabs.find(tab => tab.chatId === emptyChatId).empty,
      true,
      "The empty chat is listed as empty"
    );
  });
});
