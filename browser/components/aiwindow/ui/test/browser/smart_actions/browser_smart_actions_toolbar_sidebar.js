/* Any copyright is dedicated to the Public Domain.
 * http://creativecommons.org/publicdomain/zero/1.0/ */

"use strict";

describe("Suggestions Bar and the sidebar", () => {
  const page = useFeaturesWindow();
  const sandbox = useSandbox();

  beforeEach(async () => {
    await loadInTab(page.tab, newPageUrl());
  });

  it("asks the model once while both show", async () => {
    const sidebarRequests = startersEngines(page);

    const aiWindow = await openSidebar(page.win);

    const starters = await waitForSettledStarters(aiWindow);
    Assert.ok(starters.length, "The sidebar shows its static starters");
    Assert.equal(
      startersEngines(page),
      sidebarRequests,
      "The sidebar leaves the model's suggestions to the bar"
    );
  });

  describe("while the bar is set to never show", () => {
    usePrefs([
      ["browser.smartwindow.actionsToolbar.visible", false],
      ["browser.smartwindow.actionsToolbar.actionCount", 4],
      // The sidebar asks right away rather than after this.
      ["browser.smartwindow.actionsToolbar.refreshDelayMs", 60_000],
    ]);

    it("asks again once a pause ends", async () => {
      const blockedUntil =
        "browser.smartwindow.conversationStarters.blockedUntil";
      await SpecialPowers.pushPrefEnv({
        set: [[blockedUntil, String(Date.now() + 60_000)]],
      });
      const aiWindow = await openSidebar(page.win);
      await waitForSettledStarters(aiWindow);
      AIWindowUI.closeSidebar(page.win);
      await SpecialPowers.popPrefEnv();

      const reopened = await openSidebar(page.win);
      const { respond } = await page.engine.captureRequest({
        purpose: "chat",
      });
      respond(chatActions("Compare prices"));

      const starters = await waitForSettledStarters(reopened);
      Assert.ok(
        starters.some(({ text }) => text == "Compare prices"),
        "The sidebar shows the suggestion asked for after the pause"
      );
    });

    it("shows the bar's suggestions in the sidebar", async () => {
      const sidebarRequests = startersEngines(page);

      const aiWindow = await openSidebar(page.win);
      const { respond } = await page.engine.captureRequest({
        purpose: "chat",
      });
      const labels = ["Compare prices", "Find reviews"];
      respond(
        JSON.stringify({
          actions: [
            ...labels.map(label => ({ type: "chat", label })),
            { type: "search", label: "cheaper alternatives" },
            {
              type: "watch",
              label: "Watch for a sale",
              detail: "The price drops",
            },
          ],
        })
      );

      const starters = await waitForSettledStarters(aiWindow);
      const ask = "chrome://browser/content/aiwindow/assets/ask-icon.svg";
      Assert.deepEqual(
        starters.map(({ text, type, iconSrc }) => ({ text, type, iconSrc })),
        [
          ...labels.map(text => ({ text, type: "action", iconSrc: ask })),
          {
            text: "cheaper alternatives",
            type: "action",
            iconSrc: "chrome://global/skin/icons/search-glass.svg",
          },
          {
            text: "Watch for a sale",
            type: "action",
            iconSrc: "chrome://browser/content/aiwindow/assets/agent-watch.svg",
          },
        ],
        "The sidebar shows as many of the bar's suggestions as the bar would"
      );
      Assert.equal(
        sidebarPrompt(aiWindow, "Watch for a sale").ariaHasPopup,
        "dialog",
        "The Watch suggestion announces that it opens a dialog"
      );
      Assert.equal(
        startersEngines(page),
        sidebarRequests,
        "The sidebar doesn't ask for starters of its own"
      );
    });

    it("runs a suggestion picked in the sidebar", async () => {
      const aiWindow = await openSidebar(page.win);
      const suggestion = await page.engine.captureRequest({ purpose: "chat" });
      suggestion.respond(
        JSON.stringify({ actions: [{ type: "chat", label: "Compare prices" }] })
      );
      await waitForSettledStarters(aiWindow);

      sidebarPrompt(aiWindow, "Compare prices").click();

      const { request } = await page.engine.captureRequest({ purpose: "chat" });
      Assert.ok(
        JSON.stringify(request).includes("Compare prices"),
        "The suggestion is asked in a chat"
      );
    });

    it("runs a pending action only once", async () => {
      const pending = Promise.withResolvers();
      onTestFinished(() => pending.resolve());
      const createAITab = sandbox
        .stub(AIWindow, "createAITab")
        .returns(pending.promise);
      const aiWindow = await openSidebar(page.win);
      const { respond } = await page.engine.captureRequest({ purpose: "chat" });
      respond(
        JSON.stringify({
          actions: [{ type: "smart_page", label: "Make a packing list" }],
        })
      );
      await waitForSettledStarters(aiWindow);

      const chip = sidebarPrompt(aiWindow, "Make a packing list");
      chip.click();
      chip.click();

      Assert.equal(
        createAITab.callCount,
        1,
        "A second click keeps the pending Smart Page"
      );
    });
  });
});

/**
 * @param {AIWindowTestPage} page
 * @returns {number} How many engines were built for sidebar starters.
 */
function startersEngines(page) {
  return page.engine.createEngine
    .getCalls()
    .filter(call => call.args[0]?.purpose == "convo-starters-sidebar").length;
}

/**
 * Opens the sidebar, and closes it once the test ends.
 *
 * @param {ChromeWindow} win
 * @returns {Promise<Element>} The sidebar's ai-window.
 */
async function openSidebar(win) {
  await AIWindowUI.openSidebar(win);
  onTestFinished(() => AIWindowUI.closeSidebar(win));
  return AIWindowUI.waitForAiWindow(
    win.document.getElementById(AIWindowUI.BROWSER_ID)
  );
}

/**
 * @param {Element} aiWindow
 * @returns {Promise<object[]>} The sidebar's starters, once settled.
 */
function waitForSettledStarters(aiWindow) {
  return TestUtils.waitForCondition(
    () =>
      aiWindow.conversation.transientStarters?.length &&
      aiWindow.conversation.transientStarters,
    "The sidebar's starters settle"
  );
}

/**
 * @param {Element} aiWindow
 * @param {string} label
 * @returns {Element} The sidebar starter with the label.
 */
function sidebarPrompt(aiWindow, label) {
  return [
    ...aiWindow.shadowRoot
      .querySelector("smartwindow-prompts")
      .shadowRoot.querySelectorAll(".sw-prompt-button"),
  ].find(button => button.ariaLabel == label);
}
