/* Any copyright is dedicated to the Public Domain.
 * http://creativecommons.org/publicdomain/zero/1.0/ */

"use strict";

loadTestSubscript("head_custom_widgets.js");

let provider;

add_setup(async function () {
  provider = new MockProvider(["generatedwidget"]);
});

function rowNames(list) {
  return Array.from(list.querySelectorAll(".custom-widget-row"), row =>
    row.querySelector(".custom-widget-name").textContent.trim()
  );
}

/**
 * Updates a widget the way the real provider does: a new wrapper with the same
 * id is announced with onInstalled.
 *
 * @param {MockAddon} addon The widget being updated.
 * @param {{name: string, updateDate: Date}} changes
 * @returns {MockAddon} The new wrapper.
 */
function updateWidget(addon, { name, updateDate }) {
  const replacement = new MockAddon(addon.id, name, "generatedwidget");
  replacement.description = addon.description;
  replacement.installDate = addon.installDate;
  replacement.updateDate = updateDate;
  AddonManagerPrivate.callAddonListeners("onInstalled", replacement);
  return replacement;
}

add_task(async function test_install_adds_row_in_order() {
  await pushCustomWidgetsPrefs();
  const [a, c] = createWidgets(provider, [{ name: "A" }, { name: "C" }]);
  const win = await loadInitialView("generatedwidget");
  const list = getList(win);
  Assert.deepEqual(rowNames(list), ["A", "C"], "The list starts sorted");

  const [b] = createWidgets(provider, [{ name: "B" }]);
  AddonManagerPrivate.callAddonListeners("onInstalled", b);
  await list.updateComplete;
  Assert.deepEqual(
    rowNames(list),
    ["A", "B", "C"],
    "The new widget appears in its sorted position"
  );

  await closeView(win);
  removeWidgets(provider, [a, b, c]);
});

add_task(async function test_update_replaces_by_id() {
  await pushCustomWidgetsPrefs();
  const [a, b] = createWidgets(provider, [{ name: "A" }, { name: "B" }]);
  const win = await loadInitialView("generatedwidget");
  const list = getList(win);

  const updateDate = new Date(2026, 11, 1);
  const replacement = updateWidget(a, { name: "Z", updateDate });
  await list.updateComplete;
  Assert.deepEqual(
    rowNames(list),
    ["B", "Z"],
    "The updated widget moves to its new sorted position"
  );
  is(list.querySelectorAll(".custom-widget-row").length, 2, "No row is added");
  ok(list.addons.includes(replacement), "The list holds the new wrapper");
  ok(!list.addons.includes(a), "The list no longer holds the old wrapper");
  is(
    JSON.parse(
      getRow(list, a)
        .querySelector(".custom-widget-status")
        .getAttribute("data-l10n-args")
    ).date,
    updateDate.getTime(),
    "The row shows the update date of the new wrapper"
  );

  await closeView(win);
  removeWidgets(provider, [a, b]);
});

add_task(async function test_update_same_name_changes_one_row() {
  await pushCustomWidgetsPrefs();
  const [first, second] = createWidgets(provider, [
    { name: "To do", id: "1@generated-widget.mozilla.org" },
    { name: "To do", id: "2@generated-widget.mozilla.org" },
  ]);
  const win = await loadInitialView("generatedwidget");
  const list = getList(win);

  updateWidget(second, { name: "Done", updateDate: new Date() });
  await list.updateComplete;
  Assert.deepEqual(
    rowNames(list),
    ["Done", "To do"],
    "Only the updated widget changed"
  );
  is(
    getRow(list, first).querySelector(".custom-widget-name").textContent,
    "To do",
    "The other widget keeps its name"
  );

  await closeView(win);
  removeWidgets(provider, [first, second]);
});

add_task(async function test_uninstall_removes_row() {
  await pushCustomWidgetsPrefs();
  const [a, b] = createWidgets(provider, [{ name: "A" }, { name: "B" }]);
  const win = await loadInitialView("generatedwidget");
  const list = getList(win);

  await a.uninstall();
  await list.updateComplete;
  Assert.deepEqual(rowNames(list), ["B"], "The uninstalled widget is gone");

  await closeView(win);
  removeWidgets(provider, [a, b]);
});

add_task(async function test_card_and_list_swap() {
  await pushCustomWidgetsPrefs();
  const win = await loadInitialView("generatedwidget");
  const list = getList(win);
  ok(list.querySelector("#custom-widgets-promo"), "The card shows when empty");

  const [a] = createWidgets(provider, [{ name: "A" }]);
  AddonManagerPrivate.callAddonListeners("onInstalled", a);
  await list.updateComplete;
  ok(!list.querySelector("#custom-widgets-promo"), "The card is replaced");
  ok(list.querySelector(".custom-widgets-list"), "The list is shown");

  await a.uninstall();
  await list.updateComplete;
  ok(list.querySelector("#custom-widgets-promo"), "The card returns");
  ok(!list.querySelector(".custom-widgets-list"), "The list is removed");

  await closeView(win);
  removeWidgets(provider, [a]);
});

add_task(async function test_other_types_ignored() {
  await pushCustomWidgetsPrefs();
  const win = await loadInitialView("generatedwidget");
  const list = getList(win);

  const extension = {
    id: "other@example.com",
    name: "Other",
    type: "extension",
  };
  AddonManagerPrivate.callAddonListeners("onInstalled", extension);
  await list.updateComplete;
  ok(list.querySelector("#custom-widgets-promo"), "Still the empty card");
  is(list.addons.length, 0, "The extension isn't listed");

  await closeView(win);
});

/**
 * Opens the Custom widgets list while its first lookup is held after it has
 * read the widgets, as when AddonManager still waits on another provider, and
 * runs a change during the hold.
 *
 * @param {Window} win The about:addons window.
 * @param {Function} change Run while the lookup is held.
 * @returns {Promise<void>} Resolves once the list view has loaded.
 */
async function openListWithHeldLookup(win, change) {
  const entered = Promise.withResolvers();
  const release = Promise.withResolvers();
  const { getAddonsByTypes } = provider;
  provider.getAddonsByTypes = async function (types) {
    const result = await getAddonsByTypes.call(this, types);
    if (types?.includes("generatedwidget")) {
      provider.getAddonsByTypes = getAddonsByTypes;
      entered.resolve();
      await release.promise;
    }
    return result;
  };

  const loaded = waitForViewLoad(win);
  win.gViewController.loadView("list/generatedwidget");
  await entered.promise;
  await change();
  release.resolve();
  await loaded;
}

add_task(async function test_install_during_first_lookup() {
  await pushCustomWidgetsPrefs();
  const [a] = createWidgets(provider, [{ name: "A" }]);
  const win = await loadInitialView("extension");

  let b;
  await openListWithHeldLookup(win, () => {
    [b] = createWidgets(provider, [{ name: "B" }]);
    AddonManagerPrivate.callAddonListeners("onInstalled", b);
  });
  Assert.deepEqual(
    rowNames(getList(win)),
    ["A", "B"],
    "A widget installed during the first lookup is listed"
  );

  await closeView(win);
  removeWidgets(provider, [a, b]);
});

add_task(async function test_uninstall_during_first_lookup() {
  await pushCustomWidgetsPrefs();
  const [a, b] = createWidgets(provider, [{ name: "A" }, { name: "B" }]);
  const win = await loadInitialView("extension");

  await openListWithHeldLookup(win, () => a.uninstall());
  Assert.deepEqual(
    rowNames(getList(win)),
    ["B"],
    "A widget removed during the first lookup isn't listed"
  );

  await closeView(win);
  removeWidgets(provider, [a, b]);
});
