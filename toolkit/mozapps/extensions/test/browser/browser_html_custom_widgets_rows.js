/* Any copyright is dedicated to the Public Domain.
 * http://creativecommons.org/publicdomain/zero/1.0/ */

"use strict";

loadTestSubscript("head_custom_widgets.js");

const { sinon } = ChromeUtils.importESModule(
  "resource://testing-common/Sinon.sys.mjs"
);

let provider;

add_setup(async function () {
  provider = new MockProvider(["generatedwidget"]);
  await WidgetManager.readyPromise;
});

function getStatus(list, addon) {
  return list.querySelector(
    `[data-addon-id="${addon.id}"] .custom-widget-status`
  );
}

add_task(async function test_status_line_per_location() {
  await pushCustomWidgetsPrefs();
  const updateDate = new Date(2026, 5, 14);
  const [home, side, none] = createWidgets(provider, [
    { name: "Home", updateDate },
    { name: "Side", updateDate },
    { name: "None", updateDate },
  ]);
  registerWidget(home, true);
  registerWidget(side, false);
  const win = await loadInitialView("generatedwidget");
  const list = getList(win);

  for (const [addon, l10nId] of [
    [home, "custom-widgets-row-homepage"],
    [side, "custom-widgets-row-sidebar"],
    [none, "custom-widgets-row-updated"],
  ]) {
    const status = getStatus(list, addon);
    is(
      status.getAttribute("data-l10n-id"),
      l10nId,
      `${addon.name} has the ${l10nId} status`
    );
    is(
      JSON.parse(status.getAttribute("data-l10n-args")).date,
      updateDate.getTime(),
      `${addon.name} passes its update date`
    );
  }

  await closeView(win);
  unregisterWidget(home);
  unregisterWidget(side);
  removeWidgets(provider, [home, side, none]);
});

add_task(async function test_location_follows_widget_manager() {
  await pushCustomWidgetsPrefs();
  const [addon] = createWidgets(provider, [{ name: "Mover" }]);
  const widget = registerWidget(addon, true);
  const win = await loadInitialView("generatedwidget");
  const list = getList(win);
  const statusId = () => getStatus(list, addon).getAttribute("data-l10n-id");
  is(statusId(), "custom-widgets-row-homepage", "Starts on the homepage");

  widget.enabled = false;
  await list.updateComplete;
  is(statusId(), "custom-widgets-row-sidebar", "Moves to the sidebar");

  unregisterWidget(addon);
  await list.updateComplete;
  is(statusId(), "custom-widgets-row-updated", "Falls back to updated only");

  await closeView(win);
  removeWidgets(provider, [addon]);
});

add_task(async function test_rows_are_boxes() {
  await pushCustomWidgetsPrefs();
  const addons = createWidgets(provider, [{ name: "One" }, { name: "Two" }]);
  const win = await loadInitialView("generatedwidget");
  const list = getList(win);

  const [first, second] = addons.map(addon => getRow(list, addon));
  const style = win.getComputedStyle(first);
  is(style.borderBlockStartStyle, "solid", "A row has a border");
  isnot(style.borderBlockStartWidth, "0px", "The border has a width");
  isnot(style.borderStartStartRadius, "0px", "The corners are rounded");
  isnot(
    style.backgroundColor,
    "rgba(0, 0, 0, 0)",
    "A row has a background color"
  );
  Assert.greater(
    second.getBoundingClientRect().top,
    first.getBoundingClientRect().bottom,
    "The rows are apart"
  );

  await closeView(win);
  removeWidgets(provider, addons);
});

add_task(async function test_other_widget_changes_ignored() {
  await pushCustomWidgetsPrefs();
  const [listed] = createWidgets(provider, [{ name: "Listed" }]);
  const win = await loadInitialView("generatedwidget");
  const list = getList(win);
  const spy = sinon.spy(list, "requestUpdate");

  const other = {
    id: "unlisted@generated-widget.mozilla.org",
    name: "Unlisted",
  };
  const widget = registerWidget(other, true);
  widget.enabled = false;
  unregisterWidget(other);
  is(spy.callCount, 0, "Changes to an unlisted widget request no update");

  registerWidget(listed, true);
  ok(spy.called, "A change to a listed widget requests an update");
  unregisterWidget(listed);

  spy.restore();
  await closeView(win);
  removeWidgets(provider, [listed]);
});
