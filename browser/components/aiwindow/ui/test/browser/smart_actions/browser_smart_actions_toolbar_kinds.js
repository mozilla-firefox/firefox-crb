/* Any copyright is dedicated to the Public Domain.
 * http://creativecommons.org/publicdomain/zero/1.0/ */

"use strict";

describe("Smart actions toolbar local actions", () => {
  const page = useFeaturesWindow();
  const sandbox = useSandbox();
  let createAITab;

  beforeEach(() => {
    createAITab = sandbox.stub(AIWindow, "createAITab").resolves();
  });

  afterEach(async () => {
    await loadInTab(page.tab, "about:blank");
  });

  it("makes a Smart Page from a recipe", async () => {
    await loadInTab(page.tab, kindUrl("recipe"));
    await waitForLocalActions(page.win, [
      "suggestions-bar-smart-page-recipe",
      "suggestions-bar-jump-recipe",
    ]);
    Assert.deepEqual(
      toolbarIds(page.win),
      [
        "suggestions-bar-smart-page-recipe",
        "suggestions-bar-jump-recipe",
        ...SUGGEST,
      ],
      "Shows the Smart Page, then the jump, then the suggest button"
    );

    clickAction(page.win, "suggestions-bar-smart-page-recipe");

    await TestUtils.waitForCondition(
      () => createAITab.calledOnce,
      "Waiting for the Smart Page"
    );
    Assert.deepEqual(
      createAITab.firstCall.args,
      [
        page.win,
        [kindUrl("recipe")],
        "toolbar",
        await page.win.document.l10n.formatValue(
          "suggestions-bar-smart-page-recipe-focus"
        ),
      ],
      "Makes a Smart Page from the recipe"
    );
  });

  it("doesn't start a second Smart Page while one is made", async () => {
    const { promise, resolve } = Promise.withResolvers();
    onTestFinished(resolve);
    createAITab.returns(promise);
    await loadInTab(page.tab, kindUrl("recipe"));
    await waitForLocalActions(page.win, [
      "suggestions-bar-smart-page-recipe",
      "suggestions-bar-jump-recipe",
    ]);
    clickAction(page.win, "suggestions-bar-smart-page-recipe");
    await TestUtils.waitForCondition(() => createAITab.calledOnce);

    // Another tab loading redraws the toolbar with new actions.
    await page.openTab(newPageUrl(), { background: true });
    await waitForLocalActions(page.win, [
      "suggestions-bar-smart-page-recipe",
      "suggestions-bar-jump-recipe",
    ]);
    clickAction(page.win, "suggestions-bar-smart-page-recipe");

    Assert.ok(createAITab.calledOnce, "Makes only the first Smart Page");
    resolve();
    await promise;
  });

  it("jumps to a recipe's first step", async () => {
    await loadInTab(page.tab, kindUrl("recipe"));
    await waitForLocalActions(page.win, [
      "suggestions-bar-smart-page-recipe",
      "suggestions-bar-jump-recipe",
    ]);

    clickAction(page.win, "suggestions-bar-jump-recipe");

    await TestUtils.waitForCondition(
      () => page.tab.linkedBrowser.currentURI.ref == "steps",
      "Waiting to jump to the recipe's first step"
    );
    Assert.equal(
      page.win.document.activeElement,
      page.tab.linkedBrowser,
      "Keyboard focus continues on the page"
    );
  });

  it("makes a Smart Page from the page after jumping within it", async () => {
    await loadInTab(page.tab, kindUrl("recipe"));
    await waitForLocalActions(page.win, ["suggestions-bar-jump-recipe"]);
    clickAction(page.win, "suggestions-bar-jump-recipe");
    await TestUtils.waitForCondition(
      () => page.tab.linkedBrowser.currentURI.ref == "steps",
      "Waiting to jump to the recipe's first step"
    );

    clickAction(page.win, "suggestions-bar-smart-page-recipe");

    await TestUtils.waitForCondition(
      () => createAITab.calledOnce,
      "Waiting for the Smart Page"
    );
    Assert.deepEqual(
      createAITab.firstCall.args[1],
      [kindUrl("recipe")],
      "Leaves out where the page jumped to"
    );
  });

  it("jumps to a how-to's first step", async () => {
    await loadInTab(page.tab, kindUrl("how-to"));
    await waitForLocalActions(page.win, ["suggestions-bar-jump-steps"]);

    clickAction(page.win, "suggestions-bar-jump-steps");

    await TestUtils.waitForCondition(
      () => page.tab.linkedBrowser.currentURI.ref == "steps",
      "Waiting to jump to the how-to's first step"
    );
  });

  it("jumps to a recipe's first ingredient when its steps have no anchor", async () => {
    await loadInTab(page.tab, kindUrl("recipe-without-anchors"));
    await waitForLocalActions(page.win, [
      "suggestions-bar-smart-page-recipe",
      "suggestions-bar-jump-recipe",
    ]);

    clickAction(page.win, "suggestions-bar-jump-recipe");

    await SpecialPowers.spawn(page.tab.linkedBrowser, [], () =>
      ContentTaskUtils.waitForCondition(
        () => content.scrollY > 0,
        "Waiting to scroll to the first ingredient"
      )
    );
  });

  it("watches live coverage with the condition filled in", async () => {
    const showCreateForm = sandbox.stub(MonitorPanel, "showCreateForm");
    await loadInTab(page.tab, kindUrl("live"));
    await waitForLocalActions(page.win, ["suggestions-bar-watch-live"]);

    Assert.equal(
      page.win.document.querySelector(
        `#${TOOLBAR_ID} moz-button[data-l10n-id="suggestions-bar-watch-live"]`
      ).ariaHasPopup,
      "dialog",
      "The button says it opens a dialog"
    );

    clickAction(page.win, "suggestions-bar-watch-live");

    await TestUtils.waitForCondition(
      () => showCreateForm.calledOnce,
      "Waiting for the create form"
    );
    Assert.deepEqual(
      showCreateForm.firstCall.args,
      [
        page.win,
        {
          condition: await page.win.document.l10n.formatValue(
            "suggestions-bar-watch-live-condition"
          ),
          source: "suggestions_bar",
        },
      ],
      "Fills in what to watch for"
    );
  });

  it("watches a product's price with the condition filled in", async () => {
    const showCreateForm = sandbox.stub(MonitorPanel, "showCreateForm");
    await loadInTab(page.tab, kindUrl("product"));
    await waitForLocalActions(page.win, [
      ["suggestions-bar-watch-price", { price: "$129" }],
    ]);

    clickAction(page.win, "suggestions-bar-watch-price");

    await TestUtils.waitForCondition(
      () => showCreateForm.calledOnce,
      "Waiting for the create form"
    );
    Assert.deepEqual(
      showCreateForm.firstCall.args,
      [
        page.win,
        {
          condition: await page.win.document.l10n.formatValue(
            "suggestions-bar-watch-price-condition",
            { price: "$129" }
          ),
          source: "suggestions_bar",
        },
      ],
      "Fills in the price to watch for"
    );
  });

  it("watches a product without a currency for any lower price", async () => {
    await loadInTab(page.tab, kindUrl("no-currency"));

    await waitForLocalActions(page.win, ["suggestions-bar-watch-product"]);
  });

  it("watches a sold out product for when it's back", async () => {
    await loadInTab(page.tab, kindUrl("sold-out"));

    await waitForLocalActions(page.win, ["suggestions-bar-watch-restock"]);
  });

  it("plans and watches a trip", async () => {
    await loadInTab(page.tab, kindUrl("trip"));

    await waitForLocalActions(page.win, [
      "suggestions-bar-smart-page-packing-list",
      ["suggestions-bar-watch-trip-price", { price: "$1,234" }],
    ]);
  });

  it("watches an upcoming event", async () => {
    await loadInTab(page.tab, kindUrl("event"));

    await waitForLocalActions(page.win, ["suggestions-bar-watch-event"]);
  });

  it("watches a profile page for new activity", async () => {
    await loadInTab(page.tab, kindUrl("profile-page"));

    await waitForLocalActions(page.win, ["suggestions-bar-watch-profile"]);
  });

  it("watches an Open Graph profile for new activity", async () => {
    await loadInTab(page.tab, kindUrl("og-profile"));

    await waitForLocalActions(page.win, ["suggestions-bar-watch-profile"]);
  });

  it("reads a ticket page declaring a product too as an event", async () => {
    await loadInTab(page.tab, kindUrl("ticket"));

    await waitForLocalActions(page.win, ["suggestions-bar-watch-event"]);
  });

  it("cooks along with a long recipe", async () => {
    await loadInTab(page.tab, kindUrl("recipe-long"));

    await waitForLocalActions(page.win, [
      ["suggestions-bar-smart-page-cook-along", { hours: 3, minutes: 180 }],
    ]);
  });

  it("halves or doubles a recipe for many", async () => {
    await loadInTab(page.tab, kindUrl("recipe-batch"));

    await waitForLocalActions(page.win, [
      ["suggestions-bar-smart-page-scale", { servings: 12 }],
    ]);
  });

  it("goes step by step through a long how-to", async () => {
    await loadInTab(page.tab, kindUrl("how-to-steps"));

    await waitForLocalActions(page.win, [
      ["suggestions-bar-smart-page-step-by-step", { count: 5 }],
    ]);
  });

  it("plans a trip day by day from its itinerary", async () => {
    await loadInTab(page.tab, kindUrl("trip-itinerary"));

    await waitForLocalActions(page.win, [
      ["suggestions-bar-smart-page-day-by-day", { count: 3 }],
    ]);
  });

  it("plans a night at an evening event's venue", async () => {
    await loadInTab(page.tab, kindUrl("event-evening"));

    await waitForLocalActions(page.win, [
      ["suggestions-bar-smart-page-night-out", { venue: "Red Rocks" }],
    ]);
  });

  it("plans a day at an afternoon event's venue", async () => {
    await loadInTab(page.tab, kindUrl("event-afternoon"));

    await waitForLocalActions(page.win, [
      ["suggestions-bar-smart-page-day-out", { venue: "Red Rocks" }],
    ]);
  });

  it("prepares for a job's interview", async () => {
    await loadInTab(page.tab, kindUrl("job"));

    await waitForLocalActions(page.win, [
      ["suggestions-bar-smart-page-interview", { org: "Mozilla" }],
    ]);
  });

  it("sets up an app on this device and watches for its next version", async () => {
    const { AppConstants } = ChromeUtils.importESModule(
      "resource://gre/modules/AppConstants.sys.mjs"
    );
    await loadInTab(page.tab, kindUrl("software"));

    await waitForLocalActions(page.win, [
      ["suggestions-bar-smart-page-setup", { os: AppConstants.platform }],
      ["suggestions-bar-watch-release", { version: "2.4.1" }],
    ]);
  });

  it("names a product's brand on its spec sheet", async () => {
    await loadInTab(page.tab, kindUrl("brand-example"));

    await waitForLocalActions(page.win, [
      ["suggestions-bar-smart-page-spec-sheet-brand", { brand: "Example" }],
    ]);
  });

  it("offers nothing for a page listing several recipes", async () => {
    await loadInTab(page.tab, kindUrl("two-recipes"));

    await readMetadata(page.tab);
    Assert.deepEqual(
      toolbarIds(page.win),
      SUGGEST,
      "Only the suggest button shows"
    );
  });

  it("offers nothing for metadata that isn't JSON", async () => {
    await loadInTab(page.tab, kindUrl("broken"));

    await readMetadata(page.tab);
    Assert.deepEqual(
      toolbarIds(page.win),
      SUGGEST,
      "Only the suggest button shows"
    );
  });
});
