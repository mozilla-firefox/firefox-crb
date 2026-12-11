/* Any copyright is dedicated to the Public Domain.
 * http://creativecommons.org/publicdomain/zero/1.0/ */

"use strict";

const LOCAL_ACTIONS_PREF = "browser.smartwindow.actionsToolbar.localActions";
const SKIP_PREF = "browser.smartwindow.actionsToolbar.skipPlaceholders";
const EXPERIMENTAL_PREF = "browser.smartwindow.actionsToolbar.experimental";
const { PromptTestUtils } = ChromeUtils.importESModule(
  "resource://testing-common/PromptTestUtils.sys.mjs"
);
const RECIPE_URL = kindUrl("recipe");

useFilePrefs([["browser.smartwindow.aitab.enabled", true]]);

describe("Smart actions toolbar menu", () => {
  const page = useToolbarWindow();
  // Popped after each test, so it undoes what the menu changes too.
  usePrefs({
    set: [
      [PROMPT_PREF, "Suggest for {url}"],
      [AUTO_SUGGEST_PREF, false],
      [TOOLBAR_PREF, true],
      [LOCAL_ACTIONS_PREF, true],
      [EXPERIMENTAL_PREF, true],
    ],
    clear: [[SKIP_PREF]],
  });

  beforeEach(async () => {
    await loadInTab(page.tab, newPageUrl());
  });

  it("says a suggestion came from the model and copies it", async () => {
    const button = await suggest(page, [
      { type: "chat", label: "Make it vegan", detail: "Without the beef" },
    ]);

    const menu = await openMenu(page.win, button);
    Assert.deepEqual(
      shownItems(menu),
      [
        "suggestions-bar-menu-from-model",
        "suggestions-bar-menu-copy-action",
        "suggestions-bar-menu-auto-suggest",
        "suggestions-bar-menu-local-actions",
        "suggestions-bar-menu-prompt",
        "suggestions-bar-menu-suggest-again",
        "suggestions-bar-menu-copy-details",
        "suggestions-bar-visibility",
      ],
      "The menu has the button's items first"
    );
    await SimpleTest.promiseClipboardChange(
      JSON.stringify(
        {
          source: "model",
          type: "chat",
          label: "Make it vegan",
          detail: "Without the beef",
        },
        null,
        2
      ),
      () => chooseItem(menu, "suggestions-bar-menu-copy-action")
    );
  });

  it("copies debugging details with the whole answer", async () => {
    const button = await suggest(page, [
      { type: "chat", label: "Make it vegan" },
      { type: "buy", label: "Dropped as an unknown type" },
    ]);
    const pageUrl = page.win.gBrowser.currentURI.specIgnoringRef;

    const menu = await openMenu(page.win, button);
    let details;
    await SimpleTest.promiseClipboardChange(
      data => {
        details = JSON.parse(data);
        return true;
      },
      () => chooseItem(menu, "suggestions-bar-menu-copy-details")
    );

    Assert.equal(details.page, pageUrl, "Names the page");
    Assert.deepEqual(
      details.actions,
      [{ source: "model", type: "chat", label: "Make it vegan" }],
      "Lists what the toolbar shows"
    );
    Assert.equal(
      details.prefs.prompt,
      "Suggest for {url}",
      "Has the prompt, since it isn't the default"
    );
    Assert.deepEqual(
      details.request.settings,
      { skipPlaceholders: "page_text,page_anchors" },
      "Says what the prompt left out when it was asked"
    );
    Assert.ok(
      details.request.answer.includes("Dropped as an unknown type"),
      "Keeps the suggestions that were dropped"
    );
    Assert.equal(
      typeof details.request.durationMs,
      "number",
      "Says how long it took"
    );
  });

  it("asks again", async () => {
    const button = await suggest(page, [
      { type: "chat", label: "Make it vegan" },
    ]);

    await chooseItem(
      await openMenu(page.win, button),
      "suggestions-bar-menu-suggest-again"
    );
    const { respond } = await page.engine.captureRequest({ purpose: "chat" });
    respond(
      JSON.stringify({ actions: [{ type: "chat", label: "Double it" }] })
    );
    await waitForToolbar(
      page.win,
      () => suggestionLabels(page.win).includes("Double it"),
      "Waiting for the new suggestion"
    );
  });

  it("turns suggesting on every page on", async () => {
    const menu = await openMenu(page.win, await waitForSuggestButton(page.win));
    const item = menu.querySelector("[data-pref=autoSuggest]");
    Assert.ok(!item.hasAttribute("checked"), "Starts unchecked");
    Assert.deepEqual(
      shownItems(menu).slice(0, 1),
      ["suggestions-bar-menu-auto-suggest"],
      "The suggest button has no items of its own"
    );

    await chooseItem(menu, "suggestions-bar-menu-auto-suggest");

    Assert.ok(Services.prefs.getBoolPref(AUTO_SUGGEST_PREF), "Turned on");
  });

  it("hides the local actions", async () => {
    await loadInTab(page.tab, RECIPE_URL);
    const jump = await waitForToolbar(
      page.win,
      () =>
        page.win.document.querySelector(
          `#${TOOLBAR_ID} [data-l10n-id="suggestions-bar-jump-recipe"]`
        ),
      "Waiting for the recipe's actions"
    );

    const menu = await openMenu(page.win, jump);
    Assert.deepEqual(
      shownItems(menu).slice(0, 2),
      ["suggestions-bar-menu-from-local", "suggestions-bar-menu-copy-action"],
      "Says the action was found on this device"
    );
    await chooseItem(menu, "suggestions-bar-menu-local-actions");

    await waitForToolbar(
      page.win,
      () =>
        !page.win.document.querySelector(
          `#${TOOLBAR_ID} [data-l10n-id="suggestions-bar-jump-recipe"]`
        ),
      "Waiting for the local actions to go"
    );
    Assert.ok(isSuggestButtonShown(page.win), "Still offers to suggest");
  });

  describe("without the experimental pref", () => {
    usePrefs({ set: [[EXPERIMENTAL_PREF, false]] });

    it("has none of the experimental items", async () => {
      const button = await suggest(page, [
        { type: "chat", label: "Make it vegan" },
      ]);

      const menu = await openMenu(page.win, button);

      Assert.deepEqual(
        shownItems(menu),
        ["suggestions-bar-visibility"],
        "Has only the toolbar's submenu"
      );
    });
  });

  describe("with the default prompt", () => {
    usePrefs({ clear: [[PROMPT_PREF]] });

    it("has a checkbox for each part the prompt can leave out", async () => {
      const { prompts } = await openPromptMenu(page.win);

      Assert.deepEqual(
        [...prompts.querySelectorAll("[data-placeholder]")].map(item => [
          item.label,
          item.hasAttribute("checked"),
        ]),
        [
          ["{can_jump}", true],
          ["{can_smart_page}", true],
          ["{can_watch}", true],
          ["{open_tabs}", true],
          ["{page_anchors}", false],
          ["{page_metadata}", true],
          ["{page_text}", false],
          ["{time}", true],
        ]
      );
    });

    it("forgets the page's suggestions when the prompt changes", async () => {
      const button = await suggest(page, [
        { type: "chat", label: "Make it vegan" },
      ]);
      const { menu, prompts } = await openPromptMenu(page.win, button);

      await choosePromptItem(menu, prompts, "[data-placeholder=time]");

      await waitForSuggestButton(page.win);
      Assert.ok(
        !suggestionLabels(page.win).includes("Make it vegan"),
        "Drops the suggestion made with the old prompt"
      );
    });

    it("leaves out a part of the prompt", async () => {
      const { menu, prompts } = await openPromptMenu(page.win);

      await choosePromptItem(menu, prompts, "[data-placeholder=time]");
      const { content } = await askForSuggestions(page);

      Assert.ok(!content.includes("It's now"), "Leaves out the time");
      Assert.equal(
        Services.prefs.getStringPref(SKIP_PREF),
        "page_text,page_anchors,time"
      );
    });

    it("edits the prompt", async () => {
      const { menu, prompts } = await openPromptMenu(page.win);
      const prompted = PromptTestUtils.handleNextPrompt(
        page.win,
        { modalType: Services.prompt.MODAL_TYPE_WINDOW, promptType: "prompt" },
        { buttonNumClick: 0, loginInput: "Ideas for {url}" }
      );

      await choosePromptItem(menu, prompts, "[data-command=editPrompt]");
      await prompted;

      Assert.equal(
        Services.prefs.getStringPref(PROMPT_PREF),
        "Ideas for {url}"
      );
    });

    it("uses the conversation starters instead", async () => {
      const { menu, prompts } = await openPromptMenu(page.win);

      await choosePromptItem(menu, prompts, "[data-command=useStarters]");
      await respondWithStarter(page);

      Assert.equal(Services.prefs.getStringPref(PROMPT_PREF), "");
    });
  });
});

