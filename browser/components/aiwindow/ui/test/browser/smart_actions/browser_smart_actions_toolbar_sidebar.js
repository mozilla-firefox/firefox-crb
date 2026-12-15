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
     * @param {string[]} [texts] - The expected starter labels in order.
     * @returns {Promise<{aiWindow: Element, request: object}>}
     */
    async function openAndAnswer(answer, texts) {
      const aiWindow = await openSidebar(page.win);
      const { request, respond } = await page.engine.captureRequest({
        purpose: "chat",
      });
      respond(answer);
      await waitForSettledStarters(aiWindow, texts);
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

    const CHATS_BEFORE_HIDE = ["Compare prices", "Find reviews"];
    const SEARCH_ON_BAR = "cheaper grinders";
    const STARTERS_AFTER_HIDE = [...CHATS_BEFORE_HIDE, SEARCH_ON_BAR];
    const HIDE_ANSWER = JSON.stringify({
      actions: [
        { type: "search", label: SEARCH_ON_BAR },
        ...CHATS_BEFORE_HIDE.map(label => ({ type: "chat", label })),
      ],
    });

    it("shows the bar's actions, chats first, once the bar is hidden", async () => {
      const { aiWindow } = await openAndAnswer(HIDE_ANSWER, CHATS_BEFORE_HIDE);

      await SpecialPowers.pushPrefEnv({
        set: [["browser.smartwindow.actionsToolbar.visible", false]],
      });

      try {
        const starters = await waitForSettledStarters(
          aiWindow,
          STARTERS_AFTER_HIDE
        );
        Assert.deepEqual(
          starters.map(({ text }) => text),
          STARTERS_AFTER_HIDE,
          "The sidebar adds the bar's search after the chats"
        );
      } finally {
        AIWindowUI.closeSidebar(page.win);
        await SpecialPowers.popPrefEnv();
      }
    });

    it("shows the bar's actions when reopened after hiding the bar", async () => {
      // The bar answers before the sidebar opens, as when it asks on its own.
      const { respond } = await askForSuggestions(page);
      respond(HIDE_ANSWER);
      await waitForToolbar(
        page.win,
        () => suggestionLabels(page.win).includes(SEARCH_ON_BAR),
        "Waiting for the bar's search"
      );
      const aiWindow = await openSidebar(page.win);
      await waitForSettledStarters(aiWindow, CHATS_BEFORE_HIDE);
      // As the Ask button does, keeping the chat.
      AIWindowUI.toggleSidebar(page.win);
      await waitForSidebarClosed(page.win);

      await SpecialPowers.pushPrefEnv({
        set: [["browser.smartwindow.actionsToolbar.visible", false]],
      });
      try {
        AIWindowUI.toggleSidebar(page.win);

        const starters = await waitForSettledStarters(
          aiWindow,
          STARTERS_AFTER_HIDE
        );
        Assert.deepEqual(
          starters.map(({ text }) => text),
          STARTERS_AFTER_HIDE,
          "The reopened sidebar adds the bar's search after the chats"
        );
      } finally {
        // Clear the tab's keepSidebarOpen state set when reopening.
        AIWindowUI.closeSidebar(page.win, "toggle");
        await SpecialPowers.popPrefEnv();
      }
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

    describe("without moving chats to the sidebar", () => {
      usePrefs([
        ["browser.smartwindow.actionsToolbar.moveChatsToSidebar", false],
      ]);

      it("keeps the bar's suggestions and shows its chats too", async () => {
        const { aiWindow } = await openAndAnswer(ANSWER);

        Assert.deepEqual(
          aiWindow.conversation.transientStarters.map(({ text }) => text),
          ["Compare prices", "Find reviews", "Explain the specs"],
          "The sidebar shows the chats, including the bar's"
        );
        await waitForToolbar(
          page.win,
          () => suggestionLabels(page.win).length == 3,
          "Waiting for the bar's suggestions"
        );
        Assert.deepEqual(
          suggestionLabels(page.win),
          ["cheaper grinders", "Compare prices", "Find reviews"],
          "The bar keeps its first suggestions"
        );
      });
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

  describe("with automatic suggestions", () => {
    usePrefs([[AUTO_SUGGEST_PREF, true]]);

    it("reuses the page's suggestions after switching to Classic and back", async () => {
      await respondWithSuggestion(page);
      const engines = page.engine.createEngine.callCount;

      AIWindow.toggleAIWindow(page.win, false);
      try {
        Assert.ok(!isToolbarShown(page.win), "Classic hides the bar");
      } finally {
        AIWindow.toggleAIWindow(page.win, true);
      }

      await waitForToolbar(
        page.win,
        () =>
          isToolbarShown(page.win) &&
          suggestionLabels(page.win).includes(SUGGESTION),
        "The cached suggestion returns"
      );
      Assert.equal(
        page.engine.createEngine.callCount,
        engines,
        "Reuses the answer"
      );
    });
  });

  describe("while an automatic request is waiting", () => {
    usePrefs([
      [AUTO_SUGGEST_PREF, true],
      ["browser.smartwindow.actionsToolbar.refreshDelayMs", 60_000],
      ["browser.smartwindow.actionsToolbar.visible", true],
      ["browser.smartwindow.actionsToolbar.sidebarStarters", false],
    ]);

    it("drops the pending request when suggestions are turned off", async () => {
      await loadInTab(page.tab, newPageUrl());
      await waitForSuggestButton(page.win, "suggestions-bar-suggest-loading");

      Services.prefs.setBoolPref(
        "browser.smartwindow.actionsToolbar.visible",
        false
      );
      await waitForToolbar(
        page.win,
        () => !isToolbarShown(page.win),
        "The bar is hidden"
      );
      Services.prefs.setBoolPref(AUTO_SUGGEST_PREF, false);
      Services.prefs.setBoolPref(
        "browser.smartwindow.actionsToolbar.visible",
        true
      );

      await waitForSuggestButton(page.win);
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
            {
              type: "watch",
              label: "Watch for a sale",
              detail: "The price drops",
            },
            { type: "search", label: "cheaper alternatives" },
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
            text: "Watch for a sale",
            type: "action",
            iconSrc: "chrome://browser/content/aiwindow/assets/agent-watch.svg",
          },
        ],
        "The sidebar shows up to 3 of the bar's 4 suggestions"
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

    it("shows chats before the bar's other actions", async () => {
      const aiWindow = await openSidebar(page.win);
      const { respond } = await page.engine.captureRequest({
        purpose: "chat",
      });
      respond(
        JSON.stringify({
          actions: [
            { type: "search", label: "cheaper alternatives" },
            { type: "chat", label: "Compare prices" },
            { type: "chat", label: "Find reviews" },
          ],
        })
      );

      const starters = await waitForSettledStarters(aiWindow);
      Assert.deepEqual(
        starters.map(({ text }) => text),
        ["Compare prices", "Find reviews", "cheaper alternatives"],
        "The chats come first"
      );
      Assert.ok(
        starters.every(({ iconSrc }) => iconSrc),
        "Each keeps its icon, since they aren't all chats"
      );
    });

    it("shows only chats without icons, like its own starters", async () => {
      const aiWindow = await openSidebar(page.win);
      const { respond } = await page.engine.captureRequest({
        purpose: "chat",
      });
      respond(chatActions("Compare prices", "Find reviews"));

      const starters = await waitForSettledStarters(aiWindow);
      Assert.deepEqual(
        starters.map(({ text, iconSrc }) => ({ text, iconSrc })),
        [
          { text: "Compare prices", iconSrc: undefined },
          { text: "Find reviews", iconSrc: undefined },
        ],
        "The chats have no icons"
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

  describe("from the sidebar's Suggestions submenu", () => {
    usePrefs({
      clear: [
        ["browser.smartwindow.actionsToolbar.visible"],
        ["browser.smartwindow.actionsToolbar.sidebarStarters"],
      ],
    });

    /**
     * @param {Element} aiWindow
     * @returns {Promise<ShadowRoot>} The sidebar menu, open on its
     *   Suggestions submenu.
     */
    async function openSuggestions(aiWindow) {
      const root = aiWindow.shadowRoot.querySelector(
        "smartwindow-history-menu"
      ).shadowRoot;
      const panel = root.querySelector("#history-menu");
      const shown = BrowserTestUtils.waitForEvent(panel, "shown");
      root.querySelector(".history-menu-button").click();
      await shown;
      (
        await TestUtils.waitForCondition(
          () =>
            root.querySelector(
              '[data-l10n-id="aiwindow-history-menu-suggestions"]'
            ),
          "Waiting for the Suggestions item"
        )
      ).click();
      await TestUtils.waitForCondition(
        () =>
          root.querySelector(
            '[data-l10n-id="aiwindow-history-menu-suggestions-never"]'
          ),
        "Waiting for the choices"
      );
      return root;
    }

    /**
     * @param {ShadowRoot} root
     * @returns {Array<[string, boolean]>} Each choice and whether it's checked.
     */
    function choices(root) {
      return [...root.querySelectorAll('panel-item[type="checkbox"]')].map(
        item => [item.dataset.l10nId, item.checked]
      );
    }

    describe("with automatic suggestions", () => {
      usePrefs([[AUTO_SUGGEST_PREF, true]]);

      it("reuses the page's suggestions after choosing Never and then Toolbar", async () => {
        const aiWindow = await openSidebar(page.win);
        const { respond } = await page.engine.captureRequest({
          purpose: "chat",
        });
        respond(chatActions("Compare prices"));
        await waitForSettledStarters(aiWindow, ["Compare prices"]);
        const engines = page.engine.createEngine.callCount;

        const root = await openSuggestions(aiWindow);
        root
          .querySelector(
            '[data-l10n-id="aiwindow-history-menu-suggestions-never"]'
          )
          .click();
        await waitForSettledStarters(aiWindow, []);
        const reopened = await openSuggestions(aiWindow);
        reopened
          .querySelector(
            '[data-l10n-id="aiwindow-history-menu-suggestions-toolbar"]'
          )
          .click();

        await waitForSettledStarters(aiWindow, ["Compare prices"]);
        Assert.equal(
          page.engine.createEngine.callCount,
          engines,
          "Reuses the answer"
        );
      });
    });

    it("leaves the sidebar without any starters once set to never", async () => {
      const aiWindow = await openSidebar(page.win);
      const { respond } = await page.engine.captureRequest({ purpose: "chat" });
      respond(chatActions("Compare prices"));
      await waitForSettledStarters(aiWindow, ["Compare prices"]);

      const root = await openSuggestions(aiWindow);
      Assert.deepEqual(
        choices(root),
        [
          ["aiwindow-history-menu-suggestions-toolbar", true],
          ["aiwindow-history-menu-suggestions-sidebar", false],
          ["aiwindow-history-menu-suggestions-never", false],
        ],
        "Suggestions show in the toolbar"
      );
      const enginesCreated = page.engine.createEngine.callCount;
      root
        .querySelector(
          '[data-l10n-id="aiwindow-history-menu-suggestions-never"]'
        )
        .click();

      await TestUtils.waitForCondition(
        () => aiWindow.conversation.transientStarters?.length === 0,
        "Waiting for the starters to go"
      );
      Assert.ok(
        !Services.prefs.getBoolPref(
          "browser.smartwindow.actionsToolbar.visible"
        ),
        "The bar is hidden"
      );
      await loadInTab(page.tab, newPageUrl());
      await TestUtils.waitForTick();
      Assert.deepEqual(
        aiWindow.conversation.transientStarters,
        [],
        "A new page brings no starters, not even the static ones"
      );
      Assert.equal(
        page.engine.createEngine.callCount,
        enginesCreated,
        "Never skips both shared suggestions and legacy sidebar starters"
      );

      Assert.deepEqual(
        choices(await openSuggestions(aiWindow)),
        [
          ["aiwindow-history-menu-suggestions-toolbar", false],
          ["aiwindow-history-menu-suggestions-sidebar", false],
          ["aiwindow-history-menu-suggestions-never", true],
        ],
        "Suggestions never show"
      );
      root
        .querySelector(
          '[data-l10n-id="aiwindow-history-menu-suggestions-sidebar"]'
        )
        .click();
      const restored = await page.engine.captureRequest({ purpose: "chat" });
      restored.respond(chatActions("Find reviews"));

      await TestUtils.waitForCondition(
        () => sidebarPrompt(aiWindow, "Find reviews"),
        "Choosing Sidebar shows starters for the current page"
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
 * @param {string[]} [texts] - The expected starter labels in order.
 * @returns {Promise<object[]>} The sidebar's starters, once settled.
 */
function waitForSettledStarters(aiWindow, texts) {
  return TestUtils.waitForCondition(
    () => {
      const starters = aiWindow.conversation.transientStarters;
      const matches = texts
        ? starters?.length == texts.length &&
          starters.every(({ text }, i) => text == texts[i])
        : starters?.length;
      return matches && starters;
    },
    texts
      ? `Waiting for sidebar starters ${texts.join(", ")}`
      : "The sidebar's starters settle"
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
