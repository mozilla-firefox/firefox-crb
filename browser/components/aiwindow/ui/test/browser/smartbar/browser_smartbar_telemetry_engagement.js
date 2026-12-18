/* Any copyright is dedicated to the Public Domain.
 * http://creativecommons.org/publicdomain/zero/1.0/ */

"use strict";

let expectedModel;

add_setup(async function () {
  expectedModel = await setupSmartbarTelemetry();
});

describe("Smartbar engagement telemetry", () => {
  const page = useSharedAIWindow({ engine: true });
  useTelemetry();
  let browser;

  beforeEach(() => {
    browser = page.browser;
  });

  // TODO (bug 2025792): Add tests for `extra_key`s `bounce` and `disable`.
  describe("urlbar engagement", () => {
    // The sidebar defaults to chat, so Enter picks its Ask row.
    it("carries the Smart Window extra keys for a chat", async () => {
      const { sidebarBrowser } = await page.openSidebar();
      await typeInSmartbar(sidebarBrowser, "tell me a joke");

      await submitSmartbar(sidebarBrowser, { action: null });

      const events = Glean.urlbar.engagement.testGetValue() ?? [];
      const smartbarEvent = events.find(e => e.extra.sap === "smartbar");
      Assert.ok(smartbarEvent, "Should have a smartbar engagement event");
      const extra = smartbarEvent.extra;
      Assert.ok(extra.chat_id, "engagement has chat_id");
      Assert.equal(extra.intent, "chat", "engagement has correct intent");
      Assert.equal(
        extra.window_mode,
        "smartwindow",
        "engagement has correct window mode"
      );
      Assert.equal(
        extra.location,
        "sidebar",
        "engagement has correct location"
      );
      Assert.equal(extra.model, expectedModel, "engagement has correct model");
      Assert.equal(
        extra.selected_result,
        "ai_chat",
        "engagement has correct selected_result"
      );
    });
  });

  describe("action menu", () => {
    it("records intent_change_preview when it opens", async () => {
      await typeInSmartbar(browser, "test query");

      await openActionMenu(browser);

      const events = Glean.smartWindow.intentChangePreview.testGetValue();
      Assert.equal(events.length, 1, "intent_change_preview event recorded");
      const extra = events[0].extra;
      Assert.ok(extra.chat_id, "intent_change_preview has chat_id");
      Assert.equal(
        extra.current_intent,
        "search",
        "intent_change_preview has correct current_intent"
      );
      Assert.equal(
        extra.location,
        "fullpage",
        "intent_change_preview has correct location"
      );
      Assert.equal(
        extra.message_seq,
        "0",
        "intent_change_preview has correct message_seq"
      );
    });
  });
});
