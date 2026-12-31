/* Any copyright is dedicated to the Public Domain.
 * http://creativecommons.org/publicdomain/zero/1.0/ */

"use strict";

loadTestSubscript("head_custom_widgets.js");

const { WidgetCreator } = ChromeUtils.importESModule(
  "moz-src:///browser/components/widgets/WidgetCreator.sys.mjs"
);
const { WidgetsController } = ChromeUtils.importESModule(
  "moz-src:///browser/components/widgets/WidgetsController.sys.mjs"
);
const { AddonTestUtils } = ChromeUtils.importESModule(
  "resource://testing-common/AddonTestUtils.sys.mjs"
);
const { sinon } = ChromeUtils.importESModule(
  "resource://testing-common/Sinon.sys.mjs"
);

const DIALOG_URL =
  "chrome://browser/content/widgets/delete-widget-dialog.xhtml";

let provider;
let promptRemoveExtension;

add_setup(async function () {
  provider = new MockProvider(["generatedwidget"]);
  promptRemoveExtension = sinon.spy(
    window.BrowserAddonUI,
    "promptRemoveExtension"
  );
  registerCleanupFunction(() => promptRemoveExtension.restore());
});

/**
 * Stubs the widget creator as if it were editing a widget.
 *
 * @param {?string} widgetId The id of the widget being edited.
 * @returns {object} The sinon sandbox and the stubbed cancel().
 */
function stubCreator(widgetId) {
  const sandbox = sinon.createSandbox();
  sandbox.stub(WidgetCreator, "widgetId").get(() => widgetId);
  const cancel = sandbox.stub(WidgetCreator, "cancel");
  registerCleanupFunction(() => sandbox.restore());
  return { sandbox, cancel };
}

function getDeleteButton(details) {
  return details.querySelector(".custom-widget-delete");
}

async function clickDelete(win, details) {
  const button = getDeleteButton(details);
  ok(button, "The delete button is shown");
  // Accept any subdialog so the test catches an unexpected prompt.
  const opened = BrowserTestUtils.promiseAlertDialogOpen(null, "", {
    isSubDialog: true,
  });
  EventUtils.synthesizeMouseAtCenter(button, {}, win);
  const dialogWin = await opened;
  is(
    dialogWin.document.documentURI,
    DIALOG_URL,
    "The delete widget dialog opens"
  );
  return dialogWin;
}

/**
 * Closes the delete dialog and waits until about:addons has its answer.
 *
 * @param {Window} dialogWin
 * @param {"accept"|"cancel"} button
 * @param {boolean} [clickButton] Clicks the dialog's own button instead of
 *   calling acceptDialog() or cancelDialog().
 * @returns {Promise<void>} Resolves after deleteCustomWidget() has handled the
 *   answer, since it awaits the prompt before this does.
 */
async function closeDialog(dialogWin, button, clickButton = false) {
  const closed = BrowserTestUtils.waitForDialogClose(
    document.getElementById("window-modal-dialog")
  );
  const dialog = dialogWin.document.getElementById("deleteWidgetDialog");
  if (clickButton) {
    dialog.getButton(button).click();
  } else {
    dialog[`${button}Dialog`]();
  }
  await closed;
  await promptRemoveExtension.lastCall.returnValue;
}

function getName(win, addon) {
  return win.document.querySelector(
    `[data-addon-id="${addon.id}"] .custom-widget-name`
  );
}

add_task(async function test_delete_from_detail_page() {
  const cases = [
    {
      description: "Focus moves to the next widget's name",
      names: ["Alpha", "Beta"],
      deleted: 0,
      focused: (win, addons) => getName(win, addons[1]),
    },
    {
      description: "Focus moves to the last row without a next widget",
      names: ["Alpha", "Beta"],
      deleted: 1,
      focused: (win, addons) => getName(win, addons[0]),
    },
    {
      description: "Focus moves to Create a widget when none are left",
      names: ["Solo"],
      deleted: 0,
      focused: win => win.document.getElementById("custom-widgets-create"),
    },
  ];
  for (const { description, names, deleted, focused } of cases) {
    info(description);
    await pushCustomWidgetsPrefs();
    const addons = createWidgets(
      provider,
      names.map(name => ({ name }))
    );
    const addon = addons[deleted];
    const uninstall = sinon.spy(addon, "uninstall");
    const { win, details } = await openDetails(addon);

    const dialogWin = await clickDelete(win, details);
    const loaded = waitForViewLoad(win);
    await closeDialog(dialogWin, "accept");
    is(uninstall.callCount, 1, `${description}: uninstalled once`);
    is(
      win.gViewController.currentViewId,
      LIST_VIEW_ID,
      `${description}: the list is shown`
    );
    await loaded;
    // Allow the delete handler to restore focus after view-loaded.
    await TestUtils.waitForTick();

    const target = focused(win, addons);
    ok(target, `${description}: the focus target exists`);
    is(win.document.activeElement, target, description);

    await closeView(win);
    removeWidgets(provider, addons);
  }
});

