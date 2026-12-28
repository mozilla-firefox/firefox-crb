/* Any copyright is dedicated to the Public Domain.
 * http://creativecommons.org/publicdomain/zero/1.0/ */

"use strict";

const { AutoTabGroupingSuggestions } = ChromeUtils.importESModule(
  "moz-src:///browser/components/aiwindow/ui/modules/AutoTabGroupingSuggestions.sys.mjs"
);

const { SmartActionsToolbar } = ChromeUtils.importESModule(
  "moz-src:///browser/components/aiwindow/ui/modules/SmartActionsToolbar.sys.mjs"
);

describe("Smart actions toolbar telemetry", () => {
  const page = useFeaturesWindow();
  usePrefs({ clear: [[PROMPT_PREF]] });
  useTelemetry();

  it("records asking for suggestions and clicking one", async () => {
    // A tab of its own, so the chat goes away with it.
    await page.openTab(newPageUrl());
    await waitForSuggestButton(page.win);
    await waitForShown("suggest");
    const { button } = await respondWithSuggestion(page);

    await waitForShown("chat");
    const shown = recorded("actionsToolbarShown");
    const suggest = shown.find(({ sources }) => sources == "suggest");
    Assert.deepEqual(
      suggest,
      {
        cached: "false",
        count: "1",
        cut_off: "0",
        ids: "smart-actions-suggest",
        page_kind: "none",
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
    Assert.equal(suggestion.cut_off, "0", "Its label fits");
    Assert.equal(
      suggestion.lengths,
      String(SUGGESTION.length),
      "How long its label is"
    );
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
        answered: "1",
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
    await waitForShown("suggest");

    await BrowserTestUtils.switchTab(page.win.gBrowser, page.tab);

    const shown = await waitForShown("chat");
    Assert.deepEqual(
      shown,
      {
        cached: "true",
        count: "1",
        cut_off: "0",
        flow_id: recorded("actionsToolbarRequest")[0].flow_id,
        ids: "30f1",
        lengths: String(SUGGESTION.length),
        page_kind: "none",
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
    await waitForShown("suggest");
    await page.openTab("about:blank");
    await BrowserTestUtils.switchTab(page.win.gBrowser, page.tab);

    await respondWithSuggestion(page);
    await waitForShown("chat");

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
    const { smartWindow } = Glean;
    const { experimental, visible } = smartWindow.actionsToolbarSettings;
    await SpecialPowers.pushPrefEnv({
      set: [
        ["browser.smartwindow.actionsToolbar.blockedActions", "watch"],
        ["browser.smartwindow.actionsToolbar.blockedKinds", "live"],
        ["browser.smartwindow.actionsToolbar.experimental", true],
        ["browser.smartwindow.actionsToolbar.modelTypes", "chat,search"],
        ["browser.smartwindow.actionsToolbar.visible", false],
      ],
    });
    Assert.equal(experimental.testGetValue(), true, "Experimental");
    Assert.equal(visible.testGetValue(), false, "Set to never show");
    Assert.deepEqual(
      [
        smartWindow.actionsToolbarBlockedActions.testGetValue(),
        smartWindow.actionsToolbarBlockedKinds.testGetValue(),
        smartWindow.actionsToolbarModelTypes.testGetValue(),
      ],
      [["watch"], ["live"], ["chat", "search"]],
      "What a rollout turned off and lets the model suggest"
    );

    await SpecialPowers.popPrefEnv();
    Assert.equal(visible.testGetValue(), true, "Set to always show again");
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
      await waitForShown("watch,suggest"),
      {
        cached: "false",
        count: "2",
        cut_off: "0",
        ids: "smart-actions-watch-event,smart-actions-suggest",
        page_kind: "event",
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

  it("records how many labels don't fit, and how long they are", async () => {
    await loadInTab(page.tab, newPageUrl());
    await waitForSuggestButton(page.win);
    const { respond } = await askForSuggestions(page);
    const label = "lasagna ".repeat(12).trim();
    respond(
      JSON.stringify({
        actions: Array.from({ length: 3 }, (_, i) => ({
          type: "search",
          label: `${label} ${i}`,
        })),
      })
    );

    const shown = await waitForShown("search,search,search");
    Assert.equal(shown.cut_off, "3", "None shows its whole label");
    Assert.equal(
      shown.lengths,
      Array(3)
        .fill(label.length + 2)
        .join(),
      "Every label's length"
    );
  });

  it("counts labels without any room as not fitting", async () => {
    const toolbar = page.win.document.getElementById(TOOLBAR_ID);
    toolbar.style.maxWidth = "60px";
    onTestFinished(() => toolbar.style.removeProperty("max-width"));
    await loadInTab(page.tab, newPageUrl());
    const { respond } = await askForSuggestions(page);

    respond(chatActions("One", "Two", "Three"));

    const shown = await waitForShown("chat,chat,chat");
    Assert.equal(shown.cut_off, "3", "None shows its label");
  });

  describe("while the bar waits to be laid out", () => {
    const sandbox = useSandbox();

    it("records a click after its button, without measuring what replaced it", async () => {
      await loadInTab(page.tab, newPageUrl());
      await respondWithSuggestion(page);
      await waitForShown("chat");
      const other = await page.openTab(newPageUrl());
      await waitForSuggestButton(page.win);
      await waitForShown("suggest");
      Services.fog.testResetFOG();
      const flushed = Promise.withResolvers();
      sandbox
        .stub(page.win, "promiseDocumentFlushed")
        .callsFake(async callback => {
          await flushed.promise;
          return callback();
        });

      await BrowserTestUtils.switchTab(page.win.gBrowser, page.tab);
      const button = await waitForToolbar(
        page.win,
        () =>
          suggestionButtons(page.win).find(({ label }) => label == SUGGESTION),
        "Waiting for the suggestion"
      );
      button.click();
      page.win.gBrowser.selectedTab = other;
      await waitForToolbar(
        page.win,
        () => !suggestionLabels(page.win).includes(SUGGESTION),
        "Waiting for the other tab's button to replace it"
      );
      Assert.deepEqual(recorded("actionsToolbarClick"), [], "Not before it");
      flushed.resolve();

      await TestUtils.waitForCondition(
        () => recorded("actionsToolbarClick").length,
        "Waiting for the click to be recorded"
      );
      const [shown] = recorded("actionsToolbarShown");
      Assert.equal(shown.types, "chat", "The button is recorded first");
      Assert.ok(!("cut_off" in shown), "Another button isn't measured for it");
    });
  });

  it("records the kind of a page that declares it late", async () => {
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

    const shown = await TestUtils.waitForCondition(
      () =>
        recorded("actionsToolbarShown").find(({ types }) =>
          types.includes("watch")
        ),
      "Waiting for the product's watch to be recorded"
    );
    Assert.equal(shown.page_kind, "product", "The kind it declared");
  });

  it("records why a request failed", async () => {
    await loadInTab(page.tab, newPageUrl());
    (await waitForSuggestButton(page.win)).click();
    const { reject } = await page.engine.captureRequest({ purpose: "chat" });
    reject(
      Object.assign(new Error("400 status code"), {
        fileName: "file:///home/user/script.js",
        status: 400,
      })
    );
    await waitForSuggestButton(page.win, "smart-actions-suggest-error");

    const request = recorded("actionsToolbarRequest").at(-1);
    Assert.equal(request.result, "error", "The request failed");
    Assert.equal(
      request.error_type,
      "server_rejected",
      "An HTTP error not worth retrying is recorded as rejected"
    );
    Assert.equal(request.error, "Error", "The error's name is recorded");
    Assert.equal(request.failed_step, "model", "It got to asking the model");
    Assert.ok(!("filename" in request), "Only Firefox's files are recorded");
    Assert.ok(!("lineno" in request), "Nor a line without its file");
  });

  it("records the step a request failed at before asking the model", async () => {
    await loadInTab(page.tab, newPageUrl());
    const askButton = await waitForSuggestButton(page.win);
    const error = new TypeError("Can't read the token");
    page.engine.getToken.rejects(error);

    askButton.click();

    await waitForSuggestButton(page.win, "smart-actions-suggest-error");
    const request = recorded("actionsToolbarRequest").at(-1);
    Assert.equal(request.error, "TypeError", "The error's name is recorded");
    Assert.equal(
      request.error_type,
      "firefox_internal",
      "The model didn't cause it"
    );
    Assert.equal(request.failed_step, "token", "It never asked the model");
    Assert.equal(request.filename, error.fileName, "The file it came from");
    Assert.equal(request.lineno, String(error.lineNumber), "The line in it");
  });

  it("records where an error of the platform's came from", async () => {
    await loadInTab(page.tab, newPageUrl());
    const askButton = await waitForSuggestButton(page.win);
    const error = new DOMException("The page closed", "AbortError");
    page.engine.getToken.rejects(error);

    askButton.click();

    await waitForSuggestButton(page.win, "smart-actions-suggest-error");
    const request = recorded("actionsToolbarRequest").at(-1);
    Assert.equal(request.error, "AbortError", "The error's name is recorded");
    Assert.equal(request.filename, error.filename, "The file it came from");
    Assert.equal(request.lineno, String(error.lineNumber), "The line in it");
  });

  it("records how many suggestions the model gave, with the ones left out", async () => {
    await loadInTab(page.tab, newPageUrl());
    const { respond } = await askForSuggestions(page);

    respond(
      JSON.stringify({
        actions: [
          { type: "chat", label: SUGGESTION },
          { type: "chat", label: " " },
          { type: "dance", label: "Dance to the page" },
        ],
      })
    );

    const { answered, suggestions } = await TestUtils.waitForCondition(
      () => recorded("actionsToolbarRequest").at(-1),
      "Waiting for the request to be recorded"
    );
    Assert.deepEqual(
      { answered, suggestions },
      { answered: "3", suggestions: "1" },
      "Two of the three couldn't be used"
    );
  });

  it("tells an answer it couldn't read from one without suggestions", async () => {
    const answers = [];
    for (const answer of ["I can't help with that.", chatActions()]) {
      await loadInTab(page.tab, newPageUrl());
      const { respond } = await askForSuggestions(page);
      const count = recorded("actionsToolbarRequest").length;

      respond(answer);

      await TestUtils.waitForCondition(
        () => recorded("actionsToolbarRequest").length > count,
        "Waiting for the request to be recorded"
      );
      const { answered, result } = recorded("actionsToolbarRequest").at(-1);
      answers.push({ answered, result });
    }
    Assert.deepEqual(
      answers,
      [
        { answered: undefined, result: "empty" },
        { answered: "0", result: "empty" },
      ],
      "Only the one that was read says how many it had"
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

    const click = await waitForClick("back_to_results");
    Assert.equal(click.pages_back, "2", "Went back two pages");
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

      const click = await waitForClick("smart_page");
      Assert.equal(click.tab_count, "2", "Compares both recipes");
      Assert.deepEqual(recorded("actionsToolbarClickFailed"), [], "It worked");
    });
  });

  describe("grouping tabs", () => {
    usePrefs([
      ["browser.smartwindow.autoTabGrouping.enabled", true],
      ["browser.smartwindow.autoTabGrouping.minTabsPerGroup", 2],
    ]);
    const sandbox = useSandbox();

    it("records the group it makes, without waiting for its name", async () => {
      const named = Promise.withResolvers();
      sandbox
        .stub(AutoTabGroupingSuggestions, "nameGroup")
        .returns(named.promise);
      await loadInTab(page.tab, kindUrl("recipe"));
      const tab = await page.openTab(kindUrl("recipe-without-anchors"));
      await waitForLocalActions(page.win, ["smart-actions-group-recipes"]);
      // As if a third tab closed since the button was drawn.
      page.win.document.querySelector(
        `#${TOOLBAR_ID} moz-button[data-l10n-id="smart-actions-group-recipes"]`
      ).smartAction.telemetry.tab_count = 3;

      clickAction(page.win, "smart-actions-group-recipes");

      const group = await TestUtils.waitForCondition(
        () => tab.group,
        "Waiting for the tabs to be grouped"
      );
      onTestFinished(() => group.isConnected && group.ungroupTabs());
      const click = await waitForClick("group");
      Assert.equal(
        click.tab_count,
        "2",
        "Not how many there were when it drew"
      );
      Assert.equal(click.group_id, group.id, "As in the group's own events");
      Assert.equal(group.label, "", "The model hasn't answered yet");

      named.resolve("Recipes");
      await TestUtils.waitForCondition(
        () => group.label == "Recipes",
        "Waiting for the model's name"
      );
    });

    it("records that grouping them failed, apart from the click", async () => {
      const error = new TypeError("Can't group");
      sandbox.stub(page.win.gBrowser, "addTabGroup").throws(error);
      await loadInTab(page.tab, kindUrl("recipe"));
      await page.openTab(kindUrl("recipe-without-anchors"));
      await waitForLocalActions(page.win, ["smart-actions-group-recipes"]);

      clickAction(page.win, "smart-actions-group-recipes");

      const click = await waitForClick("group");
      Assert.ok(!("group_id" in click), "It made none");
      const [failure] = await TestUtils.waitForCondition(() => {
        const failures = recorded("actionsToolbarClickFailed");
        return failures.length && failures;
      }, "Waiting for the failure to be recorded");
      Assert.deepEqual(
        failure,
        {
          error: "TypeError",
          filename: error.fileName,
          lineno: String(error.lineNumber),
          source: "local",
          surface: "bar",
          type: "group",
        },
        "What failed, and where it came from"
      );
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

    it("asks about a page only once it takes the place of a check for bots", async () => {
      await loadInTab(
        page.tab,
        `${kindUrl("live")}&check=${crypto.randomUUID()}`
      );
      await TestUtils.waitForCondition(
        () =>
          page.tab.linkedBrowser.currentURI.spec.endsWith("&checking") &&
          SmartActionsToolbar.debugDetails(page.win).request?.skipped,
        "Waiting for the check to be skipped at the address it changes to"
      );
      Assert.deepEqual(
        [
          ...new Set(
            recorded("actionsToolbarRequest").map(
              ({ skip_reason }) => skip_reason
            )
          ),
        ],
        ["error_page"],
        "It never asks about the check"
      );

      const loaded = BrowserTestUtils.browserLoaded(page.tab.linkedBrowser);
      SpecialPowers.spawn(page.tab.linkedBrowser, [], () => {
        content.location.reload();
      });
      await loaded;

      const { respond } = await page.engine.captureRequest({ purpose: "chat" });
      respond(chatActions(SUGGESTION));
      await waitForToolbar(
        page.win,
        () => suggestionLabels(page.win).includes(SUGGESTION),
        "Waiting for the page's own suggestion"
      );
    });

    it("asks about a page the site shows without loading it after an error", async () => {
      await loadInTab(
        page.tab,
        `${kindUrl("live")}&check=${crypto.randomUUID()}`
      );
      await TestUtils.waitForCondition(
        () => recorded("actionsToolbarRequest").length,
        "Waiting for the error page to be skipped"
      );

      await SpecialPowers.spawn(page.tab.linkedBrowser, [], () => {
        content.history.pushState(null, "", `/${content.crypto.randomUUID()}`);
      });

      const { respond } = await page.engine.captureRequest({ purpose: "chat" });
      respond(chatActions(SUGGESTION));
      await waitForToolbar(
        page.win,
        () => suggestionLabels(page.win).includes(SUGGESTION),
        "Waiting for the page's suggestion"
      );
    });
  });
});
