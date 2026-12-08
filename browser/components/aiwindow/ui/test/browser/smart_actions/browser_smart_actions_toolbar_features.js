/* Any copyright is dedicated to the Public Domain.
 * http://creativecommons.org/publicdomain/zero/1.0/ */

"use strict";

const { MonitorPanel } = ChromeUtils.importESModule(
  "moz-src:///browser/components/aiwindow/ui/modules/MonitorPanel.sys.mjs"
);

let win;
let tab;
let mockEngine;

add_setup(async function () {
  ({ win, tab } = await openFeaturesWindow());
});

describe("Smart actions toolbar suggested features", () => {
  const FEATURES_PROMPT =
    "{#can_watch}watch{/can_watch} {#can_smart_page}smart_page{/can_smart_page}";
  let sandbox;
  // A tab of its own, without a search to go back to.
  let pageTab;

  beforeEach(async () => {
    sandbox = sinon.createSandbox();
    mockEngine = new MockEngineManager();
    await SpecialPowers.pushPrefEnv({ set: [[PROMPT_PREF, FEATURES_PROMPT]] });
    pageTab = await BrowserTestUtils.openNewForegroundTab(win.gBrowser);
  });

  afterEach(async () => {
    sandbox.restore();
    BrowserTestUtils.removeTab(pageTab, { skipSessionStore: true });
    await SpecialPowers.popPrefEnv();
    await mockEngine.cleanupMocks();
  });

  describe("with a prompt reading the page's metadata", () => {
    beforeEach(async () => {
      await SpecialPowers.pushPrefEnv({
        set: [[PROMPT_PREF, "Declares:\n{page_metadata|40}"]],
      });
    });

    afterEach(async () => {
      await SpecialPowers.popPrefEnv();
    });

    it("tells the model what the page declares", async () => {
      await loadInTab(pageTab, kindUrl("recipe"));

      const { content } = await askForSuggestions(win, mockEngine);

      Assert.equal(
        content,
        `Declares:\n${JSON.stringify({
          "@context": "https://schema.org",
          "@type": "Recipe",
        }).slice(0, 40)}`,
        "Has the page's JSON-LD, within the limit"
      );
    });
  });

  it("tells the model it can suggest watching and Smart Pages", async () => {
    await loadInTab(pageTab, newPageUrl());

    const content = await askModel([]);

    Assert.equal(content, "watch smart_page", "Offers both features");
  });

  it("watches for what the model suggests", async () => {
    const showCreateForm = sandbox.stub(MonitorPanel, "showCreateForm");
    await loadInTab(pageTab, newPageUrl());
    await askModel([
      {
        type: "watch",
        label: "Watch for new chapters",
        detail: "A new chapter is posted",
      },
    ]);

    clickSuggestion("Watch for new chapters");

    Assert.deepEqual(
      showCreateForm.firstCall?.args,
      [win, { condition: "A new chapter is posted" }],
      "Fills in the condition the model wrote"
    );
  });

  it("makes the Smart Page the model suggests from this page", async () => {
    const submit = sandbox.stub(AIWindowUI, "submitToNewSidebarChat");
    const url = newPageUrl();
    await loadInTab(pageTab, url);
    await askModel([{ type: "smart_page", label: "Make a packing list" }]);

    clickSuggestion("Make a packing list");

    await TestUtils.waitForCondition(
      () => submit.calledOnce,
      "Waiting for the sidebar chat"
    );
    Assert.equal(
      submit.firstCall.args[1].text,
      `${await win.document.l10n.formatValue("ai-tab-create-page-prompt", {
        tabCount: 1,
      })}\n${url}\nMake a packing list`,
      "Asks for a Smart Page from this page, focused on the label"
    );
  });

  it("leaves watching to the toolbar when it already offers it", async () => {
    await loadInTab(pageTab, kindUrl("product"));
    await waitForLocalActions(win, [
      ["smart-actions-watch-price", { price: "$129" }],
    ]);

    const content = await askModel([
      { type: "watch", label: "Watch for a sale", detail: "It goes on sale" },
      { type: "chat", label: "Is it worth it?" },
    ]);

    Assert.equal(content, " smart_page", "Doesn't offer watching");
    Assert.deepEqual(
      toolbarLabels(win).slice(1),
      ["Is it worth it?"],
      "Drops the model's watch suggestion"
    );
  });

  it("drops the model's jump to where the toolbar jumps", async () => {
    await loadInTab(pageTab, kindUrl("recipe"));
    await waitForLocalActions(win, [
      "smart-actions-smart-page-recipe",
      "smart-actions-jump-recipe",
    ]);

    await askModel([
      { type: "jump", label: "Jump to the steps", detail: "#steps" },
      {
        type: "jump",
        label: "Jump to the beans",
        detail: "2 cups dried pinto beans",
      },
    ]);

    Assert.deepEqual(
      toolbarLabels(win).slice(2),
      ["Jump to the beans"],
      "Keeps only the model's jump to somewhere else"
    );
  });

  describe("with Smart Pages off", () => {
    beforeEach(async () => {
      await SpecialPowers.pushPrefEnv({
        set: [["browser.smartwindow.aitab.enabled", false]],
      });
    });

    afterEach(async () => {
      await SpecialPowers.popPrefEnv();
    });

    it("doesn't suggest Smart Pages when they are off", async () => {
      await loadInTab(pageTab, newPageUrl());

      const content = await askModel([
        { type: "smart_page", label: "Make a packing list" },
        { type: "chat", label: "What is this?" },
      ]);

      Assert.equal(content, "watch ", "Doesn't offer Smart Pages");
      Assert.deepEqual(
        toolbarLabels(win),
        ["What is this?"],
        "Drops the model's Smart Page suggestion"
      );
    });
  });
});

/**
 * Asks for suggestions and answers with these actions.
 *
 * @param {object[]} actions
 * @returns {Promise<string>} The prompt the model got.
 */
async function askModel(actions) {
  const { content, respond } = await askForSuggestions(win, mockEngine);
  respond(JSON.stringify({ actions }));
  await TestUtils.waitForCondition(
    () =>
      !win.document.querySelector(
        `#${TOOLBAR_ID} [data-l10n-id="smart-actions-suggest-loading"]`
      ),
    "Waiting for the answer"
  );
  return content;
}

/**
 * @param {string} label - Which suggestion's button to click.
 */
function clickSuggestion(label) {
  [...win.document.querySelectorAll(`#${TOOLBAR_ID} moz-button`)]
    .find(button => button.label == label)
    .click();
}
