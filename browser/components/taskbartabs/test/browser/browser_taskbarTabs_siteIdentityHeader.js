/* Any copyright is dedicated to the Public Domain.
 * http://creativecommons.org/publicdomain/zero/1.0/ */
"use strict";

ChromeUtils.defineESModuleGetters(this, {
  TaskbarTabs: "moz-src:///browser/components/taskbartabs/TaskbarTabs.sys.mjs",
  TaskbarTabsPin:
    "moz-src:///browser/components/taskbartabs/TaskbarTabsPin.sys.mjs",
  sinon: "resource://testing-common/Sinon.sys.mjs",
});

const kAppName = "Site Identity Test App";
const kExtensionId = "site-identity-header@mochi.test";
const kWidgetId = "site-identity-header_mochi_test-browser-action";

sinon.stub(TaskbarTabsPin, "pinTaskbarTab").resolves({});
sinon.stub(TaskbarTabsPin, "unpinTaskbarTab");

registerCleanupFunction(async function cleanup() {
  sinon.restore();
  await TaskbarTabs.resetForTests();
});

async function openApp(aHeaderVersion = 1) {
  await SpecialPowers.pushPrefEnv({
    set: [["browser.taskbarTabs.header.version", aHeaderVersion]],
  });
  const tt = await createTaskbarTab(
    TaskbarTabs,
    Services.io.newURI("https://example.com/"),
    0,
    { manifest: { name: kAppName } }
  );
  const win = await TaskbarTabs.openWindow(tt);
  await BrowserTestUtils.firstBrowserLoaded(win);
  return { tt, win };
}

async function closeApp({ tt, win }) {
  await BrowserTestUtils.closeWindow(win);
  await TaskbarTabs.removeTaskbarTab(tt.id);
  await SpecialPowers.popPrefEnv();
}

async function navigate(aWin, aUrl) {
  const browser = aWin.gBrowser.selectedBrowser;
  const loaded = BrowserTestUtils.browserLoaded(browser, false, aUrl);
  BrowserTestUtils.startLoadingURIString(browser, aUrl);
  await loaded;
}

add_task(async function test_name_replaces_url() {
  const app = await openApp();
  const doc = app.win.document;

  ok(
    doc.documentElement.hasAttribute("taskbartabheader"),
    "The site identity header is on"
  );
  is(
    app.win.getComputedStyle(app.win.gURLBar.inputField).display,
    "none",
    "The URL text field is hidden"
  );
  ok(
    !doc.getElementById("nav-bar").hasAttribute("context"),
    "Right-click on the header doesn't open the toolbar menu"
  );

  const name = doc.getElementById("taskbar-tabs-site-name");
  await TestUtils.waitForCondition(
    () => name.textContent === kAppName,
    "The header shows the app's name"
  );
  ok(
    doc
      .getElementById("taskbar-tabs-site-identity")
      .contains(doc.getElementById("taskbar-tabs-favicon")),
    "The app icon sits next to the name"
  );

  await closeApp(app);
});

add_task(async function test_origin_shown_outside_scope() {
  const app = await openApp();
  const origin = app.win.document.getElementById("taskbar-tabs-site-origin");

  await TestUtils.waitForCondition(
    () =>
      app.win.document.getElementById("taskbar-tabs-site-name").textContent ===
      kAppName
  );
  ok(origin.hidden, "No origin on the app's own site");

  await navigate(app.win, "https://www.example.com/");
  ok(origin.hidden, "No origin on another host in the same base domain");

  await navigate(app.win, "https://example.org/");
  ok(!origin.hidden, "The origin shows outside the app's scope");
  is(origin.textContent, "example.org", "The origin names the current site");

  await navigate(app.win, "https://example.com/");
  ok(origin.hidden, "The origin hides again back in scope");

  await closeApp(app);
});

add_task(async function test_accel_l_copies_link() {
  const app = await openApp();

  await SimpleTest.promiseClipboardChange("https://example.com/", () => {
    app.win.focus();
    EventUtils.synthesizeKey("l", { accelKey: true }, app.win);
  });
  ok(!app.win.gURLBar.focused, "The hidden URL field doesn't take focus");

  await closeApp(app);
});

add_task(async function test_pinned_extension_listed_in_panel() {
  const extension = ExtensionTestUtils.loadExtension({
    manifest: {
      browser_specific_settings: { gecko: { id: kExtensionId } },
      browser_action: { default_area: "navbar", default_popup: "popup.html" },
    },
    files: { "popup.html": "<!DOCTYPE html><p>popup</p>" },
    useAddonManager: "temporary",
  });
  await extension.startup();

  const app = await openApp();
  const { win } = app;
  const node = win.document.getElementById(kWidgetId);

  is(
    win.getComputedStyle(node).display,
    "none",
    "The pinned extension isn't shown in the header"
  );

  const panel = win.gUnifiedExtensions.panel;
  const shown = BrowserTestUtils.waitForEvent(panel, "popupshown");
  await win.gUnifiedExtensions.togglePanel();
  await shown;

  is(
    node.parentElement.id,
    "overflowed-extensions-list",
    "The pinned extension is listed in the extensions panel"
  );
  is(
    CustomizableUI.getPlacementOfWidget(kWidgetId).area,
    CustomizableUI.AREA_NAVBAR,
    "The extension stays pinned"
  );

  const menu = win.document.getElementById("unified-extensions-context-menu");
  const menuShown = BrowserTestUtils.waitForEvent(menu, "popupshown");
  node.querySelector(".unified-extensions-item-menu-button").click();
  await menuShown;
  for (const cls of ["pin-to-toolbar", "move-widget-up", "move-widget-down"]) {
    ok(
      menu.querySelector(`.unified-extensions-context-menu-${cls}`).hidden,
      `${cls} isn't offered in a Taskbar Tab`
    );
  }
  const menuHidden = BrowserTestUtils.waitForEvent(menu, "popuphidden");
  menu.hidePopup();
  await menuHidden;

  const hidden = BrowserTestUtils.waitForEvent(panel, "popuphidden");
  panel.hidePopup();
  await hidden;

  const regular = window.document.getElementById(kWidgetId);
  is(
    regular.parentElement.id,
    "nav-bar-customization-target",
    "Regular windows still show the extension in the toolbar"
  );

  await closeApp(app);
  await extension.unload();
});

add_task(async function test_version_0_keeps_url_field() {
  const app = await openApp(0);
  const doc = app.win.document;

  ok(
    !doc.documentElement.hasAttribute("taskbartabheader"),
    "The site identity header is off"
  );
  ok(
    !doc.getElementById("taskbar-tabs-site-identity"),
    "No site identity element is created"
  );
  is(
    doc.getElementById("nav-bar").getAttribute("context"),
    "toolbar-context-menu",
    "The toolbar menu is still attached"
  );

  await closeApp(app);
});
