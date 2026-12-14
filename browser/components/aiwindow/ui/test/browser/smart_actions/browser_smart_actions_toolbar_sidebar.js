/* Any copyright is dedicated to the Public Domain.
 * http://creativecommons.org/publicdomain/zero/1.0/ */

"use strict";

describe("Suggestions Bar and the sidebar", () => {
  const page = useFeaturesWindow();
  const sandbox = useSandbox();

  beforeEach(async () => {
    await loadInTab(page.tab, newPageUrl());
  });

  describe("while the bar shows", () => {
    usePrefs([customPrompt("Suggest {n} for {url}")]);
    const ANSWER = JSON.stringify({
      actions: [
        { type: "search", label: "cheaper grinders" },
        { type: "chat", label: "Compare prices" },
        { type: "chat", label: "Find reviews" },
        { type: "search", label: "espresso machines" },
        { type: "chat", label: "Explain the specs" },
      ],
    });

    /**
     * Opens the sidebar, answers the request it shares with the bar and waits
     * for both.
     *
     * @param {string} answer
     * @returns {Promise<{aiWindow: Element, request: object}>}
     */
    async function openAndAnswer(answer) {
      const aiWindow = await openSidebar(page.win);
      const { request, respond } = await page.engine.captureRequest({
        purpose: "chat",
      });
      respond(answer);
      await waitForSettledStarters(aiWindow);
      return { aiWindow, request };
    }

    it("moves the chats to the open sidebar", async () => {
      const sidebarRequests = startersEngines(page);

      const { aiWindow, request } = await openAndAnswer(ANSWER);

      Assert.ok(
        JSON.stringify(request).includes("Suggest 6 for"),
        "One request asks for the bar's 3 and the sidebar's 3"
      );
      Assert.deepEqual(
        aiWindow.conversation.transientStarters.map(({ text }) => text),
        ["Compare prices", "Find reviews", "Explain the specs"],
        "The sidebar shows the chats"
      );
      await waitForToolbar(
        page.win,
        () => suggestionLabels(page.win).length == 2,
        "Waiting for the bar's suggestions"
      );
      Assert.deepEqual(
        suggestionLabels(page.win),
        ["cheaper grinders", "espresso machines"],
        "The bar keeps the rest"
      );
      Assert.equal(
        startersEngines(page),
        sidebarRequests,
        "The sidebar doesn't ask for starters of its own"
      );
    });

    it("gives the chats back to the bar once the sidebar's chat starts", async () => {
      const { aiWindow } = await openAndAnswer(ANSWER);

      sidebarPrompt(aiWindow, "Compare prices").click();
      const { respond } = await page.engine.captureRequest({ purpose: "chat" });
      respond("Sure.");

      await waitForToolbar(
        page.win,
        () => suggestionLabels(page.win).includes("Compare prices"),
        "Waiting for the chats in the bar"
      );
      Assert.deepEqual(
        suggestionLabels(page.win),
        ["cheaper grinders", "Compare prices", "Find reviews"],
        "The bar shows the first ones again"
      );
    });

    it("gives the chats back to the bar when the sidebar closes", async () => {
      await openAndAnswer(ANSWER);

      AIWindowUI.closeSidebar(page.win);

      await waitForToolbar(
        page.win,
        () => suggestionLabels(page.win).includes("Compare prices"),
        "Waiting for the chats in the bar"
      );
      Assert.deepEqual(
        suggestionLabels(page.win),
        ["cheaper grinders", "Compare prices", "Find reviews"],
        "The bar shows the first ones again"
      );
    });

    it("shows all the bar's actions once the bar is hidden", async () => {
      const { aiWindow } = await openAndAnswer(ANSWER);

      await SpecialPowers.pushPrefEnv({
        set: [["browser.smartwindow.actionsToolbar.visible", false]],
      });
      onTestFinished(() => SpecialPowers.popPrefEnv());

      await TestUtils.waitForCondition(
        () => aiWindow.conversation.transientStarters?.length == 3,
        "Waiting for the sidebar to show the bar's actions"
      );
      Assert.deepEqual(
        aiWindow.conversation.transientStarters.map(({ text }) => text),
        ["cheaper grinders", "Compare prices", "Find reviews"],
        "The sidebar shows as many of them as the bar would"
      );
    });

    it("shows all the bar's actions when reopened after hiding the bar", async () => {
      // The bar answers before the sidebar opens, as when it asks on its own.
      const { respond } = await askForSuggestions(page);
      respond(ANSWER);
      await waitForToolbar(
        page.win,
        () => suggestionLabels(page.win).length == 3,
        "Waiting for the bar's suggestions"
      );
      const aiWindow = await openSidebar(page.win);
      await waitForSettledStarters(aiWindow);
      // As the Ask button does, keeping the chat.
      AIWindowUI.toggleSidebar(page.win);

      await SpecialPowers.pushPrefEnv({
        set: [["browser.smartwindow.actionsToolbar.visible", false]],
      });
      AIWindowUI.toggleSidebar(page.win);

      await TestUtils.waitForCondition(
        () => aiWindow.conversation.transientStarters?.length == 3,
        "Waiting for the sidebar to show the bar's actions"
      );
      Assert.deepEqual(
        aiWindow.conversation.transientStarters.map(({ text }) => text),
        ["cheaper grinders", "Compare prices", "Find reviews"],
        "The sidebar shows as many of them as the bar would"
      );
      AIWindowUI.toggleSidebar(page.win);
      await SpecialPowers.popPrefEnv();
    });

    it("doesn't ask again after the request fails", async () => {
      let notified = 0;
      const observer = () => notified++;
      Services.obs.addObserver(observer, "smartwindow-actions-changed");
      onTestFinished(() =>
        Services.obs.removeObserver(observer, "smartwindow-actions-changed")
      );
      const aiWindow = await openSidebar(page.win);
      const { reject } = await page.engine.captureRequest({ purpose: "chat" });

      reject(new Error("The model is unavailable"));

      await waitForSuggestButton(page.win, "suggestions-bar-suggest-error");
      await waitForSettledStarters(aiWindow);
      Assert.equal(
        notified,
        0,
        "The failure doesn't make the sidebar ask again"
      );
    });

    it("shows its own starters when the bar has none to spare", async () => {
      const { aiWindow } = await openAndAnswer(
        JSON.stringify({
          actions: [
            { type: "search", label: "cheaper grinders" },
            { type: "search", label: "espresso machines" },
          ],
        })
      );

      const starters = aiWindow.conversation.transientStarters;
      Assert.ok(
        starters.length && starters.every(({ type }) => type != "action"),
        "The sidebar shows its static starters"
      );
    });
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
