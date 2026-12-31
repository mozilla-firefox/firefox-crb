/* Any copyright is dedicated to the Public Domain.
 * http://creativecommons.org/publicdomain/zero/1.0/ */

"use strict";

loadTestSubscript("head_custom_widgets.js");

let provider;

add_setup(async function () {
  provider = new MockProvider(["generatedwidget"]);
});

function getFTLLink(win) {
  return win.document.querySelector(
    'link[rel="localization"][href="preview/widgets.ftl"]'
  );
}

function getHeading(win) {
  return win.document.querySelector("addon-page-header .header-name");
}

function getCategoriesBox(win) {
  return win.document.querySelector("categories-box");
}

function getMain(win) {
  return win.document.getElementById("main");
}

add_task(async function test_not_rendered_without_provider_pref() {
  await pushCustomWidgetsPrefs({ provider: false, labs: false });
  const win = await loadInitialView("extension");

  is(
    getCustomWidgetsCategory(win),
    null,
    "The Custom widgets button isn't rendered without the provider pref"
  );
  is(getFTLLink(win), null, "The widgets FTL isn't inserted");

  await closeView(win);
});

add_task(async function test_shown_with_zero_widgets() {
  await pushCustomWidgetsPrefs();
  const win = await loadInitialView("extension");

  const button = getCustomWidgetsCategory(win);
  ok(button, "The Custom widgets button is rendered");
  ok(!button.hidden, "The Custom widgets button is shown with no widgets");
  is(
    button.previousElementSibling.id,
    "category-recent-updates",
    "The Custom widgets button follows Recent Updates"
  );
  ok(getFTLLink(win), "The widgets FTL is inserted");

  const loaded = waitForViewLoad(win);
  AboutAddonsTestUtils.clickCategoryButton(win, "generatedwidget");
  await loaded;

  is(
    win.gViewController.currentViewId,
    LIST_VIEW_ID,
    "Clicking the button loads the Custom widgets list"
  );
  is(
    getHeading(win).getAttribute("data-l10n-id"),
    "generatedwidget-heading",
    "The page heading is the Custom widgets heading"
  );
  const list = getMain(win).querySelector("custom-widgets-list");
  ok(list, "The Custom widgets list is shown");
  is(
    list.querySelectorAll(".custom-widget-row").length,
    0,
    "The list has no rows"
  );

  await closeView(win);
});

add_task(async function test_gate_two_cases() {
  const cases = [
    {
      description: "Labs off, provider on",
      prefs: { labs: false },
      expectHidden: true,
    },
    {
      description: "Control set to available",
      prefs: { control: "available" },
      expectHidden: true,
    },
    {
      description: "Control set to blocked",
      prefs: { control: "blocked" },
      expectHidden: true,
    },
    {
      description: "Control default, default control blocked",
      prefs: { control: "default", defaultControl: "blocked" },
      expectHidden: true,
    },
    {
      description: "Control enabled, default control blocked",
      prefs: { control: "enabled", defaultControl: "blocked" },
      expectHidden: false,
    },
  ];

  for (const { description, prefs, expectHidden } of cases) {
    info(description);
    await pushCustomWidgetsPrefs(prefs);
    const win = await loadInitialView("extension");

    const button = getCustomWidgetsCategory(win);
    ok(button, `${description}: the Custom widgets button is rendered`);
    is(
      button.hidden,
      expectHidden,
      `${description}: the Custom widgets button is ${expectHidden ? "hidden" : "shown"}`
    );

    await closeView(win);
  }
});

