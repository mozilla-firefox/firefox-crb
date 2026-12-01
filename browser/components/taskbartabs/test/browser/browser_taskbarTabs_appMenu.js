/* Any copyright is dedicated to the Public Domain.
 * http://creativecommons.org/publicdomain/zero/1.0/ */
"use strict";

/* global browser */

ChromeUtils.defineESModuleGetters(this, {
  TaskbarTabs: "moz-src:///browser/components/taskbartabs/TaskbarTabs.sys.mjs",
  TaskbarTabsPin:
    "moz-src:///browser/components/taskbartabs/TaskbarTabsPin.sys.mjs",
  sinon: "resource://testing-common/Sinon.sys.mjs",
});

const kAppName = "App Menu Test App";
const kExtensionId = "app-menu@mochi.test";
const kWidgetId = "app-menu_mochi_test-browser-action";

sinon.stub(TaskbarTabsPin, "pinTaskbarTab").resolves({});
sinon.stub(TaskbarTabsPin, "unpinTaskbarTab");

registerCleanupFunction(async function cleanup() {
  sinon.restore();
  await TaskbarTabs.resetForTests();
});

add_setup(async function setup() {
  await SpecialPowers.pushPrefEnv({
    set: [["browser.taskbarTabs.header.version", 2]],
  });
});

async function openApp() {
  const tt = await createTaskbarTab(
    TaskbarTabs,
    Services.io.newURI("https://example.com/"),
    0,
    { manifest: { name: kAppName } }
  );
  const win = await TaskbarTabs.openWindow(tt);
  await BrowserTestUtils.firstBrowserLoaded(win);
  await TestUtils.waitForCondition(
    () =>
      win.document.getElementById("taskbar-tabs-site-name").textContent ===
      kAppName
  );
  return { tt, win };
}

async function closeApp({ tt, win }) {
  await BrowserTestUtils.closeWindow(win);
  await TaskbarTabs.removeTaskbarTab(tt.id);
}

async function openMenu(aWin) {
  const button = aWin.document.getElementById("unified-extensions-button");
  EventUtils.synthesizeMouseAtCenter(button, {}, aWin);
  const panel = await TestUtils.waitForCondition(() => {
    const p = aWin.document.getElementById("taskbar-tabs-menu-panel");
    return p?.state == "open" && p;
  }, "The app menu opens");
  return panel;
}

async function closeMenu(aPanel) {
  const hidden = BrowserTestUtils.waitForEvent(aPanel, "popuphidden");
  aPanel.hidePopup();
  await hidden;
}

function isVisible(aElement) {
  return !!aElement && BrowserTestUtils.isVisible(aElement);
}

add_task(async function test_header_buttons() {
  const app = await openApp();
  const doc = app.win.document;

  is(
    doc.documentElement.getAttribute("taskbartabheader"),
    "2",
    "The app menu header is on"
  );
  ok(
    !isVisible(doc.getElementById("PanelUI-button")),
    "The Firefox menu button is hidden"
  );
  ok(
    isVisible(doc.getElementById("unified-extensions-button")),
    "The extensions button is shown as the app menu"
  );
  for (const id of [
    "reader-mode-button",
    "picture-in-picture-button",
    "translations-button",
    "urlbar-zoom-button",
    "taskbar-tabs-button",
  ]) {
    is(
      app.win.getComputedStyle(doc.getElementById(id)).display,
      "none",
      `${id} moves into the app menu`
    );
  }

  await closeApp(app);
});

add_task(async function test_menu_items() {
  const app = await openApp();
  const doc = app.win.document;
  const panel = await openMenu(app.win);

  is(
    doc.getElementById("taskbar-tabs-menu-app-name").value,
    kAppName,
    "The menu header shows the app name"
  );
  is(
    doc.getElementById("taskbar-tabs-menu-app-origin").value,
    "example.com",
    "The menu header shows the origin"
  );
  for (const id of [
    "taskbar-tabs-menu-copy-link",
    "taskbar-tabs-menu-open-in-firefox",
    "taskbar-tabs-menu-send-to-device",
    "appMenu-zoom-controls",
    "taskbar-tabs-menu-find",
    "taskbar-tabs-menu-print",
    "taskbar-tabs-menu-extensions",
    "taskbar-tabs-menu-new-tab",
    "taskbar-tabs-menu-firefox",
    "taskbar-tabs-menu-remove",
  ]) {
    ok(isVisible(doc.getElementById(id)), `${id} is in the app menu`);
  }
  ok(
    !isVisible(doc.getElementById("taskbar-tabs-menu-picture-in-picture")),
    "Picture-in-Picture only shows when the page supports it"
  );

  await closeMenu(panel);
  await closeApp(app);
});

add_task(async function test_copy_link_and_open_in_firefox() {
  const app = await openApp();
  const doc = app.win.document;

  let panel = await openMenu(app.win);
  await SimpleTest.promiseClipboardChange("https://example.com/", () => {
    doc.getElementById("taskbar-tabs-menu-copy-link").click();
  });

  panel = await openMenu(app.win);
  const newTab = BrowserTestUtils.waitForNewTab(
    window.gBrowser,
    "https://example.com/"
  );
  doc.getElementById("taskbar-tabs-menu-open-in-firefox").click();
  const tab = await newTab;
  is(
    app.win.gBrowser.currentURI.spec,
    "https://example.com/",
    "The app stays on its page"
  );
  is(panel.state, "closed", "The menu closes");
  BrowserTestUtils.removeTab(tab);

  await closeApp(app);
});

add_task(async function test_extensions_subview() {
  const extension = ExtensionTestUtils.loadExtension({
    manifest: {
      browser_specific_settings: { gecko: { id: kExtensionId } },
      browser_action: { default_area: "navbar", default_popup: "popup.html" },
    },
    files: { "popup.html": "<!DOCTYPE html><p>popup</p>" },
    background() {
      browser.browserAction.setBadgeText({ text: "3" });
      browser.test.sendMessage("badged");
    },
    useAddonManager: "temporary",
  });
  await extension.startup();
  await extension.awaitMessage("badged");

  const app = await openApp();
  const doc = app.win.document;
  const button = doc.getElementById("unified-extensions-button");
  await TestUtils.waitForCondition(
    () => button.hasAttribute("taskbartab-badge"),
    "The app menu shows a dot while an extension has a badge"
  );

  const panel = await openMenu(app.win);
  const view = doc.getElementById("unified-extensions-view");
  const shown = BrowserTestUtils.waitForEvent(view, "ViewShown");
  doc.getElementById("taskbar-tabs-menu-extensions").click();
  await shown;
  ok(
    view.contains(doc.getElementById(kWidgetId)),
    "The pinned extension is listed in the app menu's Extensions view"
  );
  is(
    doc.getElementById(kWidgetId).getAttribute("cui-anchorid"),
    "unified-extensions-button",
    "Its popup anchors to the app menu button"
  );

  await closeMenu(panel);
  await closeApp(app);
  await extension.unload();
});
