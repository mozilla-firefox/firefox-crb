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
        },
      ],
      "Fills in what to watch for"
    );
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