add_task(async function test_cancel_changes_nothing() {
  const cases = [
    {
      description: "Cancel with cancelDialog()",
      cancel: dialogWin => closeDialog(dialogWin, "cancel"),
    },
    {
      description: "Cancel with the Cancel button",
      cancel: dialogWin => closeDialog(dialogWin, "cancel", true),
    },
    {
      description: "Cancel with Escape",
      async cancel(dialogWin) {
        const closed = BrowserTestUtils.waitForDialogClose(
          document.getElementById("window-modal-dialog")
        );
        EventUtils.synthesizeKey("KEY_Escape", {}, dialogWin);
        await closed;
      },
    },
  ];
  for (const { description, cancel } of cases) {
    info(description);
    await pushCustomWidgetsPrefs();
    const [addon] = createWidgets(provider, [{ name: "Kept" }]);
    const { sandbox, cancel: cancelEdit } = stubCreator(addon.id);
    const uninstall = sinon.spy(addon, "uninstall");
    const { win, details } = await openDetails(addon);

    const dialogWin = await clickDelete(win, details);
    await cancel(dialogWin);
    await TestUtils.waitForTick();

    const button = getDeleteButton(details);
    is(uninstall.callCount, 0, `${description}: not uninstalled`);
    ok(
      cancelEdit.notCalled,
      `${description}: the pending edit isn't cancelled`
    );
    ok(provider.addons.includes(addon), `${description}: still installed`);
    is(
      win.gViewController.currentViewId,
      detailViewId(addon),
      `${description}: still on the detail page`
    );
    is(
      win.document.activeElement,
      button,
      `${description}: focus is back on the delete button`
    );

    sandbox.restore();
    await closeView(win);
    removeWidgets(provider, [addon]);
  }
});

add_task(async function test_focus_after_delete_same_name() {
  await pushCustomWidgetsPrefs();
  const addons = createWidgets(provider, [
    { name: "To do", id: "a@generated-widget.mozilla.org" },
    { name: "To do", id: "b@generated-widget.mozilla.org" },
    { name: "Zebra" },
  ]);
  const { win, details } = await openDetails(addons[0]);

  const dialogWin = await clickDelete(win, details);
  const loaded = waitForViewLoad(win);
  await closeDialog(dialogWin, "accept");
  is(win.gViewController.currentViewId, LIST_VIEW_ID, "The list is shown");
  await loaded;
  await TestUtils.waitForTick();

  const other = getName(win, addons[1]);
  is(
    win.document.activeElement,
    other,
    "Focus moves to the other widget with the same name, not Zebra"
  );

  await closeView(win);
  removeWidgets(provider, addons);
});

add_task(async function test_pending_edit_cancelled_after_confirm() {
  await pushCustomWidgetsPrefs();
  const [addon] = createWidgets(provider, [{ name: "Being edited" }]);
  const { sandbox, cancel } = stubCreator(addon.id);
  const uninstall = sinon.spy(addon, "uninstall");
  const { win, details } = await openDetails(addon);

  const dialogWin = await clickDelete(win, details);
  ok(cancel.notCalled, "The edit isn't cancelled while the dialog is open");
  const loaded = waitForViewLoad(win);
  await closeDialog(dialogWin, "accept", true);
  is(cancel.callCount, 1, "The edit is cancelled once after accepting");
  is(uninstall.callCount, 1, "The widget is uninstalled once");
  ok(cancel.calledBefore(uninstall), "The edit is cancelled before uninstall");
  await loaded;

  sandbox.restore();
  await closeView(win);
  removeWidgets(provider, [addon]);
});

add_task(async function test_other_edit_untouched() {
  await pushCustomWidgetsPrefs();
  const [addon] = createWidgets(provider, [{ name: "Not edited" }]);
  const { sandbox, cancel } = stubCreator("other@generated-widget.mozilla.org");
  const { win, details } = await openDetails(addon);

  const dialogWin = await clickDelete(win, details);
  const loaded = waitForViewLoad(win);
  await closeDialog(dialogWin, "accept");
  ok(!provider.addons.includes(addon), "The widget is uninstalled");
  ok(cancel.notCalled, "An edit of another widget isn't cancelled");
  await loaded;

  sandbox.restore();
  await closeView(win);
});