add_task(async function test_follows_prefs_while_open() {
  await pushCustomWidgetsPrefs({ provider: false, labs: false });
  const win = await loadInitialView("extension");
  const categoriesBox = getCategoriesBox(win);

  is(getCustomWidgetsCategory(win), null, "The button isn't rendered");

  await pushCustomWidgetsPrefs({ labs: false });
  await categoriesBox.updateComplete;
  const button = getCustomWidgetsCategory(win);
  ok(button, "The button is rendered once the provider pref is on");
  ok(button.hidden, "The button is hidden while Labs is off");
  ok(getFTLLink(win), "The widgets FTL is inserted with the provider pref");

  await pushCustomWidgetsPrefs();
  await categoriesBox.updateComplete;
  ok(!button.hidden, "The button is shown once Labs is on");

  await pushCustomWidgetsPrefs({ labs: false });
  await categoriesBox.updateComplete;
  ok(button.hidden, "The button is hidden once Labs is off again");

  const controlCases = [
    {
      description: "Custom widgets control set to blocked",
      prefs: { control: "blocked" },
    },
    {
      description: "Default control set to blocked",
      prefs: { defaultControl: "blocked" },
    },
  ];
  for (const { description, prefs } of controlCases) {
    await pushCustomWidgetsPrefs();
    await categoriesBox.updateComplete;
    ok(!button.hidden, `${description}: the button is shown before`);

    await pushCustomWidgetsPrefs(prefs);
    await categoriesBox.updateComplete;
    ok(button.hidden, `${description}: the button is hidden`);
  }

  await pushCustomWidgetsPrefs();
  await categoriesBox.updateComplete;
  ok(!button.hidden, "The button is shown again once both controls allow it");

  await closeView(win);
});

add_task(async function test_install_while_blocked_keeps_button_hidden() {
  await pushCustomWidgetsPrefs({ control: "blocked" });
  const win = await loadInitialView("extension");
  const categoriesBox = getCategoriesBox(win);
  const button = getCustomWidgetsCategory(win);
  ok(button.hidden, "The button is hidden while blocked");

  const addons = createWidgets(provider, [{ name: "Installed widget" }]);
  AddonManagerPrivate.callAddonListeners("onInstalled", addons[0]);
  await categoriesBox.updateComplete;
  ok(button.hidden, "Installing a widget doesn't show the button");

  await closeView(win);
  removeWidgets(provider, addons);
});

add_task(async function test_startup_pass_neither_hides_nor_persists() {
  await pushCustomWidgetsPrefs();
  const win = await loadInitialView("extension");
  const categoriesBox = getCategoriesBox(win);

  await categoriesBox.initialize();
  ok(
    !getCustomWidgetsCategory(win).hidden,
    "The startup pass doesn't hide the button with no widgets"
  );
  ok(
    !Services.prefs.prefHasUserValue("extensions.ui.generatedwidget.hidden"),
    "The startup pass doesn't persist a hidden state"
  );

  await closeView(win);
});

add_task(async function test_restored_last_category_falls_back() {
  await pushCustomWidgetsPrefs({ labs: false });
  const win = await loadInitialView("generatedwidget");

  is(
    win.gViewController.currentViewId,
    win.gViewController.defaultViewId,
    "The restored Custom widgets list falls back to the default view"
  );
  ok(
    getCustomWidgetsCategory(win).hidden,
    "Selecting the restored category doesn't show the button"
  );

  await closeView(win);
});

add_task(async function test_selected_category_highlighted() {
  await pushCustomWidgetsPrefs();
  const win = await loadInitialView("extension");
  is(
    Services.prefs.getStringPref("extensions.ui.lastCategory"),
    "addons://list/extension",
    "The extension list is saved as the last category"
  );

  const loaded = waitForViewLoad(win);
  AboutAddonsTestUtils.clickCategoryButton(win, "generatedwidget");
  await loaded;

  is(
    getCategoriesBox(win).currentViewId,
    LIST_VIEW_ID,
    "The Custom widgets category is selected"
  );
  is(
    Services.prefs.getStringPref("extensions.ui.lastCategory"),
    LIST_VIEW_ID,
    "The Custom widgets list is saved as the last category"
  );

  await closeView(win);
});

add_task(async function test_other_categories_keep_state() {
  await pushCustomWidgetsPrefs();
  const win = await loadInitialView("extension");
  const categoriesBox = getCategoriesBox(win);
  await win.gViewController.loadView("addons://updates/recent");
  const recentUpdates = AboutAddonsTestUtils.getCategoryButton(
    win,
    "recent-updates"
  );
  ok(!recentUpdates.hidden, "Recent Updates is shown");

  await pushCustomWidgetsPrefs({ labs: false });
  await categoriesBox.updateComplete;
  ok(getCustomWidgetsCategory(win).hidden, "Custom widgets is hidden");
  ok(!recentUpdates.hidden, "Recent Updates is still shown with Labs off");

  await pushCustomWidgetsPrefs();
  await categoriesBox.updateComplete;
  ok(!getCustomWidgetsCategory(win).hidden, "Custom widgets is shown");
  ok(!recentUpdates.hidden, "Recent Updates is still shown with Labs on");

  await closeView(win);
});