/**
 * @param {ChromeWindow} win
 * @param {Element} target - Where to open the menu.
 * @returns {Promise<XULPopupElement>} The toolbar menu, once open.
 */
async function openMenu(win, target) {
  const menu = win.document.getElementById("toolbar-context-menu");
  const shown = BrowserTestUtils.waitForPopupEvent(menu, "shown");
  EventUtils.synthesizeMouseAtCenter(target, { type: "contextmenu" }, win);
  await shown;
  return menu;
}

/**
 * @param {XULPopupElement} menu
 * @param {string} l10nId - The item to choose.
 */
async function chooseItem(menu, l10nId) {
  const hidden = BrowserTestUtils.waitForPopupEvent(menu, "hidden");
  menu.activateItem(menu.querySelector(`[data-l10n-id="${l10nId}"]`));
  await hidden;
}

/**
 * Opens the menu's prompt submenu.
 *
 * @param {ChromeWindow} win
 * @param {Element} [target] - Where to open the menu, the suggest button
 *   when left out.
 * @returns {Promise<{menu: XULPopupElement, prompts: XULPopupElement}>}
 */
async function openPromptMenu(win, target) {
  const menu = await openMenu(win, target ?? (await waitForSuggestButton(win)));
  const promptMenu = menu.querySelector(
    '[data-l10n-id="suggestions-bar-menu-prompt"]'
  );
  const prompts = promptMenu.menupopup;
  const shown = BrowserTestUtils.waitForPopupEvent(prompts, "shown");
  promptMenu.openMenu(true);
  await shown;
  return { menu, prompts };
}