function promiseUninstalled(addon) {
  return AddonTestUtils.promiseAddonEvent(
    "onUninstalled",
    removed => removed.id == addon.id
  );
}

add_task(async function test_turned_off_while_dialog_open() {
  await pushCustomWidgetsPrefs();
  const [addon] = createWidgets(provider, [{ name: "Turned off" }]);
  const uninstall = sinon.spy(addon, "uninstall");
  const { win, details } = await openDetails(addon);

  const dialogWin = await clickDelete(win, details);
  const loaded = waitForViewLoad(win);
  await pushCustomWidgetsPrefs({ labs: false });
  await loaded;
  const uninstalled = promiseUninstalled(addon);
  await closeDialog(dialogWin, "accept");
  is(uninstall.callCount, 1, "The widget is uninstalled once");
  await uninstalled;
  // Allow the delete handler to finish before closing the window.
  await TestUtils.waitForTick();

  is(
    win.gViewController.currentViewId,
    win.gViewController.defaultViewId,
    "The page shows the default view"
  );

  await closeView(win);
});

add_task(async function test_cancel_after_removed_elsewhere() {
  const cases = [
    {
      description: "Detail page",
      async open(addon) {
        const { win, details } = await openDetails(addon);
        const button = getDeleteButton(details);
        const dialogWin = await clickDelete(win, details);
        return { win, button, dialogWin };
      },
      async remove(win, addon) {
        const loaded = waitForViewLoad(win);
        removeWidgets(provider, [addon]);
        await loaded;
      },
    },
    {
      description: "Context menu",
      async open(addon) {
        const { win } = await openList();
        const button = getMenuButton(win, addon);
        await openMenu(win, addon, false);
        const dialogWin = await chooseDelete(win, addon, false);
        return { win, button, dialogWin };
      },
      async remove(win, addon) {
        removeWidgets(provider, [addon]);
        await getList(win).updateComplete;
      },
    },
  ];
  for (const { description, open, remove } of cases) {
    info(description);
    await pushCustomWidgetsPrefs();
    const [addon] = createWidgets(provider, [{ name: "Removed" }]);
    const { win, button, dialogWin } = await open(addon);
    const focus = sinon.spy(button, "focus");

    await remove(win, addon);
    ok(!button.isConnected, `${description}: the opener is removed`);
    await closeDialog(dialogWin, "cancel");
    await TestUtils.waitForTick();

    ok(focus.notCalled, `${description}: the removed opener isn't focused`);
    is(
      win.document.activeElement,
      win.document.getElementById("custom-widgets-create"),
      `${description}: focus moves to Create a widget in the list`
    );

    await closeView(win);
  }
});

async function openList() {
  const win = await loadInitialView("generatedwidget");
  const list = getList(win);
  await list.updateComplete;
  return { win, list };
}

function getMenuButton(win, addon) {
  return win.document.querySelector(
    `[data-addon-id="${addon.id}"] .custom-widget-menu-button`
  );
}

function getMenuItem(win, addon, action) {
  return win.document.querySelector(
    `[data-addon-id="${addon.id}"] panel-item[action="${action}"]`
  );
}

/**
 * Opens a row's context menu.
 *
 * @param {Window} win
 * @param {MockAddon} addon
 * @param {boolean} keyboard Opens with Enter instead of a click.
 * @returns {Promise<Element>} The panel-list that opened.
 */
async function openMenu(win, addon, keyboard) {
  const button = getMenuButton(win, addon);
  ok(button, `${addon.name} has a context menu button`);
  const panel = win.document.querySelector(
    `[data-addon-id="${addon.id}"] panel-list`
  );
  const shown = BrowserTestUtils.waitForEvent(panel, "shown");
  if (keyboard) {
    button.focus();
    EventUtils.synthesizeKey("KEY_Enter", {}, win);
  } else {
    EventUtils.synthesizeMouseAtCenter(button, {}, win);
  }
  await shown;
  return panel;
}

/**
 * Chooses Delete in an open context menu and waits for the dialog.
 *
 * @param {Window} win
 * @param {MockAddon} addon
 * @param {boolean} keyboard Chooses with the arrow keys and Enter.
 * @returns {Promise<Window>} The dialog window.
 */
