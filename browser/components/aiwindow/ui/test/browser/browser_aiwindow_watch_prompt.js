/* Any copyright is dedicated to the Public Domain.
   https://creativecommons.org/publicdomain/zero/1.0/ */

"use strict";

const { MonitorAgent } = ChromeUtils.importESModule(
  "moz-src:///browser/components/aiwindow/models/agents/MonitorAgent.sys.mjs"
);

const { Region } = ChromeUtils.importESModule(
  "resource://gre/modules/Region.sys.mjs"
);

const PREF_AGENT_ENABLED = "browser.smartwindow.agent.enabled";
const SUPPORTED_REGIONS_PREF = "browser.smartwindow.agent.supportedRegions";
const TEST_REGION = "US";
const TEST_MARKETS = JSON.stringify([[TEST_REGION, ["en-*"]]]);

const WATCH_PROMPT = {
  text: "Watch for a price drop",
  type: "watch",
  condition: "the price drops below $200",
};

add_setup(async function () {
  const originalRegion = Region.home;
  Region._setHomeRegion(TEST_REGION, false);
  await SpecialPowers.pushPrefEnv({
    set: [
      [SUPPORTED_REGIONS_PREF, TEST_MARKETS],
      [PREF_AGENT_ENABLED, true],
    ],
  });
  registerCleanupFunction(() => {
    Region._setHomeRegion(originalRegion, false);
  });
});

/**
 * Acts on a watch suggestion the way AIChatContentParent does when one is
 * clicked in the chat, since the chip itself lives in another document.
 *
 * @param {Element} aiWindow
 * @param {object} prompt
 * @returns {Promise<object>} The tool UI data of the message it left
 */
async function openWatchFormAndWaitForCard(aiWindow, prompt) {
  aiWindow.openWatchForm(prompt, { isStarter: false });

  return TestUtils.waitForCondition(() => {
    const message = aiWindow.conversation?.messages?.at(-1);
    return message?.toolUIData?.properties?.agent ? message.toolUIData : false;
  }, "Wait for the task creation card");
}

add_task(async function test_watch_prompt_opens_the_creation_form() {
  await MonitorAgent._resetForTesting();
  const win = await openAIWindow();
  try {
    const aiWindow =
      win.gBrowser.selectedBrowser.contentDocument.querySelector("ai-window");
    const card = await openWatchFormAndWaitForCard(aiWindow, WATCH_PROMPT);

    Assert.equal(
      card.uiType,
      "agent-monitor-item",
      "Clicking a watch suggestion opens the task creation form"
    );
    Assert.equal(
      card.properties.agent.condition,
      WATCH_PROMPT.condition,
      "The form states what the suggestion offered to watch for"
    );
    Assert.ok(
      aiWindow.classList.contains("chat-active"),
      "The chat layout is active, so the form is reachable"
    );
  } finally {
    await BrowserTestUtils.closeWindow(win);
    await MonitorAgent._resetForTesting();
  }
});

add_task(async function test_bare_watch_prompt_opens_an_empty_form() {
  await MonitorAgent._resetForTesting();
  const win = await openAIWindow();

  try {
    const aiWindow =
      win.gBrowser.selectedBrowser.contentDocument.querySelector("ai-window");
    const card = await openWatchFormAndWaitForCard(aiWindow, {
      text: "Watch this page",
      type: "watch",
      condition: "",
    });

    Assert.equal(
      card.properties.agent.condition,
      "",
      "A bare /watch leaves the condition for the user to fill in"
    );
  } finally {
    await BrowserTestUtils.closeWindow(win);
    await MonitorAgent._resetForTesting();
  }
});

add_task(async function test_watch_prompt_watches_the_page_it_came_from() {
  await MonitorAgent._resetForTesting();
  const { win, sidebarBrowser } = await openAIWindowWithSidebar(
    "https://example.com/product"
  );
  try {
    const aiWindow = sidebarBrowser.contentDocument.querySelector("ai-window");
    const card = await openWatchFormAndWaitForCard(aiWindow, WATCH_PROMPT);

    Assert.deepEqual(
      card.properties.agent.watchUrls,
      ["https://example.com/product"],
      "The form watches the page the suggestion was made about"
    );
    Assert.equal(
      card.properties.agent.condition,
      WATCH_PROMPT.condition,
      "and still carries the condition"
    );
  } finally {
    await BrowserTestUtils.closeWindow(win);
    await MonitorAgent._resetForTesting();
  }
});

add_task(async function test_watch_click_is_recorded_as_a_followup() {
  await MonitorAgent._resetForTesting();
  const win = await openAIWindow();
  try {
    const aiWindow =
      win.gBrowser.selectedBrowser.contentDocument.querySelector("ai-window");

    Services.fog.testResetFOG();
    await openWatchFormAndWaitForCard(aiWindow, WATCH_PROMPT);

    const events = Glean.smartWindow.quickPromptClicked.testGetValue();
    Assert.equal(events?.length, 1, "The click is recorded once");
    Assert.equal(events[0].extra.starter_type, "watch", "as a watch");
    Assert.equal(
      events[0].extra.starter,
      "false",
      "and as a followup, which is the only way a watch is offered"
    );
  } finally {
    await BrowserTestUtils.closeWindow(win);
    await MonitorAgent._resetForTesting();
  }
});

