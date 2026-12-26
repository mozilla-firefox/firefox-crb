/* Any copyright is dedicated to the Public Domain.
 * http://creativecommons.org/publicdomain/zero/1.0/ */

"use strict";

const { AutoTabGroupingSuggestions } = ChromeUtils.importESModule(
  "moz-src:///browser/components/aiwindow/ui/modules/AutoTabGroupingSuggestions.sys.mjs"
);

describe("Smart actions toolbar telemetry", () => {
  const page = useFeaturesWindow();
  usePrefs({ clear: [[PROMPT_PREF]] });
  useTelemetry();

  it("records asking for suggestions and clicking one", async () => {
    // A tab of its own, so the chat goes away with it.
    await page.openTab(newPageUrl());
    await waitForSuggestButton(page.win);
    const { button } = await respondWithSuggestion(page);

    const shown = recorded("actionsToolbarShown");
    const suggest = shown.find(({ sources }) => sources == "suggest");
    Assert.deepEqual(
      suggest,
      {
        cached: "false",
        count: "1",
        ids: "smart-actions-suggest",
        page_kind: "none",
        page_reads: suggest.page_reads,
        same_page: "false",
        sources: "suggest",
        surface: "bar",
        types: "suggest",
      },
      "The button asking for suggestions is recorded"
    );
    const suggestion = shown.find(({ sources }) => sources == "model");
    Assert.equal(
      suggestion.ids,
      // SUBSTR(TO_HEX(SHA256(LOWER(TRIM(label)))), 1, 4) in BigQuery.
      "30f1",
      "A suggestion is recorded by the start of its label's SHA-256"
    );
    Assert.equal(suggestion.types, "chat", "The suggestion's type");
    Assert.equal(suggestion.cached, "false", "A new request's suggestion");
    Assert.equal(suggestion.same_page, "true", "It replaces the button");
    const [request] = recorded("actionsToolbarRequest");
    Assert.stringMatches(
      request.flow_id,
      /^[0-9a-f-]{36}$/,
      "The request has a flow id joining its engine_run"
    );
    Assert.deepEqual(
      request,
      {
        automatic: "false",
        duration_ms: request.duration_ms,
        flow_id: request.flow_id,
        page_kind: "none",
        prompt_version: "1.0",
        result: "suggested",
        suggestions: "1",
      },
      "The request is recorded"
    );
    Assert.equal(
      page.engine.createEngine.lastCall.args[0].flowId,
      request.flow_id,
      "The engine runs with the same flow id"
    );
    Assert.equal(
      suggestion.flow_id,
      request.flow_id,
      "The suggestion shown has its request's flow id"
    );

    EventUtils.synthesizeMouseAtCenter(button, {}, page.win);
    await page.engine.captureRequest({ purpose: "chat" });
    const recordedClicks = await TestUtils.waitForCondition(
      () =>
        recorded("actionsToolbarClick").length == 2 &&
        recorded("actionsToolbarClick"),
      "Waiting for the chat's click to be recorded"
    );
    const clicks = recordedClicks.map(({ shown_ms, ...click }) => {
      Assert.greaterOrEqual(Number(shown_ms), 0, "How long it showed");
      return click;
    });
    const chatId = Glean.smartWindow.chatSubmit.testGetValue().at(-1)
      .extra.chat_id;
    Assert.ok(chatId, "The chat has an id");
    Assert.deepEqual(
      clicks,
      [
        {
          count: "1",
          id: "smart-actions-suggest",
          // Clicked from script, like a keyboard does.
          input: "keyboard",
          page_kind: "none",
          position: "1",
          source: "suggest",
          surface: "bar",
          type: "suggest",
        },
        {
          chat_id: chatId,
          count: "1",
          flow_id: request.flow_id,
          id: suggestion.ids,
          input: "pointer",
          length: String(SUGGESTION.length),
          page_kind: "none",
          position: "1",
          repeated: "false",
          source: "model",
          surface: "bar",
          type: "chat",
        },
      ],
      "Both clicks are recorded, the chat's with the chat it started"
    );
  });

  it("records suggestions kept from an earlier view as cached", async () => {
    await loadInTab(page.tab, newPageUrl());
    await respondWithSuggestion(page);
    await page.openTab(newPageUrl());
    await waitForSuggestButton(page.win);

    await BrowserTestUtils.switchTab(page.win.gBrowser, page.tab);

    const shown = recorded("actionsToolbarShown").at(-1);
    Assert.deepEqual(
      shown,
      {
        cached: "true",
        count: "1",
        flow_id: recorded("actionsToolbarRequest")[0].flow_id,
        ids: "30f1",
        page_kind: "none",
        page_reads: shown.page_reads,
        same_page: "false",
        sources: "model",
        surface: "bar",
        types: "chat",
      },
      "The suggestion shown again is recorded as cached"
    );
  });

  it("records coming back from a tab without buttons as another view", async () => {
    await loadInTab(page.tab, newPageUrl());
    await waitForSuggestButton(page.win);
    await page.openTab("about:blank");
    await BrowserTestUtils.switchTab(page.win.gBrowser, page.tab);

    await respondWithSuggestion(page);

    Assert.deepEqual(
      // The pref change before the test can record the last test's page.
      recorded("actionsToolbarShown")
        .slice(-3)
        .map(shown => [shown.types, shown.same_page]),
      [
        ["suggest", "false"],
        ["suggest", "false"],
        ["chat", "true"],
      ],
      "Each view starts over, and the suggestion replaces the second's button"
    );
  });

  it("records the toolbar's settings when they change", async () => {
    await SpecialPowers.pushPrefEnv({
      set: [["browser.smartwindow.actionsToolbar.visible", false]],
    });
    Assert.equal(
      Glean.smartWindow.actionsToolbarVisible.testGetValue(),
      false,
      "Set to never show"
    );
    Assert.equal(
      Glean.smartWindow.actionsToolbarEnabled.testGetValue(),
      true,
      "Enabled"
    );
    Assert.equal(
      Glean.smartWindow.actionsToolbarAutoSuggest.testGetValue(),
      false,
      "Asks only for a click"
    );

    await SpecialPowers.popPrefEnv();
    Assert.equal(
      Glean.smartWindow.actionsToolbarVisible.testGetValue(),
      true,
      "Set to always show again"
    );
    Assert.deepEqual(
      recorded("actionsToolbarVisibility"),
      [
        { source: "other", visible: "false" },
        { source: "other", visible: "true" },
      ],
      "Changes outside the toolbar menu are recorded as other"
    );
  });

  it("records an action found on the device", async () => {
    // An address not read before.
    await loadInTab(page.tab, `${kindUrl("event")}&${crypto.randomUUID()}`);
    await waitForLocalActions(page.win, ["smart-actions-watch-event"]);

    Assert.deepEqual(
      recorded("actionsToolbarShown").at(-1),
      {
        cached: "false",
        count: "2",
        ids: "smart-actions-watch-event,smart-actions-suggest",
        page_kind: "event",
        page_reads: "1",
        same_page: "false",
        sources: "local,suggest",
        surface: "bar",
        types: "watch,suggest",
      },
      "The watch is recorded as found on the device"
    );

    await respondWithSuggestion(page);

    const [request] = recorded("actionsToolbarRequest");
    Assert.equal(request.page_kind, "event", "The kind the model got");
  });

  it("records that a page declared its product late", async () => {
    await loadInTab(
      page.tab,
      `${kindUrl("two-recipes")}&${crypto.randomUUID()}`
    );
    await readMetadata(page.tab);
    await waitForSuggestButton(page.win);

    await SpecialPowers.spawn(page.tab.linkedBrowser, [], () => {
      content.document.getElementById("declared").textContent = JSON.stringify({
        "@type": "Product",
        name: "Pan",
      });
    });

    await waitForLocalActions(page.win, ["smart-actions-watch-product"]);
    const shown = recorded("actionsToolbarShown").at(-1);
    Assert.stringContains(shown.types, "watch", "The product's watch showed");
    Assert.equal(shown.page_kind, "product", "The kind it declared");
    Assert.greater(Number(shown.page_reads), 1, "It took more than one read");
  });

  it("records why a request failed", async () => {
    await loadInTab(page.tab, newPageUrl());
    (await waitForSuggestButton(page.win)).click();
    const { reject } = await page.engine.captureRequest({ purpose: "chat" });
    reject(Object.assign(new Error("400 status code"), { status: 400 }));
    await waitForSuggestButton(page.win, "smart-actions-suggest-error");

    const request = recorded("actionsToolbarRequest").at(-1);
    Assert.equal(request.result, "error", "The request failed");
    Assert.equal(
      request.error_type,
      "server_rejected",
      "An HTTP error not worth retrying is recorded as rejected"
    );
  });

  it("records that Remote Settings had no prompt", async () => {
    _setRemoteClientForTesting({
      get: async () => MOCK_RS_RECORDS.filter(({ kind }) => kind != "module"),
    });
    onTestFinished(() =>
      _setRemoteClientForTesting({ get: async () => MOCK_RS_RECORDS })
    );
    await loadInTab(page.tab, newPageUrl());

    (await waitForSuggestButton(page.win)).click();

    await waitForSuggestButton(page.win, "smart-actions-suggest-error");
    const request = recorded("actionsToolbarRequest").at(-1);
    Assert.equal(request.result, "error", "The request failed");
    Assert.equal(
      request.error_type,
      "prompt_unavailable",
      "It's told apart from an error in Firefox"
    );
  });

  it("records how far a jump scrolled", async () => {
    await page.openTab(kindUrl("recipe"));
    await waitForLocalActions(page.win, ["smart-actions-jump-recipe"]);

    clickAction(page.win, "smart-actions-jump-recipe");

    const click = await TestUtils.waitForCondition(
      () => recorded("actionsToolbarClick").find(({ type }) => type == "jump"),
      "Waiting for the jump's click to be recorded"
    );
    Assert.greater(
      Number(click.scroll_px),
      1000,
      "Scrolled past the page's spacer to its steps"
    );
    Assert.equal(click.scroll_percent, "100", "Ends at the bottom");
  });

  it("doesn't jump once the user switches tabs", async () => {
    const other = await page.openTab(OTHER_URL);
    await BrowserTestUtils.switchTab(page.win.gBrowser, page.tab);
    await loadInTab(page.tab, kindUrl("recipe"));
    await waitForLocalActions(page.win, ["smart-actions-jump-recipe"]);
    const load = sinon.spy(page.tab.linkedBrowser, "loadURI");
    onTestFinished(() => load.restore());

    clickAction(page.win, "smart-actions-jump-recipe");
    // Before the page answers that it's ready to measure the scroll.
    page.win.gBrowser.selectedTab = other;

    const click = await TestUtils.waitForCondition(
      () => recorded("actionsToolbarClick").find(({ type }) => type == "jump"),
      "Waiting for the jump's click to be recorded"
    );
    Assert.ok(load.notCalled, "Leaves the first tab on its page");
    Assert.ok(!("scroll_px" in click), "Doesn't count as a section not found");
  });

  it("records how many pages back the search results were", async () => {
    // A tab of its own, since the others' history has other pages.
    const tab = await page.openTab(
      "https://example.org/aiwindow-test-serp/?q=chili"
    );
    await loadInTab(tab, kindUrl("recipe"));
    await loadInTab(tab, kindUrl("event"));
    await waitForLocalActions(page.win, ["smart-actions-back-to-results"]);

    clickAction(page.win, "smart-actions-back-to-results");

    Assert.equal(
      recorded("actionsToolbarClick").at(-1).pages_back,
      "2",
      "Went back two pages"
    );
  });

  describe("comparing tabs", () => {
    const sandbox = useSandbox();

    it("records how many tabs it compares", async () => {
      sandbox.stub(AIWindow, "createAITab").resolves();
      await page.openTab(kindUrl("recipe"));
      await page.openTab(kindUrl("recipe-without-anchors"));
      await waitForLocalActions(page.win, [
        ["smart-actions-compare", { count: 2 }],
      ]);

      clickAction(page.win, "smart-actions-compare");

      Assert.equal(
        recorded("actionsToolbarClick").at(-1).tab_count,
        "2",
        "Compares both recipes"
      );
    });
  });

  describe("grouping tabs", () => {
    usePrefs([
      ["browser.smartwindow.autoTabGrouping.enabled", true],
      ["browser.smartwindow.autoTabGrouping.minTabsPerGroup", 2],
    ]);
    const sandbox = useSandbox();

    it("records how many tabs it groups", async () => {
      sandbox.stub(AutoTabGroupingSuggestions, "nameGroup").resolves("Recipes");
      await loadInTab(page.tab, kindUrl("recipe"));
      const tab = await page.openTab(kindUrl("recipe-without-anchors"));
      await waitForLocalActions(page.win, ["smart-actions-group-recipes"]);

      clickAction(page.win, "smart-actions-group-recipes");

      const group = await TestUtils.waitForCondition(
        () => tab.group,
        "Waiting for the tabs to be grouped"
      );
      onTestFinished(() => group.isConnected && group.ungroupTabs());
      const click = recorded("actionsToolbarClick").at(-1);
      Assert.equal(click.type, "group", "The click is recorded");
      Assert.equal(click.tab_count, "2", "Groups both recipes");
    });
  });

  it("records where a search opened", async () => {
    await page.openTab(newPageUrl());
    const { respond } = await askForSuggestions(page);
    respond(JSON.stringify({ actions: [{ type: "search", label: "chili" }] }));
    const button = await waitForToolbar(
      page.win,
      () => suggestionButtons(page.win).find(({ label }) => label == "chili"),
      "Waiting for the search"
    );
    const opened = BrowserTestUtils.waitForNewTab(page.win.gBrowser);

    button.click();

    BrowserTestUtils.removeTab(await opened);
    const click = await TestUtils.waitForCondition(
      () =>
        recorded("actionsToolbarClick").find(({ type }) => type == "search"),
      "Waiting for the search's click to be recorded"
    );
    Assert.equal(click.where, "tab", "Opens in a new tab");
  });

  describe("with chats kept in the bar", () => {
    usePrefs([
      ["browser.smartwindow.actionsToolbar.moveChatsToSidebar", false],
    ]);

    it("records asking the same chat again as repeated", async () => {
      await page.openTab(newPageUrl());
      const { button } = await respondWithSuggestion(page);
      button.click();
      await page.engine.captureRequest({ purpose: "chat" });
      await TestUtils.waitForCondition(
        () =>
          recorded("actionsToolbarClick").some(({ type }) => type == "chat"),
        "Waiting for the first chat's click"
      );

      button.click();

      const chats = await TestUtils.waitForCondition(() => {
        const found = recorded("actionsToolbarClick").filter(
          ({ type }) => type == "chat"
        );
        return found.length == 2 && found;
      }, "Waiting for the second chat's click");
      Assert.deepEqual(
        chats.map(({ repeated }) => repeated),
        ["false", "true"],
        "The second click scrolls back to the question"
      );
    });
  });

  describe("with its menu", () => {
    usePrefs({
      clear: [["browser.smartwindow.actionsToolbar.disabledActions"]],
      set: [["browser.smartwindow.actionsToolbar.experimental", true]],
    });

    it("records opening it and choosing its items", async () => {
      await loadInTab(page.tab, newPageUrl());
      const suggest = await waitForSuggestButton(page.win);
      const { document } = page.win;
      const menu = document.getElementById("smart-actions-toolbar-menu");
      let shown = BrowserTestUtils.waitForPopupEvent(menu, "shown");
      EventUtils.synthesizeMouseAtCenter(
        document.getElementById("smart-actions-toolbar-options"),
        {},
        page.win
      );
      await shown;
      const customize = menu.querySelector(
        '[data-l10n-id="smart-actions-customize"]'
      );
      shown = BrowserTestUtils.waitForPopupEvent(customize.menupopup, "shown");
      customize.openMenu(true);
      await shown;
      let hidden = BrowserTestUtils.waitForPopupEvent(menu, "hidden");
      customize.menupopup.activateItem(
        customize.menupopup.querySelector(
          '[data-l10n-id="smart-actions-customize-watch"]'
        )
      );
      await hidden;

      shown = BrowserTestUtils.waitForPopupEvent(menu, "shown");
      EventUtils.synthesizeMouseAtCenter(
        suggest,
        { type: "contextmenu" },
        page.win
      );
      await shown;
      hidden = BrowserTestUtils.waitForPopupEvent(menu, "hidden");
      menu.activateItem(
        menu.querySelector('[data-l10n-id="smart-actions-experimental"]')
      );
      await hidden;

      Assert.deepEqual(
        recorded("actionsToolbarMenuShown"),
        [
          { button: "none", experimental: "true", menu: "options_button" },
          { button: "suggest", experimental: "true", menu: "context" },
        ],
        "Each opening is recorded with the button it was opened on"
      );
      Assert.deepEqual(
        recorded("actionsToolbarMenuCommand"),
        [
          {
            checked: "false",
            id: "smart-actions-customize-watch",
            menu: "options_button",
          },
          {
            checked: "false",
            id: "smart-actions-experimental",
            menu: "context",
          },
        ],
        "Each item is recorded with its new state"
      );
      Assert.deepEqual(
        Glean.smartWindow.actionsToolbarDisabledActions.testGetValue(),
        ["watch"],
        "The turned-off action type is recorded"
      );
    });
  });

  describe("while suggestions are paused", () => {
    usePrefs([
      [
        "browser.smartwindow.conversationStarters.blockedUntil",
        Math.ceil(Date.now() / 1000) + 3600,
      ],
    ]);

    it("doesn't record clicking the paused button", async () => {
      await loadInTab(page.tab, newPageUrl());
      const paused = await waitForSuggestButton(
        page.win,
        "smart-actions-suggest-paused"
      );

      paused.click();

      Assert.deepEqual(
        recorded("actionsToolbarClick"),
        [],
        "A click that does nothing isn't recorded"
      );
    });
  });

  describe("when set to ask on its own", () => {
    usePrefs([
      [AUTO_SUGGEST_PREF, true],
      ["browser.smartwindow.actionsToolbar.refreshDelayMs", 0],
    ]);

    it("records not asking about a page that looks sensitive", async () => {
      await loadInTab(page.tab, `${PAGE_URL}?diagnosis-${++pageCount}`);

      const [request] = await TestUtils.waitForCondition(
        () =>
          recorded("actionsToolbarRequest").length &&
          recorded("actionsToolbarRequest"),
        "Waiting for the request to be recorded"
      );
      Assert.deepEqual(
        request,
        {
          automatic: "true",
          duration_ms: "0",
          page_kind: "none",
          prompt_version: "",
          result: "skipped",
          skip_reason: "sensitive",
          suggestions: "0",
        },
        "The skipped request is recorded"
      );
    });
  });
});