/**
 * @param {XULPopupElement} menu
 * @param {XULPopupElement} prompts - Its open prompt submenu.
 * @param {string} selector - The submenu item to choose.
 */
async function choosePromptItem(menu, prompts, selector) {
  const hidden = BrowserTestUtils.waitForPopupEvent(menu, "hidden");
  prompts.activateItem(prompts.querySelector(selector));
  await hidden;
}

/**
 * @param {XULPopupElement} menu
 * @returns {string[]} The Fluent ids of the toolbar's items the menu shows.
 */
function shownItems(menu) {
  return [...menu.children]
    .filter(
      item =>
        item.getAttribute("toolbarId") == TOOLBAR_ID &&
        !item.hidden &&
        item.localName != "menuseparator"
    )
    .map(item => item.dataset.l10nId);
}

/**
 * Asks with a prompt naming only the URL and answers with the suggestions.
 *
 * @param {AIWindowTestPage} page
 * @param {Array<object>} actions - What the model answers.
 * @returns {Promise<MozButton>} The first suggestion's button.
 */
async function suggest(page, actions) {
  const { respond } = await askForSuggestions(page);
  respond(JSON.stringify({ actions }));
  return waitForToolbar(
    page.win,
    () => suggestionButtons(page.win)[0],
    "Waiting for the suggestions"
  );
}