add_task(async function test_refused_watch_is_recorded_as_a_plain_followup() {
  await MonitorAgent._resetForTesting();
  await SpecialPowers.pushPrefEnv({
    set: [[SUPPORTED_REGIONS_PREF, ""]],
  });
  const win = await openAIWindow();
  try {
    const aiWindow =
      win.gBrowser.selectedBrowser.contentDocument.querySelector("ai-window");

    Services.fog.testResetFOG();
    aiWindow.openWatchForm(WATCH_PROMPT, { isStarter: false });

    const events = Glean.smartWindow.quickPromptClicked.testGetValue();
    Assert.equal(events?.length, 1, "The click is recorded once, not twice");
    Assert.equal(
      events[0].extra.starter_type,
      "followup",
      "as the ordinary prompt it became, not as a watch that never opened"
    );
    Assert.equal(events[0].extra.starter, "false", "and not as a starter");

    const submits = Glean.smartWindow.chatSubmit.testGetValue();
    Assert.equal(
      submits[0].extra.submit_type,
      "follow-up",
      "and it is submitted as a followup"
    );
  } finally {
    await BrowserTestUtils.closeWindow(win);
    await SpecialPowers.popPrefEnv();
    await MonitorAgent._resetForTesting();
  }
});

add_task(async function test_watch_suggestions_are_withheld_when_unavailable() {
  const plain = "What else changed on this page?";

  for (const [markets, expected, description] of [
    [TEST_MARKETS, [plain, WATCH_PROMPT.text], "a supported region"],
    ["", [plain], "no market covering the home region"],
  ]) {
    await SpecialPowers.pushPrefEnv({
      set: [[SUPPORTED_REGIONS_PREF, markets]],
    });
    const { win, sidebarBrowser } = await openAIWindowWithSidebar(
      "https://example.com/product"
    );
    try {
      const aiWindow =
        sidebarBrowser.contentDocument.querySelector("ai-window");

      const message = {
        role: "assistant",
        convId: aiWindow.conversationId,
        ordinal: 1,
        id: "msg-1",
        content: { body: "That product is $240 right now." },
        memoriesApplied: [],
        followUpSuggestions: [plain, WATCH_PROMPT],
      };

      const shown = await TestUtils.waitForCondition(async () => {
        aiWindow.conversation.emit("chat-conversation:message-update", message);
        const aichatBrowser = await getAichatBrowser(sidebarBrowser);
        return SpecialPowers.spawn(aichatBrowser, [], () => {
          const el = content.document.querySelector("ai-chat-content");
          const chatContent = el?.wrappedJSObject;
          const suggestions = chatContent?.followUpSuggestions;
          return suggestions?.length
            ? suggestions.map(suggestion =>
                typeof suggestion === "string" ? suggestion : suggestion.text
              )
            : null;
        });
      }, "Wait for the followups to reach the chat");

      Assert.deepEqual(
        shown,
        expected,
        `With ${description}, the chat is given what it should be`
      );
    } finally {
      await BrowserTestUtils.closeWindow(win);
      await SpecialPowers.popPrefEnv();
    }
  }
});

add_task(async function test_followup_watch_chip_forwards_its_condition() {
  await SpecialPowers.pushPrefEnv({
    set: [["browser.smartwindow.enabled", true]],
  });

  await BrowserTestUtils.withNewTab("about:aichatcontent", async browser => {
    await SpecialPowers.spawn(browser, [WATCH_PROMPT], async watchPrompt => {
      await content.customElements.whenDefined("ai-chat-content");
      const chatContent = content.document.querySelector("ai-chat-content");

      chatContent.dispatchEvent(
        new content.CustomEvent("aiChatContentActor:message", {
          detail: Cu.cloneInto(
            {
              role: "assistant",
              convId: "conv1",
              ordinal: 1,
              id: "msg-1",
              content: { body: "That product is $240 right now." },
              memoriesApplied: [],
              followUpSuggestions: [watchPrompt],
            },
            content
          ),
          bubbles: true,
        })
      );
      const forwarded = [];
      chatContent.addEventListener("AIChatContent:DispatchFollowUp", event =>
        forwarded.push(event.detail)
      );

      chatContent.dispatchEvent(
        new content.CustomEvent("SmartWindowPrompt:prompt-selected", {
          detail: Cu.cloneInto(watchPrompt, content),
          bubbles: true,
          composed: true,
        })
      );

      Assert.equal(forwarded.length, 1, "The click leaves the chat document");
      Assert.equal(
        forwarded[0].type,
        "watch",
        "The parent is told this suggestion sets up a watch"
      );
      Assert.equal(
        forwarded[0].condition,
        watchPrompt.condition,
        "and what the watch should look for"
      );
    });
  });

  await SpecialPowers.popPrefEnv();
});
