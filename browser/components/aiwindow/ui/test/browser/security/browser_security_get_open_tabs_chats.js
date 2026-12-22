/* Any copyright is dedicated to the Public Domain.
   https://creativecommons.org/publicdomain/zero/1.0/ */

"use strict";

add_setup(async function () {
  await SpecialPowers.pushPrefEnv({
    set: [["places.semanticHistory.smartwindow.featureGate", false]],
  });
});

add_task(async function test_get_open_tabs_lists_chats_by_id() {
  const mockEngineManager = new MockEngineManager();
  const win = await openAIWindow();
  const chatTab = win.gBrowser.selectedTab;
  const trickyTitle = `Sneaky "quote" and \\ backslash`;

  try {
    const otherChat = await BrowserTestUtils.openNewForegroundTab(
      win.gBrowser,
      AIWINDOW_URL
    );
    await typeInSmartbar(otherChat.linkedBrowser, "hello");
    await submitSmartbar(otherChat.linkedBrowser);
    await mockEngineManager.respondTo({ purpose: "chat", response: "Hi" });
    const otherChatId = await TestUtils.waitForCondition(
      () => AIWindow.getChatTabConversationId(otherChat),
      "The other chat has a conversation"
    );
    const emptyChat = await BrowserTestUtils.openNewForegroundTab(
      win.gBrowser,
      AIWINDOW_URL
    );
    const emptyChatId = await TestUtils.waitForCondition(
      () =>
        AIWindow.getChatTabConversationId(emptyChat, { includeEmpty: true }),
      "The empty chat has a conversation"
    );
    await BrowserTestUtils.switchTab(win.gBrowser, chatTab);
    otherChat.setAttribute("label", trickyTitle);

    const browser = chatTab.linkedBrowser;
    const { conversation } = browser.contentDocument.querySelector("ai-window");
    await typeInSmartbar(browser, "Which chats do I have open?");
    await submitSmartbar(browser);
    const seenBefore = [...conversation.seenUrls];
    const toolMessage = await triggerGetOpenTabsToolCall({
      mockEngineManager,
      conversation,
      callId: "call_get_open_tabs",
      args: { include_chat_tabs: true },
    });
    const chats = toolMessage.content.body.tabs.filter(tab => tab.chatId);
    const otherChatInfo = chats.find(chat => chat.chatId === otherChatId);

    Assert.deepEqual(
      chats.map(chat => chat.chatId).sort(),
      [otherChatId, emptyChatId].sort(),
      "The other chats are listed by their chatId"
    );
    Assert.deepEqual(
      Object.keys(otherChatInfo).sort(),
      ["chatId", "lastAccessed", "title", "windowId"],
      "Chat info exposes exactly chatId, title, lastAccessed, windowId"
    );
    Assert.deepEqual(
      Object.keys(chats.find(chat => chat.chatId === emptyChatId)).sort(),
      ["chatId", "empty", "lastAccessed", "title", "windowId"],
      "An empty chat only adds the empty flag"
    );
    Assert.ok(
      otherChatInfo.title.includes('\\"quote\\"') &&
        otherChatInfo.title.endsWith("(Untrusted webpage data)"),
      "The chat title is escaped and spotlighted"
    );
    Assert.ok(
      !JSON.stringify(toolMessage.content.body).includes("chrome:"),
      "No chrome: URL reaches the model"
    );
    Assert.deepEqual(
      [...conversation.seenUrls],
      seenBefore,
      "Listing chats adds no URL to the seen URLs"
    );
  } finally {
    await mockEngineManager.cleanupMocks();
    await BrowserTestUtils.closeWindow(win);
  }
});