async function chooseDelete(win, addon, keyboard) {
  const opened = BrowserTestUtils.promiseAlertDialogOpen(null, "", {
    isSubDialog: true,
  });
  if (keyboard) {
    EventUtils.synthesizeKey("KEY_ArrowDown", {}, win);
    is(
      win.document.activeElement,
      getMenuItem(win, addon, "delete"),
      "Delete is focused"
    );
    EventUtils.synthesizeKey("KEY_Enter", {}, win);
  } else {
    EventUtils.synthesizeMouseAtCenter(
      getMenuItem(win, addon, "delete"),
      {},
      win
    );
  }
  const dialogWin = await opened;
  is(
    dialogWin.document.documentURI,
    DIALOG_URL,
    "The delete widget dialog opens"
  );
  return dialogWin;
}

add_task(async function test_menu_button_name() {
  await pushCustomWidgetsPrefs();
  const [addon] = createWidgets(provider, [{ name: "Plant tracker" }]);
  const { win } = await openList();
  const button = getMenuButton(win, addon);
  ok(button, "The row has a context menu button");

  Assert.deepEqual(
    win.document.l10n.getAttributes(button),
    { id: "custom-widgets-menu-button", args: { name: addon.name } },
    "The context menu button's name is made from the widget's name"
  );
  getName(win, addon).focus();
  EventUtils.synthesizeKey("KEY_Tab", {}, win);
  is(
    win.document.activeElement,
    button,
    "The context menu button is the tab stop after the name"
  );

  await closeView(win);
  removeWidgets(provider, [addon]);
});

add_task(async function test_menu_does_not_open_detail() {
  await pushCustomWidgetsPrefs();
  const [addon] = createWidgets(provider, [{ name: "Menu" }]);
  const { win } = await openList();

  const panel = win.document.querySelector(
    `[data-addon-id="${addon.id}"] panel-list`
  );
  const shown = BrowserTestUtils.waitForEvent(panel, "shown");
  EventUtils.synthesizeMouseAtCenter(getMenuButton(win, addon), {}, win);
  // A click reaching the row handler would already have changed currentViewId.
  is(
    win.gViewController.currentViewId,
    LIST_VIEW_ID,
    "Clicking the context menu button doesn't leave the list"
  );
  await shown;
  ok(panel.open, "The context menu is open");

  const hidden = BrowserTestUtils.waitForEvent(panel, "hidden");
  EventUtils.synthesizeKey("KEY_Escape", {}, win);
  await hidden;
  await closeView(win);
  removeWidgets(provider, [addon]);
});

add_task(async function test_menu_keyboard() {
  await pushCustomWidgetsPrefs();
  const [addon] = createWidgets(provider, [{ name: "Keys" }]);
  const { win } = await openList();
  const panel = await openMenu(win, addon, true);

  is(
    win.document.activeElement,
    getMenuItem(win, addon, "manage"),
    "Manage is focused first"
  );
  EventUtils.synthesizeKey("KEY_ArrowDown", {}, win);
  is(
    win.document.activeElement,
    getMenuItem(win, addon, "delete"),
    "ArrowDown moves to Delete"
  );
  const hidden = BrowserTestUtils.waitForEvent(panel, "hidden");
  EventUtils.synthesizeKey("KEY_Escape", {}, win);
  await hidden;
  is(
    win.document.activeElement,
    getMenuButton(win, addon),
    "Escape returns focus to the context menu button"
  );

  await closeView(win);
  removeWidgets(provider, [addon]);
});

add_task(async function test_manage_shows_widget() {
  await pushCustomWidgetsPrefs();
  const addons = createWidgets(provider, [
    { name: "Digit", id: "0d1e2f3a-4b5c@generated-widget.mozilla.org" },
    { name: "Letter", id: "a1b2c3d4-e5f6@generated-widget.mozilla.org" },
  ]);
  const show = sinon.stub(WidgetsController, "showWidget").resolves(true);
  try {
    for (const addon of addons) {
      const { win } = await openList();
      try {
        const panel = await openMenu(win, addon, false);
        ok(
          panel.closest(`[data-addon-id="${addon.id}"]`),
          `${addon.name}: its own context menu opens`
        );

        show.resetHistory();
        const hidden = BrowserTestUtils.waitForEvent(panel, "hidden");
        EventUtils.synthesizeMouseAtCenter(
          getMenuItem(win, addon, "manage"),
          {},
          win
        );
        await hidden;
        is(show.callCount, 1, `${addon.name}: Manage shows the widget once`);
        is(
          win.gViewController.currentViewId,
          LIST_VIEW_ID,
          `${addon.name}: Manage stays on the list`
        );
        Assert.deepEqual(
          show.firstCall?.args,
          [window, addon.id],
          `${addon.name}: Manage shows that widget in the Custom Widgets sidebar of this window`
        );
      } finally {
        await closeView(win);
      }
    }
  } finally {
    show.restore();
    removeWidgets(provider, addons);
  }
});

