/* Any copyright is dedicated to the Public Domain.
 * http://creativecommons.org/publicdomain/zero/1.0/ */

"use strict";

const { MonitorPanel } = ChromeUtils.importESModule(
  "moz-src:///browser/components/aiwindow/ui/modules/MonitorPanel.sys.mjs"
);
// The default engine head.js installs.
const SEARCH_URL = "https://example.org/aiwindow-test-serp/?q=chili";

let win;
let tab;

add_setup(async function () {
  ({ win, tab } = await openFeaturesWindow());
});

describe("Smart actions toolbar local actions", () => {
  let sandbox;
  let submitToNewSidebarChat;

  beforeEach(() => {
    sandbox = sinon.createSandbox();
    submitToNewSidebarChat = sandbox.stub(AIWindowUI, "submitToNewSidebarChat");
  });

  afterEach(async () => {
    sandbox.restore();
    for (const added of win.gBrowser.tabs.filter(t => t != tab)) {
      BrowserTestUtils.removeTab(added, { skipSessionStore: true });
    }
    await loadInTab(tab, "about:blank");
  });

  it("makes a Smart Page from a recipe", async () => {
    await loadInTab(tab, kindUrl("recipe"));
    await waitForLocalActions(win, [
      "smart-actions-smart-page-recipe",
      "smart-actions-jump-recipe",
    ]);

    clickAction(win, "smart-actions-smart-page-recipe");

    await TestUtils.waitForCondition(
      () => submitToNewSidebarChat.calledOnce,
      "Waiting for the sidebar chat"
    );
    Assert.deepEqual(
      submitToNewSidebarChat.firstCall.args,
      [
        win,
        {
          text: `${await win.document.l10n.formatValue(
            "ai-tab-create-page-prompt",
            { tabCount: 1 }
          )}\n${kindUrl("recipe")}`,
          submitType: "toolbar",
          contextPageUrl: null,
          aitabSource: "toolbar",
        },
      ],
      "Asks the sidebar for a Smart Page from the recipe"
    );
  });

  it("jumps to a recipe's first step", async () => {
    await loadInTab(tab, kindUrl("recipe"));
    await waitForLocalActions(win, [
      "smart-actions-smart-page-recipe",
      "smart-actions-jump-recipe",
    ]);

    clickAction(win, "smart-actions-jump-recipe");

    await TestUtils.waitForCondition(
      () => tab.linkedBrowser.currentURI.ref == "steps",
      "Waiting to jump to the recipe's first step"
    );
    Assert.equal(
      win.document.activeElement,
      tab.linkedBrowser,
      "Keyboard focus continues on the page"
    );
  });

  it("jumps to a how-to's first step", async () => {
    await loadInTab(tab, kindUrl("how-to"));
    await waitForLocalActions(win, ["smart-actions-jump-steps"]);

    clickAction(win, "smart-actions-jump-steps");

    await TestUtils.waitForCondition(
      () => tab.linkedBrowser.currentURI.ref == "steps",
      "Waiting to jump to the how-to's first step"
    );
  });

  it("jumps to a recipe's first ingredient when its steps have no anchor", async () => {
    await loadInTab(tab, kindUrl("recipe-without-anchors"));
    await waitForLocalActions(win, [
      "smart-actions-smart-page-recipe",
      "smart-actions-jump-recipe",
    ]);

    clickAction(win, "smart-actions-jump-recipe");

    await TestUtils.waitForCondition(
      () =>
        SpecialPowers.spawn(tab.linkedBrowser, [], () => content.scrollY > 0),
      "Waiting to scroll to the first ingredient"
    );
  });

  it("compares the recipes open in the window", async () => {
    await loadInTab(tab, kindUrl("recipe"));
    // Read before it's in the background, which keeps it from being read.
    await waitForLocalActions(win, [
      "smart-actions-smart-page-recipe",
      "smart-actions-jump-recipe",
    ]);
    await BrowserTestUtils.openNewForegroundTab(
      win.gBrowser,
      kindUrl("recipe-without-anchors")
    );
    await waitForLocalActions(win, [
      ["smart-actions-compare", { count: 2 }],
      "smart-actions-jump-recipe",
    ]);

    clickAction(win, "smart-actions-compare");

    await TestUtils.waitForCondition(
      () => submitToNewSidebarChat.calledOnce,
      "Waiting for the sidebar chat"
    );
    Assert.deepEqual(
      submitToNewSidebarChat.firstCall.args[1].text
        .split("\n")
        .slice(1)
        .toSorted(),
      [kindUrl("recipe"), kindUrl("recipe-without-anchors")].toSorted(),
      "Compares both recipes"
    );
  });

  it("watches a product's price with the condition filled in", async () => {
    const showCreateForm = sandbox.stub(MonitorPanel, "showCreateForm");
    await loadInTab(tab, kindUrl("product"));
    await waitForLocalActions(win, [
      ["smart-actions-watch-price", { price: "$129" }],
    ]);

    Assert.equal(
      win.document.querySelector(
        `#${TOOLBAR_ID} moz-button[data-l10n-id="smart-actions-watch-price"]`
      ).ariaHasPopup,
      "dialog",
      "The button says it opens a dialog"
    );

    clickAction(win, "smart-actions-watch-price");

    await TestUtils.waitForCondition(
      () => showCreateForm.calledOnce,
      "Waiting for the create form"
    );
    Assert.deepEqual(
      showCreateForm.firstCall.args,
      [
        win,
        {
          condition: await win.document.l10n.formatValue(
            "smart-actions-watch-price-condition",
            { price: "$129" }
          ),
        },
      ],
      "Fills in the price to watch for"
    );
  });

  it("watches a product without a currency for any lower price", async () => {
    await loadInTab(tab, kindUrl("no-currency"));

    await waitForLocalActions(win, ["smart-actions-watch-product"]);
  });

  it("watches a sold out product for when it's back", async () => {
    await loadInTab(tab, kindUrl("sold-out"));

    await waitForLocalActions(win, ["smart-actions-watch-restock"]);
  });

  it("plans and watches a trip", async () => {
    await loadInTab(tab, kindUrl("trip"));

    await waitForLocalActions(win, [
      "smart-actions-smart-page-trip",
      ["smart-actions-watch-trip-price", { price: "$1,234" }],
    ]);
  });

  it("reads a package declaring a product too as a trip", async () => {
    await loadInTab(tab, kindUrl("package"));

    await waitForLocalActions(win, [
      "smart-actions-smart-page-trip",
      ["smart-actions-watch-trip-price", { price: "$1,234" }],
    ]);
  });

  it("watches and compares places to stay", async () => {
    await loadInTab(tab, kindUrl("stay"));
    await waitForLocalActions(win, ["smart-actions-watch-stay"]);
    // In front, so its metadata is read without background throttling.
    await BrowserTestUtils.openNewForegroundTab(
      win.gBrowser,
      `${kindUrl("stay")}&other`
    );
    await waitForLocalActions(win, [
      ["smart-actions-compare", { count: 2 }],
      "smart-actions-watch-stay",
    ]);

    await BrowserTestUtils.switchTab(win.gBrowser, tab);

    await waitForLocalActions(win, [
      ["smart-actions-compare", { count: 2 }],
      "smart-actions-watch-stay",
    ]);
  });

  it("names the other tab's brand", async () => {
    await loadInTab(tab, kindUrl("brand-example"));
    await waitForLocalActions(win, ["smart-actions-watch-product"]);
    await BrowserTestUtils.openNewForegroundTab(
      win.gBrowser,
      kindUrl("brand-test1")
    );
    await waitForLocalActions(win, [
      ["smart-actions-compare-with", { name: "Example" }],
      "smart-actions-watch-product",
    ]);
    await BrowserTestUtils.switchTab(win.gBrowser, tab);
    await waitForLocalActions(win, [
      ["smart-actions-compare-with", { name: "Test1" }],
      "smart-actions-watch-product",
    ]);
  });

  it("names the first word of another product of the same brand", async () => {
    await loadInTab(tab, kindUrl("brand-example"));
    await waitForLocalActions(win, ["smart-actions-watch-product"]);
    await BrowserTestUtils.openNewForegroundTab(
      win.gBrowser,
      kindUrl("brand-example-stockpot")
    );

    // Its name starts with the brand, which is left out.
    await waitForLocalActions(win, [
      ["smart-actions-compare-with", { name: "Soup" }],
      "smart-actions-watch-product",
    ]);
    await BrowserTestUtils.switchTab(win.gBrowser, tab);
    await waitForLocalActions(win, [
      ["smart-actions-compare-with", { name: "Stockpot" }],
      "smart-actions-watch-product",
    ]);
  });

  it("names a page that only has Open Graph tags by its site", async () => {
    await loadInTab(tab, kindUrl("brand-test1"));
    await waitForLocalActions(win, ["smart-actions-watch-product"]);
    await BrowserTestUtils.openNewForegroundTab(
      win.gBrowser,
      kindUrl("og-product")
    );

    await waitForLocalActions(win, [
      ["smart-actions-compare-with", { name: "Test1" }],
      ["smart-actions-watch-price", { price: "$399" }],
    ]);
    await BrowserTestUtils.switchTab(win.gBrowser, tab);
    await waitForLocalActions(win, [
      ["smart-actions-compare-with", { name: "Example" }],
      "smart-actions-watch-product",
    ]);
  });

  it("names the other tab's site when its page names nothing", async () => {
    await loadInTab(tab, kindUrl("unnamed-product"));
    await waitForLocalActions(win, ["smart-actions-watch-product"]);
    await BrowserTestUtils.openNewForegroundTab(
      win.gBrowser,
      kindUrl("unnamed-product").replace("://example.com", "://example.org")
    );

    await waitForLocalActions(win, [
      ["smart-actions-compare-with", { name: "example.com" }],
      "smart-actions-watch-product",
    ]);
  });

  it("watches an upcoming event", async () => {
    await loadInTab(tab, kindUrl("event"));

    await waitForLocalActions(win, ["smart-actions-watch-event"]);
  });

  it("offers nothing for a page listing several recipes", async () => {
    await loadInTab(tab, kindUrl("two-recipes"));

    await readMetadata();
    Assert.deepEqual(toolbarIds(win), SUGGEST, "Only the suggest button shows");
  });

  it("offers nothing for metadata that isn't JSON", async () => {
    await loadInTab(tab, kindUrl("broken"));

    await readMetadata();
    Assert.deepEqual(toolbarIds(win), SUGGEST, "Only the suggest button shows");
  });

  it("leaves going one page back to the Back button", async () => {
    // A tab of its own, since the others' history has older results.
    const pageTab = await BrowserTestUtils.openNewForegroundTab(
      win.gBrowser,
      SEARCH_URL
    );

    await loadInTab(pageTab, kindUrl("event"));

    await waitForLocalActions(win, ["smart-actions-watch-event"]);
  });

  it("leaves results one page back to the Back button", async () => {
    await loadInTab(tab, SEARCH_URL);
    await loadInTab(tab, `${SEARCH_URL}&more`);

    await loadInTab(tab, kindUrl("event"));

    await waitForLocalActions(win, ["smart-actions-watch-event"]);
  });

  it("goes back to the search results the page came from", async () => {
    await loadInTab(tab, SEARCH_URL);
    await loadInTab(tab, kindUrl("recipe"));
    await loadInTab(tab, kindUrl("event"));
    await waitForLocalActions(win, [
      "smart-actions-back-to-results",
      "smart-actions-watch-event",
    ]);
    const back = BrowserTestUtils.waitForLocationChange(
      win.gBrowser,
      SEARCH_URL
    );

    clickAction(win, "smart-actions-back-to-results");

    await back;
  });

  it("goes back to the search results from a page declaring nothing", async () => {
    await loadInTab(tab, SEARCH_URL);
    await loadInTab(tab, newPageUrl());
    await loadInTab(tab, newPageUrl());

    await waitForLocalActions(win, ["smart-actions-back-to-results"]);
  });

  it("keeps the focus on an action that moves", async () => {
    const other = await BrowserTestUtils.openNewForegroundTab(
      win.gBrowser,
      kindUrl("no-currency")
    );
    await BrowserTestUtils.openNewForegroundTab(
      win.gBrowser,
      kindUrl("product")
    );
    const watch = [["smart-actions-watch-price", { price: "$129" }]];
    await waitForLocalActions(win, [
      ["smart-actions-compare", { count: 2 }],
      ...watch,
    ]);
    win.document
      .querySelector(
        `#${TOOLBAR_ID} [data-l10n-id="smart-actions-watch-price"]`
      )
      .focus();

    BrowserTestUtils.removeTab(other, { skipSessionStore: true });
    await waitForLocalActions(win, watch);

    Assert.equal(
      win.document.activeElement.getAttribute("data-l10n-id"),
      "smart-actions-watch-price",
      "The watch action keeps the focus on its new button"
    );
    // A focused toolbar button keeps vsync running after the test.
    win.gBrowser.selectedBrowser.focus();
  });
});

/**
 * Reads the page's metadata after the toolbar has, since reads wait for the
 * page in the order they are asked for.
 */
async function readMetadata() {
  await tab.linkedBrowser.browsingContext.currentWindowGlobal
    .getActor("PageExtractor")
    .getStructuredMetadata();
}
