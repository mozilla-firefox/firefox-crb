/* Any copyright is dedicated to the Public Domain.
 * http://creativecommons.org/publicdomain/zero/1.0/ */

"use strict";

/**
 * @param {string} name - The smart_window event, like actionsToolbarShown.
 * @returns {object[]} Its recorded extras.
 */
function recorded(name) {
  return (
    Glean.smartWindow[name].testGetValue()?.map(({ extra }) => extra) ?? []
  );
}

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
    Assert.deepEqual(
      shown.find(({ sources }) => sources == "suggest"),
      {
        cached: "false",
        count: "1",
        ids: "suggestions-bar-suggest",
        page_kind: "none",
        sources: "suggest",
        types: "suggest",
      },
      "The button asking for suggestions is recorded by its Fluent id"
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

    button.click();
    await page.engine.captureRequest({ purpose: "chat" });
    const clicks = await TestUtils.waitForCondition(
      () =>
        recorded("actionsToolbarClick").length == 2 &&
        recorded("actionsToolbarClick"),
      "Waiting for the chat's click to be recorded"
    );
    const chatId = Glean.smartWindow.chatSubmit.testGetValue().at(-1)
      .extra.chat_id;
    Assert.ok(chatId, "The chat has an id");
    Assert.deepEqual(
      clicks,
      [
        {
          count: "1",
          id: "suggestions-bar-suggest",
          page_kind: "none",
          position: "1",
          source: "suggest",
          type: "suggest",
        },
        {
          chat_id: chatId,
          count: "1",
          id: suggestion.ids,
          page_kind: "none",
          position: "1",
          source: "model",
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

    Assert.deepEqual(
      recorded("actionsToolbarShown").at(-1),
      {
        cached: "true",
        count: "1",
        ids: "30f1",
        page_kind: "none",
        sources: "model",
        types: "chat",
      },
      "The suggestion shown again is recorded as cached"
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

  it("records a local action by its Fluent id", async () => {
    await loadInTab(page.tab, kindUrl("event"));
    await waitForLocalActions(page.win, ["suggestions-bar-watch-event"]);

    Assert.deepEqual(
      recorded("actionsToolbarShown").at(-1),
      {
        cached: "false",
        count: "2",
        ids: "suggestions-bar-watch-event,suggestions-bar-suggest",
        page_kind: "event",
        sources: "local,suggest",
        types: "watch,suggest",
      },
      "The watch is recorded as found on the device"
    );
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
