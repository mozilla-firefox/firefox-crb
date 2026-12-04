/* Any copyright is dedicated to the Public Domain.
   https://creativecommons.org/publicdomain/zero/1.0/ */

"use strict";

const { MonitorAgent } = ChromeUtils.importESModule(
  "moz-src:///browser/components/aiwindow/models/agents/MonitorAgent.sys.mjs"
);

const SUPPORTED_REGIONS_PREF = "browser.smartwindow.agent.supportedRegions";

const WATCH_PROMPT = {
  text: "/watch the price drops below $200",
  type: "watch",
  condition: "the price drops below $200",
};

/**
 * Acts on a watch suggestion the way AIChatContentParent does when one is
 * clicked in the chat, since the chip itself lives in another document.
 *
 * @param {Element} aiWindow
 * @param {object} prompt
 * @returns {Promise<object>} The tool UI data of the message it left
 */
async function openWatchFormAndWaitForCard(aiWindow, prompt) {
  await aiWindow.openWatchForm(prompt, { isStarter: false });

  return TestUtils.waitForCondition(() => {
    const message = aiWindow.conversation?.messages?.at(-1);
    return message?.toolUIData?.properties?.agent ? message.toolUIData : false;
  }, "Wait for the task creation card");
}

describe("acting on a watch suggestion", () => {
  beforeEach(async () => {
    await setupMonitorButton();
    await MonitorAgent._resetForTesting();
  });

  afterEach(async () => {
    await MonitorAgent._resetForTesting();
  });

  describe("in a window of its own", () => {
    let win;
    let aiWindow;

    beforeEach(async () => {
      win = await openAIWindow();
      aiWindow =
        win.gBrowser.selectedBrowser.contentDocument.querySelector("ai-window");
    });

    afterEach(async () => {
      await BrowserTestUtils.closeWindow(win);
    });

    it("should open the task creation form", async () => {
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
    });

    it("should leave the condition empty for a bare /watch", async () => {
      const card = await openWatchFormAndWaitForCard(aiWindow, {
        text: "/watch",
        type: "watch",
        condition: "",
      });

      Assert.equal(
        card.properties.agent.condition,
        "",
        "/watch leaves the condition for the user to fill in"
      );
    });

    it("should record the click as a followup", async () => {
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
    });
  });

  describe("alongside the page it was made about", () => {
    let win;
    let sidebarBrowser;

    beforeEach(async () => {
      ({ win, sidebarBrowser } = await openAIWindowWithSidebar(
        "https://example.com/product"
      ));
    });

    afterEach(async () => {
      await BrowserTestUtils.closeWindow(win);
    });

    it("should watch the page the suggestion came from", async () => {
      const aiWindow =
        sidebarBrowser.contentDocument.querySelector("ai-window");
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
    });
  });

  describe("where the agent would turn it down", () => {
    beforeEach(async () => {
      await SpecialPowers.pushPrefEnv({ set: [[SUPPORTED_REGIONS_PREF, ""]] });
    });

    afterEach(async () => {
      await SpecialPowers.popPrefEnv();
    });

    it("should record it as the plain followup it became", async () => {
      const win = await openAIWindow();
      try {
        const aiWindow =
          win.gBrowser.selectedBrowser.contentDocument.querySelector(
            "ai-window"
          );

        Services.fog.testResetFOG();
        await aiWindow.openWatchForm(WATCH_PROMPT, { isStarter: false });

        const events = Glean.smartWindow.quickPromptClicked.testGetValue();
        Assert.equal(
          events?.length,
          1,
          "The click is recorded once, not twice"
        );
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
      }
    });
  });
});

describe("offering a watch suggestion", () => {
  const plain = "What else changed on this page?";

  beforeEach(async () => {
    await setupMonitorButton();
  });

  for (const [markets, expected, description] of [
    ["", [plain], "no market covering the home region"],
    [null, [plain, WATCH_PROMPT.text], "a supported region"],
  ]) {
    it(`should give the chat ${expected.length} suggestion(s) with ${description}`, async () => {
      if (markets !== null) {
        await SpecialPowers.pushPrefEnv({
          set: [[SUPPORTED_REGIONS_PREF, markets]],
        });
      }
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
          aiWindow.conversation.emit(
            "chat-conversation:message-update",
            message
          );
          const aichatBrowser = await getAichatBrowser(sidebarBrowser);
          return SpecialPowers.spawn(aichatBrowser, [], () => {
            const el = content.document.querySelector("ai-chat-content");
            const suggestions = el?.wrappedJSObject.followUpSuggestions;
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
          "The chat is given what it should be"
        );
      } finally {
        await BrowserTestUtils.closeWindow(win);
        if (markets !== null) {
          await SpecialPowers.popPrefEnv();
        }
      }
    });
  }
});

describe("clicking a watch chip in the chat document", () => {
  beforeEach(async () => {
    await SpecialPowers.pushPrefEnv({
      set: [["browser.smartwindow.enabled", true]],
    });
  });

  afterEach(async () => {
    await SpecialPowers.popPrefEnv();
  });

  it("should forward its type and condition to the parent", async () => {
    await BrowserTestUtils.withNewTab("about:aichatcontent", async browser => {
      await SpecialPowers.spawn(browser, [WATCH_PROMPT], async watchPrompt => {
        await content.customElements.whenDefined("ai-chat-content");
        await content.customElements.whenDefined("smartwindow-prompts");
        const chatContent = content.document.querySelector("ai-chat-content");

        const forwarded = [];
        chatContent.addEventListener("AIChatContent:DispatchFollowUp", event =>
          forwarded.push(event.detail)
        );

        chatContent.dispatchEvent(
          new content.CustomEvent("aiChatContentActor:message", {
            detail: Cu.cloneInto(
              {
                role: "assistant",
                convId: "conv-watch",
                ordinal: 0,
                id: "msg-watch",
                content: { body: "That product is $240 right now." },
                memoriesApplied: [],
                followUpSuggestions: [watchPrompt],
              },
              content
            ),
            bubbles: true,
          })
        );

        await ContentTaskUtils.waitForMutationCondition(
          chatContent.shadowRoot,
          { childList: true, subtree: true },
          () => chatContent.shadowRoot.querySelector("smartwindow-prompts")
        );
        const prompts = chatContent.shadowRoot.querySelector(
          "smartwindow-prompts"
        );

        await prompts.wrappedJSObject.updateComplete;

        prompts.shadowRoot.querySelector(".sw-prompt-button").click();

        Assert.equal(
          forwarded.length,
          1,
          "The selection leaves the chat document"
        );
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
  });
});
