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

  it("never shows from its own menu and shows again from another's", async () => {
    const button = await waitForSuggestButton(page.win);
    Services.fog.testResetFOG();

    await chooseVisibility(page.win, button, "never");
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
        { source: "toolbar_menu", visible: "false" },
        { source: "toolbar_menu", visible: "true" },
      ],
      "Both choices are recorded as made from the toolbar menu"
    );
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