add_task(async function test_rows_sorted_and_isolated() {
  await pushCustomWidgetsPrefs();
  const idA =
    "00000000-0000-4000-8000-00000000000a@generated-widget.mozilla.org";
  const idB =
    "00000000-0000-4000-8000-00000000000b@generated-widget.mozilla.org";
  const addons = createWidgets(provider, [
    { name: "beta" },
    { name: "Alpha" },
    { name: "مهام" },
    { name: "To do", id: idB },
    { name: "To do", id: idA },
  ]);
  const win = await loadInitialView("generatedwidget");

  const rows = [...getMain(win).querySelectorAll(".custom-widget-row")];
  const names = rows.map(
    row => row.querySelector(".custom-widget-name").textContent
  );
  is(rows.length, 5, "Every widget has a row");
  Assert.deepEqual(
    names,
    ["beta", "Alpha", "مهام", "To do", "To do"].sort((a, b) =>
      a.localeCompare(b)
    ),
    "Rows are sorted by name"
  );
  Assert.deepEqual(
    rows.filter((row, i) => names[i] === "To do").map(r => r.dataset.addonId),
    [idA, idB],
    "Widgets with the same name are sorted by id"
  );
  for (const name of getMain(win).querySelectorAll(".custom-widget-name")) {
    is(name.getAttribute("dir"), "auto", `${name.textContent} has dir="auto"`);
  }

  await closeView(win);
  removeWidgets(provider, addons);
});

add_task(async function test_restored_history_entry_falls_back() {
  await pushCustomWidgetsPrefs();
  const win = await loadInitialView("generatedwidget");
  await win.gViewController.loadView("list/extension");

  await pushCustomWidgetsPrefs({ labs: false });
  const loaded = waitForViewLoad(win);
  win.history.back();
  await loaded;

  is(
    win.gViewController.currentViewId,
    win.gViewController.defaultViewId,
    "Going back to the Custom widgets list falls back to the default view"
  );

  await closeView(win);
});

add_task(async function test_restored_route_without_provider_sets_no_heading() {
  await pushCustomWidgetsPrefs({ provider: false, labs: false });
  const headingIds = [];
  let observer;
  const win = await loadInitialView("generatedwidget", {
    loadCallback(managerWindow) {
      const heading = getHeading(managerWindow);
      observer = new managerWindow.MutationObserver(records => {
        headingIds.push(...records.map(r => r.oldValue));
      });
      observer.observe(heading, {
        attributeFilter: ["data-l10n-id"],
        attributeOldValue: true,
      });
    },
  });
  headingIds.push(
    ...observer.takeRecords().map(r => r.oldValue),
    getHeading(win).getAttribute("data-l10n-id")
  );
  observer.disconnect();

  ok(
    !headingIds.includes("generatedwidget-heading"),
    `The heading never used the Custom widgets string: ${headingIds}`
  );
  is(
    win.gViewController.currentViewId,
    win.gViewController.defaultViewId,
    "The page lands on the default view"
  );

  await closeView(win);
});

add_task(async function test_direct_detail_route() {
  const addons = createWidgets(provider, [{ name: "Detail widget" }]);
  const detailViewId = `addons://detail/${addons[0].id}`;
  const cases = [
    { description: "All gates on", prefs: {}, opens: true },
    {
      description: "Provider on, Labs off",
      prefs: { labs: false },
      opens: false,
    },
  ];

  for (const { description, prefs, opens } of cases) {
    info(description);
    await pushCustomWidgetsPrefs(prefs);
    const win = await loadInitialView(detailViewId);

    is(
      win.gViewController.currentViewId,
      opens ? detailViewId : win.gViewController.defaultViewId,
      `${description}: the widget detail route ${opens ? "opens" : "falls back to the default view"}`
    );

    await closeView(win);
  }

  removeWidgets(provider, addons);
});