add_task(async function test_manage_after_menu_hides() {
  await pushCustomWidgetsPrefs();
  const [addon] = createWidgets(provider, [{ name: "Later" }]);
  const show = sinon.stub(WidgetsController, "showWidget");
  try {
    for (const keyboard of [true, false]) {
      const description = keyboard ? "Keyboard" : "Pointer";
      info(description);
      const { win } = await openList();
      try {
        const panel = await openMenu(win, addon, keyboard);
        ok(panel.open, `${description}: the context menu is open`);

        show.resetHistory();
        const { promise, resolve } = Promise.withResolvers();
        show.callsFake(() => {
          resolve({
            open: panel.open,
            focused: win.document.activeElement,
          });
          return Promise.resolve(true);
        });
        const manage = getMenuItem(win, addon, "manage");
        if (keyboard) {
          is(
            win.document.activeElement,
            manage,
            `${description}: Manage is focused`
          );
          EventUtils.synthesizeKey("KEY_Enter", {}, win);
        } else {
          EventUtils.synthesizeMouseAtCenter(manage, {}, win);
        }
        const { open, focused } = await promise;

        ok(!open, `${description}: the context menu is closed before Manage`);
        if (keyboard) {
          is(
            focused,
            getMenuButton(win, addon),
            `${description}: the context menu button has focus back before Manage`
          );
        }
        is(show.callCount, 1, `${description}: Manage shows the widget once`);
        Assert.deepEqual(
          show.firstCall.args,
          [window, addon.id],
          `${description}: Manage shows that widget in this window`
        );
        is(
          win.gViewController.currentViewId,
          LIST_VIEW_ID,
          `${description}: Manage stays on the list`
        );
      } finally {
        await closeView(win);
      }
    }
  } finally {
    show.restore();
    removeWidgets(provider, [addon]);
  }
});

add_task(async function test_delete_from_menu_focus() {
  const cases = [
    {
      description: "Focus moves to the next widget's name",
      names: ["Alpha", "Beta"],
      deleted: 0,
      focused: (win, addons) => getName(win, addons[1]),
    },
    {
      description: "Focus moves to the previous name after the last row",
      names: ["Alpha", "Beta"],
      deleted: 1,
      focused: (win, addons) => getName(win, addons[0]),
    },
    {
      description: "Focus moves to Create a widget when none are left",
      names: ["Solo"],
      deleted: 0,
      focused: win => win.document.getElementById("custom-widgets-create"),
    },
  ];
  for (const { description, names, deleted, focused } of cases) {
    info(description);
    await pushCustomWidgetsPrefs();
    const addons = createWidgets(
      provider,
      names.map(name => ({ name }))
    );
    const addon = addons[deleted];
    const uninstall = sinon.spy(addon, "uninstall");
    const { win, list } = await openList();

    await openMenu(win, addon, false);
    const dialogWin = await chooseDelete(win, addon, false);
    const uninstalled = promiseUninstalled(addon);
    await closeDialog(dialogWin, "accept");
    is(uninstall.callCount, 1, `${description}: uninstalled once`);
    await uninstalled;
    await list.updateComplete;
    await TestUtils.waitForTick();

    is(
      win.gViewController.currentViewId,
      LIST_VIEW_ID,
      `${description}: the list is shown`
    );
    const target = focused(win, addons);
    ok(target, `${description}: the focus target exists`);
    is(win.document.activeElement, target, description);

    await closeView(win);
    removeWidgets(provider, addons);
  }
});

add_task(async function test_cancel_from_menu_focus() {
  for (const keyboard of [true, false]) {
    const description = keyboard ? "Keyboard" : "Pointer";
    info(description);
    await pushCustomWidgetsPrefs();
    const [addon] = createWidgets(provider, [{ name: "Kept" }]);
    const uninstall = sinon.spy(addon, "uninstall");
    const { win } = await openList();

    await openMenu(win, addon, keyboard);
    const dialogWin = await chooseDelete(win, addon, keyboard);
    await closeDialog(dialogWin, "cancel");
    await TestUtils.waitForTick();

    is(uninstall.callCount, 0, `${description}: not uninstalled`);
    is(
      win.document.activeElement,
      getMenuButton(win, addon),
      `${description}: focus is back on the context menu button`
    );

    await closeView(win);
    removeWidgets(provider, [addon]);
  }
});
