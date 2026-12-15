/* Any copyright is dedicated to the Public Domain.
 * http://creativecommons.org/publicdomain/zero/1.0/ */

"use strict";

const VISIBLE_PREF = "browser.smartwindow.actionsToolbar.visible";
const EXPERIMENTAL_PREF = "browser.smartwindow.actionsToolbar.experimental";

describe("Smart actions toolbar in the toolbar menu", () => {
  const page = useToolbarWindow();
  usePrefs({ set: [[EXPERIMENTAL_PREF, false]], clear: [[VISIBLE_PREF]] });

  beforeEach(async () => {
    await loadInTab(page.tab, newPageUrl());
  });

  it("hides from its options and shows again from the toolbar menu", async () => {
    await waitForSuggestButton(page.win);
    const options = page.win.document.getElementById(
      "smart-actions-toolbar-options"
    );
    Assert.equal(
      options.parentNode.lastElementChild,
      options,
      "The options button ends the bar"
    );
    Services.fog.testResetFOG();

    const menu = await openOptions(page.win, options);
    Assert.deepEqual(
      [...menu.children].map(item => item.dataset.l10nId),
      [
        "suggestions-bar-refresh",
        "suggestions-bar-hide",
        "suggestions-bar-experimental",
      ],
      "Offers to refresh the suggestions, hide the bar and show more items"
    );
    const hidden = BrowserTestUtils.waitForPopupEvent(menu, "hidden");
    menu.activateItem(
      menu.querySelector('[data-l10n-id="suggestions-bar-hide"]')
    );
    await hidden;
    Assert.ok(!Services.prefs.getBoolPref(VISIBLE_PREF), "Set to never show");
    await waitForToolbar(
      page.win,
      () => !isToolbarShown(page.win),
      "Waiting for the toolbar to hide"
    );

    const reload = page.win.document.getElementById("stop-reload-button");
    await chooseVisibility(page.win, reload, "always");
    Assert.ok(Services.prefs.getBoolPref(VISIBLE_PREF), "Set to always show");
    await waitForSuggestButton(page.win);
    Assert.deepEqual(
      Glean.smartWindow.actionsToolbarVisibility
        .testGetValue()
        ?.map(({ extra }) => extra),
      [
        { source: "options_menu", visible: "false" },
        { source: "toolbar_menu", visible: "true" },
      ],
      "Each choice is recorded with the menu it was made from"
    );
  });

  it("opens its options menu on right-click", async () => {
    const button = await waitForSuggestButton(page.win);
    const menu = page.win.document.getElementById("smart-actions-toolbar-menu");
    const shown = BrowserTestUtils.waitForPopupEvent(menu, "shown");
    EventUtils.synthesizeMouseAtCenter(
      button,
      { type: "contextmenu" },
      page.win
    );
    await shown;

    Assert.ok(
      menu.querySelector('[data-l10n-id="suggestions-bar-hide"]'),
      "Offers to hide the bar"
    );
    Assert.equal(
      page.win.document.getElementById("toolbar-context-menu").state,
      "closed",
      "Doesn't open the menu for all toolbars"
    );
    const hidden = BrowserTestUtils.waitForPopupEvent(menu, "hidden");
    menu.hidePopup();
    await hidden;
  });

  describe("with the experimental items", () => {
    usePrefs([[EXPERIMENTAL_PREF, true]]);

    it("lists them after refreshing and hiding the bar", async () => {
      await waitForSuggestButton(page.win);
      const menu = await openOptions(
        page.win,
        page.win.document.getElementById("smart-actions-toolbar-options")
      );

      Assert.deepEqual(
        [...menu.children].slice(0, 4).map(item => item.dataset.l10nId),
        [
          "suggestions-bar-refresh",
          "suggestions-bar-hide",
          "suggestions-bar-experimental",
          undefined,
        ],
        "The bar's own items come first, then the experimental items"
      );
      Assert.ok(
        menu.querySelector(
          '[data-l10n-id="suggestions-bar-menu-auto-suggest"]'
        ),
        "Has the other experimental items"
      );
      const hidden = BrowserTestUtils.waitForPopupEvent(menu, "hidden");
      menu.hidePopup();
      await hidden;
    });
  });

  it("turns the experimental items on and off", async () => {
    await waitForSuggestButton(page.win);
    const options = page.win.document.getElementById(
      "smart-actions-toolbar-options"
    );
    for (const on of [true, false]) {
      const menu = await openOptions(page.win, options);
      const item = menu.querySelector(
        '[data-l10n-id="suggestions-bar-experimental"]'
      );
      Assert.equal(item.hasAttribute("checked"), !on, "Shows the setting");
      const hidden = BrowserTestUtils.waitForPopupEvent(menu, "hidden");
      menu.activateItem(item);
      await hidden;
      Assert.equal(
        Services.prefs.getBoolPref(EXPERIMENTAL_PREF),
        on,
        `Turns the experimental items ${on ? "on" : "off"}`
      );
    }
  });

  it("isn't offered in a Classic window", async () => {
    AIWindow.toggleAIWindow(page.win, false);
    onTestFinished(async () => {
      AIWindow.toggleAIWindow(page.win, true);
      await waitForSuggestButton(page.win);
    });

    const menu = await openToolbarMenu(
      page.win,
      page.win.document.getElementById("stop-reload-button")
    );
    Assert.ok(
      !menu.querySelector("#toggle_smart-actions-toolbar"),
      "Has no submenu for the toolbar"
    );
    const hidden = BrowserTestUtils.waitForPopupEvent(menu, "hidden");
    menu.hidePopup();
    await hidden;
  });
});

/**
 * @param {ChromeWindow} win
 * @param {Element} target - Where to open the menu.
 * @returns {Promise<XULPopupElement>} The toolbar menu, once open.
 */
async function openToolbarMenu(win, target) {
  const menu = win.document.getElementById("toolbar-context-menu");
  const shown = BrowserTestUtils.waitForPopupEvent(menu, "shown");
  EventUtils.synthesizeMouseAtCenter(target, { type: "contextmenu" }, win);
  await shown;
  return menu;
}

/**
 * @param {ChromeWindow} win
 * @param {Element} options - The bar's options button.
 * @returns {Promise<XULPopupElement>} Its menu, once open.
 */
async function openOptions(win, options) {
  const menu = win.document.getElementById("smart-actions-toolbar-menu");
  const shown = BrowserTestUtils.waitForPopupEvent(menu, "shown");
  EventUtils.synthesizeMouseAtCenter(options, {}, win);
  await shown;
  return menu;
}

/**
 * Chooses always or never showing the toolbar from the toolbar menu.
 *
 * @param {ChromeWindow} win
 * @param {Element} target - Where to open the menu.
 * @param {"always" | "never"} choice
 */
async function chooseVisibility(win, target, choice) {
  const menu = await openToolbarMenu(win, target);
  const submenu = menu.querySelector("#toggle_smart-actions-toolbar");
  const shown = BrowserTestUtils.waitForPopupEvent(submenu.menupopup, "shown");
  submenu.openMenu(true);
  await shown;
  const item = submenu.menupopup.querySelector(
    `[data-l10n-id="suggestions-bar-${choice}-show"]`
  );
  Assert.ok(!item.hasAttribute("checked"), `${choice} isn't checked yet`);
  const hidden = BrowserTestUtils.waitForPopupEvent(menu, "hidden");
  submenu.menupopup.activateItem(item);
  await hidden;
}