add_task(async function test_fallback_when_turned_off_while_open() {
  const cases = [
    {
      description: "List open, focus on the Custom widgets button",
      initialView: "generatedwidget",
      focus: win => getCustomWidgetsCategory(win).buttonEl.focus(),
      expectViewLoad: true,
      check: win =>
        is(
          win.document.activeElement.closest("moz-page-nav-button")?.view,
          "extension",
          "Focus moves to the Extensions button"
        ),
    },
    {
      description: "List open, focus in the search box",
      initialView: "generatedwidget",
      focus: win => win.document.querySelector("search-addons").input.focus(),
      expectViewLoad: true,
      check: win =>
        is(
          win.document.activeElement,
          win.document.querySelector("search-addons").input,
          "The search box keeps focus"
        ),
    },
    {
      description: "List open, focus moved to the search box during the reset",
      initialView: "generatedwidget",
      focus: win => {
        getCustomWidgetsCategory(win).buttonEl.focus();
        win.document.addEventListener(
          "view-selected",
          () => win.document.querySelector("search-addons").input.focus(),
          { once: true }
        );
      },
      expectViewLoad: true,
      check: win =>
        is(
          win.document.activeElement,
          win.document.querySelector("search-addons").input,
          "The search box keeps the focus the user moved there"
        ),
    },
    {
      description: "Extension list open, focus on the Custom widgets button",
      initialView: "extension",
      focus: win => getCustomWidgetsCategory(win).buttonEl.focus(),
      expectViewLoad: false,
      check: win =>
        is(
          win.document.activeElement.closest("moz-page-nav-button")?.view,
          "extension",
          "Focus moves to the Extensions button"
        ),
    },
  ];

  for (const {
    description,
    initialView,
    focus,
    expectViewLoad,
    check,
  } of cases) {
    info(description);
    await pushCustomWidgetsPrefs();
    const win = await loadInitialView(initialView);
    focus(win);

    const loaded = expectViewLoad ? waitForViewLoad(win) : null;
    await pushCustomWidgetsPrefs({ labs: false });
    await loaded;
    // Allow the pref observer to restore focus after the view loads.
    await TestUtils.waitForTick();

    is(
      win.gViewController.currentViewId,
      win.gViewController.defaultViewId,
      `${description}: the default view is shown`
    );
    check(win);

    await closeView(win);
  }
});

add_task(async function test_back_button_focus_on_fallback() {
  await pushCustomWidgetsPrefs();
  const addons = createWidgets(provider, [{ name: "Detail widget" }]);
  const win = await loadInitialView("generatedwidget");
  await win.gViewController.loadView(`detail/${addons[0].id}`);
  const backButton = win.document.querySelector(
    "addon-page-header .back-button"
  );
  backButton.focus();
  is(win.document.activeElement, backButton, "The Back button has focus");

  const loaded = waitForViewLoad(win);
  await pushCustomWidgetsPrefs({ labs: false });
  await loaded;
  // Allow the pref observer to restore focus after the view loads.
  await TestUtils.waitForTick();

  is(
    win.gViewController.currentViewId,
    win.gViewController.defaultViewId,
    "The default view is shown"
  );
  is(
    win.document.activeElement.closest("moz-page-nav-button")?.view,
    "extension",
    "Focus moves to the Extensions button"
  );

  await closeView(win);
  removeWidgets(provider, addons);
});

function holdWidgetsLookup() {
  const entered = Promise.withResolvers();
  const release = Promise.withResolvers();
  const { getAddonsByTypes } = provider;
  provider.getAddonsByTypes = async function (types) {
    if (types?.includes("generatedwidget")) {
      entered.resolve();
      await release.promise;
    }
    return getAddonsByTypes.call(this, types);
  };
  return {
    entered: entered.promise,
    release() {
      provider.getAddonsByTypes = getAddonsByTypes;
      release.resolve();
    },
  };
}

add_task(async function test_labs_off_during_lookup_falls_back() {
  await pushCustomWidgetsPrefs();
  const win = await loadInitialView("extension");
  const lookup = holdWidgetsLookup();
  const staleLoad = win.gViewController.loadView("list/generatedwidget");
  await lookup.entered;
  const loaded = waitForViewLoad(win);
  await pushCustomWidgetsPrefs({ labs: false });
  is(
    win.gViewController.currentViewId,
    win.gViewController.defaultViewId,
    "Turning Labs off switches to the default view before the lookup ends"
  );
  await loaded;
  lookup.release();
  await staleLoad;

  is(
    win.gViewController.currentViewId,
    win.gViewController.defaultViewId,
    "The default view is shown"
  );
  ok(
    !getMain(win).querySelector("custom-widgets-list"),
    "No Custom widgets list is shown"
  );
  await closeView(win);
});
