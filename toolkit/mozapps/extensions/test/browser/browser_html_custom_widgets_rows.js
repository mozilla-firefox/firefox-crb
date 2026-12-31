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

add_task(async function test_name_link_is_described_by_status() {
  await pushCustomWidgetsPrefs();
  const addons = createWidgets(provider, [{ name: "One" }, { name: "Two" }]);
  const win = await loadInitialView("generatedwidget");
  const list = getList(win);

  const describedBy = new Set();
  for (const addon of addons) {
    const row = getRow(list, addon);
    const id = row
      .querySelector(".custom-widget-name")
      .getAttribute("aria-describedby");
    ok(id, `${addon.name}: the name link has aria-describedby`);
    is(
      row.querySelector(`#${CSS.escape(id)}`),
      row.querySelector(".custom-widget-status"),
      `${addon.name}: it names the status of the same row`
    );
    describedBy.add(id);
  }
  is(describedBy.size, addons.length, "Each row has its own status id");

  await closeView(win);
  removeWidgets(provider, addons);
});

add_task(async function test_long_name_keeps_menu_button_in_row() {
  await pushCustomWidgetsPrefs();
  const [addon] = createWidgets(provider, [{ name: "W".repeat(75) }]);
  const win = await loadInitialView("generatedwidget");
  const list = getList(win);
  // A narrow list stands in for a narrow window or a high zoom level.
  list.querySelector(".custom-widgets-list").style.width = "250px";

  const row = getRow(list, addon);
  const rowBox = row.getBoundingClientRect();
  const button = row.querySelector(".custom-widget-menu-button");
  const buttonBox = button.getBoundingClientRect();
  const name = row.querySelector(".custom-widget-name");
  const nameBox = name.getBoundingClientRect();
  Assert.lessOrEqual(
    name.scrollWidth,
    name.clientWidth,
    "The name's text fits its box"
  );
  ok(
    buttonBox.left >= rowBox.left && buttonBox.right <= rowBox.right,
    `The context menu button is inside the row (${buttonBox.left}-${buttonBox.right} in ${rowBox.left}-${rowBox.right})`
  );
  ok(
    nameBox.left >= rowBox.left && nameBox.right <= rowBox.right,
    `The name is inside the row (${nameBox.left}-${nameBox.right} in ${rowBox.left}-${rowBox.right})`
  );

  await closeView(win);
  removeWidgets(provider, [addon]);
});

add_task(async function test_menu_button_hover_leaves_name_alone() {
  await pushCustomWidgetsPrefs();
  const [addon] = createWidgets(provider, [{ name: "Hovered" }]);
  const win = await loadInitialView("generatedwidget");
  const row = getRow(getList(win), addon);
  const name = row.querySelector(".custom-widget-name");

  EventUtils.synthesizeMouseAtCenter(
    row.querySelector(".custom-widget-menu-button"),
    { type: "mousemove" },
    win
  );
  await TestUtils.waitForTick();
  is(
    win.getComputedStyle(name).textDecorationLine,
    "none",
    "Hovering the context menu button doesn't underline the name"
  );

  // The pointer position carries over to the next about:addons tab.
  EventUtils.synthesizeMouse(
    win.document.body,
    1,
    1,
    { type: "mousemove" },
    win
  );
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

add_task(async function test_name_looks_like_a_link_on_hover_and_focus() {
  const cases = [
    {
      description: "Hovering the row",
      act(win, row) {
        EventUtils.synthesizeMouseAtCenter(
          row.querySelector(".custom-widget-status"),
          { type: "mousemove" },
          win
        );
      },
    },
    {
      description: "Focusing the name with the keyboard",
      act(win, row) {
        row.querySelector(".custom-widget-name").focus({ focusVisible: true });
      },
    },
  ];
  for (const { description, act } of cases) {
    info(description);
    await pushCustomWidgetsPrefs();
    const [addon] = createWidgets(provider, [{ name: "Linked" }]);
    const win = await loadInitialView("generatedwidget");
    const row = getRow(getList(win), addon);
    const name = row.querySelector(".custom-widget-name");

    // Make sure the pointer isn't left over the row from an earlier test.
    EventUtils.synthesizeMouse(
      win.document.body,
      1,
      1,
      { type: "mousemove" },
      win
    );
    const reference = win.document.createElement("span");
    reference.style.color = "var(--link-color)";
    win.document.body.append(reference);
    const linkColor = win.getComputedStyle(reference).color;
    reference.remove();
    isnot(
      win.getComputedStyle(name).color,
      linkColor,
      `${description}: the name has the text color at rest`
    );
    is(
      win.getComputedStyle(name).textDecorationLine,
      "none",
      `${description}: the name isn't underlined at rest`
    );

    act(win, row);
    await TestUtils.waitForTick();
    is(
      win.getComputedStyle(name).color,
      linkColor,
      `${description}: the name has the link color`
    );
    is(
      win.getComputedStyle(name).textDecorationLine,
      "underline",
      `${description}: the name is underlined`
    );

    // The pointer position carries over to the next about:addons tab.
    EventUtils.synthesizeMouse(
      win.document.body,
      1,
      1,
      { type: "mousemove" },
      win
    );
    await closeView(win);
    removeWidgets(provider, [addon]);
  }
});

add_task(async function test_row_shows_focus_ring_for_name() {
  await pushCustomWidgetsPrefs();
  const [addon] = createWidgets(provider, [{ name: "Ringed" }]);
  const win = await loadInitialView("generatedwidget");
  const row = getRow(getList(win), addon);
  const name = row.querySelector(".custom-widget-name");

  name.focus({ focusVisible: true });
  is(
    win.getComputedStyle(row).outlineStyle,
    "solid",
    "The row shows the focus ring when the name has keyboard focus"
  );
  is(
    win.getComputedStyle(name).outlineStyle,
    "none",
    "The name shows no focus ring of its own"
  );

  name.blur();
  is(
    win.getComputedStyle(row).outlineStyle,
    "none",
    "The row has no focus ring once the name loses focus"
  );

  await closeView(win);
  removeWidgets(provider, [addon]);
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
