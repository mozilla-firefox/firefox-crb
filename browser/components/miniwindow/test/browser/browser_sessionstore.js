/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

const { TabStateFlusher } = ChromeUtils.importESModule(
  "moz-src:///browser/components/sessionstore/TabStateFlusher.sys.mjs"
);

const { SessionStoreBackupResource } = ChromeUtils.importESModule(
  "moz-src:///browser/components/backup/resources/SessionStoreBackupResource.sys.mjs"
);

const EXAMPLE_URL = "https://example.com/";

add_task(async function test_popup_not_saved_by_sessionstore() {
  // Not withNewTab: the tab is physically moved out of this window into the
  // popup, so withNewTab cannot track/clean up its own tab. Manage it here.
  let tab = await BrowserTestUtils.openNewForegroundTab(gBrowser, EXAMPLE_URL);

  let windowCountBefore = JSON.parse(SessionStore.getBrowserState()).windows
    .length;

  let miniWin = await popTabForTest(tab);
  let popup = [...MiniWindowManager._miniwindows][0];

  let windowCountAfter = JSON.parse(SessionStore.getBrowserState()).windows
    .length;
  Assert.equal(
    windowCountAfter,
    windowCountBefore,
    "Popup added zero windows to the saved session state"
  );

  popup.close();
  await BrowserTestUtils.domWindowClosed(miniWin);
  assertNoMiniWindowsOpen();

  removeTestTabs(EXAMPLE_URL);
});

/**
 * @param {object} tabData - a saved tab.
 * @returns {string|undefined} the URL of the history entry the tab was
 *   showing.
 */
function savedTabURL(tabData) {
  return tabData.entries[SessionStore.historyIndex(tabData)]?.url;
}

/**
 * The tabs of mini windows saved in the current browser state, from every
 * window.
 *
 * @returns {object[]}
 */
function savedMiniWindowTabs() {
  let state = JSON.parse(SessionStore.getBrowserState());
  return state.windows.flatMap(w => w.tabs.filter(t => t.miniWindow));
}

/**
 * @param {object} winData - a saved window.
 * @returns {Array<[string, string]>} the URL of each of its test tabs, and
 *   whether it's a regular "tab", or the tab of a "full" or "cropped" mini
 *   window.
 */
function savedTestTabs(winData) {
  return winData.tabs
    .filter(t => savedTabURL(t)?.startsWith(EXAMPLE_URL))
    .map(t => {
      let type = "tab";
      if (t.miniWindow) {
        type = t.miniWindow.cropped ? "cropped" : "full";
      }
      return [savedTabURL(t).slice(EXAMPLE_URL.length), type];
    });
}

add_task(async function test_full_tab_mini_window_saved_under_origin() {
  let tab = await BrowserTestUtils.openNewForegroundTab(
    gBrowser,
    EXAMPLE_URL + "popped"
  );
  await BrowserTestUtils.openNewForegroundTab(gBrowser, EXAMPLE_URL + "after");
  let miniWin = await popWholeTabForTest(tab);
  await TabStateFlusher.flush(miniWin.gBrowser.selectedBrowser);

  await TabStateFlusher.flushWindow(window);

  // Twice, as saving mustn't leave the tab in the open window's own data.
  for (let i = 0; i < 2; i++) {
    let winData = SessionStore.getWindowState(window).windows[0];
    Assert.deepEqual(
      savedTestTabs(winData),
      [
        ["popped", "full"],
        ["after", "tab"],
      ],
      "the mini window's tab is saved once, where it was in its origin window"
    );
    Assert.equal(
      savedTabURL(winData.tabs[winData.selected - 1]),
      EXAMPLE_URL + "after",
      "the selected tab is still the one saved as selected"
    );
  }

  // Validate the state as it's written to disk, like SessionSaver does.
  let result = await SessionStore.validateState(
    JSON.parse(SessionStore.getBrowserState())
  );
  Assert.ok(result?.valid, "the state matches the schema");

  await closeAllMiniWindows();
  removeTestTabs(EXAMPLE_URL);
});

add_task(async function test_mini_window_size_and_position_saved() {
  let tab = await BrowserTestUtils.openNewForegroundTab(
    gBrowser,
    EXAMPLE_URL + "popped"
  );
  let miniWin = await popWholeTabForTest(tab);
  await TabStateFlusher.flush(miniWin.gBrowser.selectedBrowser);

  let [{ miniWindow: entry }] = savedMiniWindowTabs();
  Assert.equal(entry.width, miniWin.outerWidth, "outer width is saved");
  Assert.equal(entry.height, miniWin.outerHeight, "outer height is saved");
  // Positions are saved in desktop pixels, like other windows.
  let cssToDesktop = miniWin.devicePixelRatio / miniWin.desktopToDeviceScale;
  Assert.lessOrEqual(
    Math.abs(entry.screenX - miniWin.screenX * cssToDesktop),
    1,
    "screenX is saved"
  );
  Assert.lessOrEqual(
    Math.abs(entry.screenY - miniWin.screenY * cssToDesktop),
    1,
    "screenY is saved"
  );

  // Validate the state as it's written to disk, like SessionSaver does.
  let state = JSON.parse(SessionStore.getBrowserState());
  let result = await SessionStore.validateState(state);
  Assert.ok(result?.valid, "the state matches the schema");

  delete state.windows.flatMap(w => w.tabs).find(t => t.miniWindow).miniWindow
    .width;
  result = await SessionStore.validateState(state);
  Assert.ok(!result?.valid, "a mini window must have a saved size");

  await closeAllMiniWindows();
  removeTestTabs(EXAMPLE_URL);
});

add_task(async function test_cropped_mini_window_saved_as_cropped() {
  let tab = await BrowserTestUtils.openNewForegroundTab(
    gBrowser,
    CROP_TARGET_URL
  );
  let miniWin = await popTabForTest(tab);
  await TabStateFlusher.flush(miniWin.gBrowser.selectedBrowser);

  let saved = savedMiniWindowTabs();
  Assert.equal(saved.length, 1, "the cropped mini window is saved");
  Assert.equal(
    savedTabURL(saved[0]),
    CROP_TARGET_URL,
    "the cropped mini window's tab is saved"
  );
  Assert.strictEqual(saved[0].miniWindow.cropped, true, "it's marked cropped");

  // Validate the state as it's written to disk, like SessionSaver does.
  let result = await SessionStore.validateState(
    JSON.parse(SessionStore.getBrowserState())
  );
  Assert.ok(result?.valid, "the state matches the schema");

  await closeAllMiniWindows();
  removeTestTabs(TEST_FILE_BASE);
});

add_task(async function test_saved_mini_window_follows_navigation() {
  let tab = await BrowserTestUtils.openNewForegroundTab(
    gBrowser,
    EXAMPLE_URL + "first"
  );
  let miniWin = await popWholeTabForTest(tab);
  let miniBrowser = miniWin.gBrowser.selectedBrowser;
  await TabStateFlusher.flush(miniBrowser);
  // Save once so the origin window is no longer dirty.
  savedMiniWindowTabs();

  let loaded = BrowserTestUtils.browserLoaded(
    miniBrowser,
    false,
    EXAMPLE_URL + "second"
  );
  BrowserTestUtils.startLoadingURIString(miniBrowser, EXAMPLE_URL + "second");
  await loaded;
  await TabStateFlusher.flush(miniBrowser);

  let [entry] = savedMiniWindowTabs();
  Assert.equal(
    savedTabURL(entry),
    EXAMPLE_URL + "second",
    "the saved tab follows navigation in the mini window"
  );

  await closeAllMiniWindows();
  removeTestTabs(EXAMPLE_URL);
});

/**
 * @param {Window} win
 * @param {string} url
 * @returns {Promise<MozTabbrowserTab>}
 */
async function addLoadedTab(win, url) {
  return BrowserTestUtils.openNewForegroundTab(win.gBrowser, url);
}

add_task(async function test_origin_close_saves_mini_windows() {
  let closedWindowCount = SessionStore.getClosedWindowCount();
  let win = await BrowserTestUtils.openNewBrowserWindow();
  await addLoadedTab(win, EXAMPLE_URL + "origin");
  let full = await popWholeTabForTest(
    await addLoadedTab(win, EXAMPLE_URL + "full")
  );
  let croppedTab = await addLoadedTab(win, EXAMPLE_URL + "cropped");
  await addLoadedTab(win, EXAMPLE_URL + "after");
  let cropped = await popTabForTest(croppedTab);

  // Navigate without flushing, so the saved state is only fresh if closing
  // flushes the mini window.
  let fullBrowser = full.gBrowser.selectedBrowser;
  let loaded = BrowserTestUtils.browserLoaded(
    fullBrowser,
    false,
    EXAMPLE_URL + "full-next"
  );
  BrowserTestUtils.startLoadingURIString(
    fullBrowser,
    EXAMPLE_URL + "full-next"
  );
  await loaded;

  let miniWindowsClosed = Promise.all([
    BrowserTestUtils.domWindowClosed(full),
    BrowserTestUtils.domWindowClosed(cropped),
  ]);
  await BrowserTestUtils.closeWindow(win);
  await miniWindowsClosed;
  await waitForNoMiniWindowsOpen();

  Assert.equal(
    SessionStore.getClosedWindowCount(),
    closedWindowCount + 1,
    "the origin window was saved as a closed window"
  );
  let [closedData] = SessionStore.getClosedWindowData();
  Assert.deepEqual(
    savedTestTabs(closedData),
    [
      ["origin", "tab"],
      ["full-next", "full"],
      ["cropped", "cropped"],
      ["after", "tab"],
    ],
    "the mini windows' tabs are saved, flushed, where they were in their origin window"
  );
  Assert.ok(
    !closedData._closedTabs.some(t =>
      savedTabURL(t.state)?.startsWith(EXAMPLE_URL)
    ),
    "the mini windows' tabs aren't saved as closed tabs"
  );

  let restoredWin = SessionStore.undoCloseWindow(0);
  await BrowserTestUtils.waitForEvent(restoredWin, "SSWindowStateReady");
  let restoredMini = await waitForActiveMiniWindow();
  await TestUtils.waitForCondition(
    () =>
      restoredMini.gBrowser.selectedBrowser.currentURI.spec ==
      EXAMPLE_URL + "full-next",
    "undoing the close reopens the full-tab mini window with its page"
  );
  Assert.deepEqual(
    savedTestTabs(SessionStore.getWindowState(restoredWin).windows[0]),
    [
      ["origin", "tab"],
      ["full-next", "full"],
      ["cropped", "tab"],
      ["after", "tab"],
    ],
    "the cropped mini window comes back as a tab, and the full-tab one reopens"
  );
  assertMiniWindowCount(1, "only the full-tab mini window reopens");
  await closeAllMiniWindows();
  await BrowserTestUtils.closeWindow(restoredWin);
  while (SessionStore.getClosedWindowCount() > closedWindowCount) {
    SessionStore.forgetClosedWindow(0);
  }
});

add_task(async function test_origin_with_only_mini_windows_is_saved() {
  let closedWindowCount = SessionStore.getClosedWindowCount();
  let win = await BrowserTestUtils.openNewBrowserWindow();
  let full = await popWholeTabForTest(
    await addLoadedTab(win, EXAMPLE_URL + "only")
  );
  Assert.ok(
    win.gBrowser.tabs.every(
      t => !t.linkedBrowser.currentURI.spec.startsWith("http")
    ),
    "the origin window holds no page worth saving"
  );

  let miniClosed = BrowserTestUtils.domWindowClosed(full);
  await BrowserTestUtils.closeWindow(win);
  await miniClosed;
  await waitForNoMiniWindowsOpen();

  Assert.equal(
    SessionStore.getClosedWindowCount(),
    closedWindowCount + 1,
    "a window whose only page is in a mini window is saved when closed"
  );
  let [closedData] = SessionStore.getClosedWindowData();
  Assert.deepEqual(
    savedTestTabs(closedData),
    [["only", "full"]],
    "its mini window is saved"
  );
  while (SessionStore.getClosedWindowCount() > closedWindowCount) {
    SessionStore.forgetClosedWindow(0);
  }
});

/**
 * @returns {Promise<Window>} the next mini window to finish opening.
 */
async function waitForActiveMiniWindow() {
  let mini;
  await TestUtils.waitForCondition(() => {
    mini = [...MiniWindowManager._miniwindows].find(m => m.state == "active");
    return mini;
  }, "a mini window is open");
  return mini.miniWin;
}

/**
 * @param {string} url
 * @param {object} [miniWindow] - the mini window the tab was saved from.
 * @returns {object} the saved state of a tab showing `url`.
 */
function tabDataFor(url, miniWindow) {
  return {
    miniWindow,
    entries: [
      { url, triggeringPrincipal_base64: E10SUtils.SERIALIZED_SYSTEMPRINCIPAL },
    ],
  };
}

add_task(async function test_restore_reopens_mini_windows() {
  let win = await BrowserTestUtils.openNewBrowserWindow();
  // Somewhere on the same screen as the window, in desktop pixels.
  let cssToDesktop = win.devicePixelRatio / win.desktopToDeviceScale;
  let screenX = Math.round((win.screenX + 50) * cssToDesktop);
  let screenY = Math.round((win.screenY + 50) * cssToDesktop);
  let saved = { cropped: false, width: 400, height: 300, screenX, screenY };

  let restored = BrowserTestUtils.waitForEvent(win, "SSWindowStateReady");
  SessionStore.setWindowState(
    win,
    {
      windows: [
        {
          tabs: [
            tabDataFor(EXAMPLE_URL + "first"),
            tabDataFor(EXAMPLE_URL + "cropped", { ...saved, cropped: true }),
            tabDataFor(EXAMPLE_URL + "mini", saved),
            tabDataFor(EXAMPLE_URL + "last"),
          ],
        },
      ],
    },
    true
  );
  await restored;
  let miniWin = await waitForActiveMiniWindow();
  let miniBrowser = miniWin.gBrowser.selectedBrowser;
  await TestUtils.waitForCondition(
    () => miniBrowser.currentURI.spec == EXAMPLE_URL + "mini",
    "the mini window's tab is restored in it"
  );

  Assert.deepEqual(
    win.gBrowser.tabs
      .map(t => SessionStore.getTabState(t))
      .map(state => savedTabURL(JSON.parse(state))),
    [EXAMPLE_URL + "first", EXAMPLE_URL + "cropped", EXAMPLE_URL + "last"],
    "the full-tab mini window's tab left its origin window, and the cropped one stayed as a tab where it was"
  );
  assertMiniWindowCount(1, "only the full-tab mini window reopens");
  Assert.ok(
    miniBrowser.browsingContext.isMiniWindow,
    "the restored tab is flagged as being in a mini window"
  );
  Assert.equal(miniWin.outerWidth, 400, "the width is restored");
  Assert.equal(miniWin.outerHeight, 300, "the height is restored");
  Assert.lessOrEqual(
    Math.abs(miniWin.screenX * cssToDesktop - screenX),
    1,
    "screenX is restored"
  );
  Assert.lessOrEqual(
    Math.abs(miniWin.screenY * cssToDesktop - screenY),
    1,
    "screenY is restored"
  );
  await TabStateFlusher.flush(miniBrowser);
  Assert.deepEqual(
    savedTestTabs(SessionStore.getWindowState(win).windows[0]),
    [
      ["first", "tab"],
      ["cropped", "tab"],
      ["mini", "full"],
      ["last", "tab"],
    ],
    "the reopened mini window is saved in its place again, and the cropped one as a tab"
  );

  await closeAllMiniWindows();
  await BrowserTestUtils.closeWindow(win);
});

add_task(async function test_restore_mini_windows_as_tabs_when_disabled() {
  await SpecialPowers.pushPrefEnv({
    set: [["browser.mini-window.enabled", false]],
  });
  let saved = { width: 400, height: 300, screenX: 50, screenY: 50 };
  let win = await BrowserTestUtils.openNewBrowserWindow();
  let restored = BrowserTestUtils.waitForEvent(win, "SSWindowStateReady");
  SessionStore.setWindowState(
    win,
    {
      windows: [
        {
          tabs: [
            tabDataFor(EXAMPLE_URL + "first"),
            tabDataFor(EXAMPLE_URL + "mini", { ...saved, cropped: false }),
            tabDataFor(EXAMPLE_URL + "cropped", { ...saved, cropped: true }),
            tabDataFor(EXAMPLE_URL + "selected"),
          ],
          selected: 4,
        },
      ],
    },
    true
  );
  await restored;

  let winData = SessionStore.getWindowState(win).windows[0];
  Assert.deepEqual(
    savedTestTabs(winData),
    [
      ["first", "tab"],
      ["mini", "tab"],
      ["cropped", "tab"],
      ["selected", "tab"],
    ],
    "without mini windows, the mini windows' tabs are restored and saved as tabs"
  );
  Assert.equal(
    savedTabURL(winData.tabs[winData.selected - 1]),
    EXAMPLE_URL + "selected",
    "the selected tab stays selected"
  );
  assertNoMiniWindowsOpen();

  await BrowserTestUtils.closeWindow(win);
  await SpecialPowers.popPrefEnv();
});

/**
 * Close a window with an example.org tab and a mini window.
 *
 * @param {string} url - the mini window's page.
 * @param {object} [options] - for opening the tab to pop.
 */
async function closeWindowWithMiniWindow(url, options) {
  let win = await BrowserTestUtils.openNewBrowserWindow();
  await addLoadedTab(win, "https://example.org/");
  let tab = BrowserTestUtils.addTab(win.gBrowser, url, options);
  await BrowserTestUtils.browserLoaded(tab.linkedBrowser);
  let miniClosed = BrowserTestUtils.domWindowClosed(
    await popWholeTabForTest(tab)
  );
  await BrowserTestUtils.closeWindow(win);
  await miniClosed;
  await waitForNoMiniWindowsOpen();
  Assert.equal(
    savedTestTabs(SessionStore.getClosedWindowData()[0]).length,
    1,
    "the mini window is saved with its closed origin window"
  );
}

add_task(async function test_forgetting_a_site_forgets_its_mini_windows() {
  await closeWindowWithMiniWindow(EXAMPLE_URL + "forget");
  Services.obs.notifyObservers(
    null,
    "browser:purge-session-history-for-domain",
    "example.com"
  );
  let [closedData] = SessionStore.getClosedWindowData();
  Assert.deepEqual(savedTestTabs(closedData), [], "the mini window is gone");
  SessionStore.forgetClosedWindow(0);
});

add_task(async function test_deleting_a_container_forgets_its_mini_windows() {
  await closeWindowWithMiniWindow(EXAMPLE_URL + "container", {
    userContextId: 2,
  });
  Services.obs.notifyObservers(
    null,
    "clear-origin-attributes-data",
    JSON.stringify({ userContextId: 2 })
  );
  let [closedData] = SessionStore.getClosedWindowData();
  Assert.deepEqual(savedTestTabs(closedData), [], "the mini window is gone");
  SessionStore.forgetClosedWindow(0);
});

add_task(async function test_backup_has_no_mini_window_session_storage() {
  let tab = await BrowserTestUtils.openNewForegroundTab(gBrowser, EXAMPLE_URL);
  let miniWin = await popWholeTabForTest(tab);
  let browser = miniWin.gBrowser.selectedBrowser;
  await SpecialPowers.spawn(browser, [], () => {
    content.sessionStorage.setItem("token", "secret");
  });
  await TestUtils.waitForCondition(async () => {
    await TabStateFlusher.flush(browser);
    return savedMiniWindowTabs()[0].storage;
  }, "the mini window's session storage is saved");

  let state = new SessionStoreBackupResource().filterSessionStoreState(
    JSON.parse(SessionStore.getBrowserState())
  );
  let [saved] = state.windows.flatMap(w => w.tabs.filter(t => t.miniWindow));
  Assert.ok(saved, "the mini window is backed up");
  Assert.ok(!saved.storage, "its session storage isn't");

  await closeAllMiniWindows();
  removeTestTabs(EXAMPLE_URL);
});

add_task(async function test_mini_window_of_blank_origin_is_written() {
  let win = await BrowserTestUtils.openNewBrowserWindow();
  let blankTab = win.gBrowser.selectedTab;
  let miniWin = await popWholeTabForTest(
    await addLoadedTab(win, EXAMPLE_URL + "popped")
  );
  await TabStateFlusher.flush(miniWin.gBrowser.selectedBrowser);
  Assert.deepEqual(
    JSON.parse(SessionStore.getTabState(blankTab)).entries,
    [],
    "the origin window's only tab isn't worth writing"
  );

  let state = structuredClone(SessionStore.getCurrentState(true));
  SessionStore.keepOnlyWorthSavingTabs(state);
  Assert.ok(
    state.windows.some(w => w.tabs.some(t => t.miniWindow)),
    "the mini window is still written to disk"
  );

  await closeAllMiniWindows();
  await BrowserTestUtils.closeWindow(win);
});

add_task(async function test_private_mini_window_is_not_saved() {
  let privateWin = await BrowserTestUtils.openNewBrowserWindow({
    private: true,
  });
  let tab = await BrowserTestUtils.openNewForegroundTab(
    privateWin.gBrowser,
    EXAMPLE_URL + "private"
  );
  let closedWindowCount = SessionStore.getClosedWindowCount();

  let miniWin = await popWholeTabForTest(tab);
  Assert.ok(
    PrivateBrowsingUtils.isWindowPrivate(miniWin),
    "a mini window popped from a private window is private"
  );

  [...MiniWindowManager._miniwindows][0].close();
  await BrowserTestUtils.domWindowClosed(miniWin);
  assertNoMiniWindowsOpen();
  Assert.equal(
    SessionStore.getClosedWindowCount(),
    closedWindowCount,
    "closing the private mini window doesn't add a closed window"
  );

  await BrowserTestUtils.closeWindow(privateWin);
  Assert.equal(
    SessionStore.getClosedWindowCount(),
    closedWindowCount,
    "closing the private origin window doesn't add a closed window"
  );
});

add_task(
  async function test_mini_window_does_not_consume_last_window_restore() {
    let closedWindowCount = SessionStore.getClosedWindowCount();
    let win = await BrowserTestUtils.openNewBrowserWindow();
    let pinnedTab = BrowserTestUtils.addTab(
      win.gBrowser,
      EXAMPLE_URL + "pinned"
    );
    await BrowserTestUtils.browserLoaded(pinnedTab.linkedBrowser);
    win.gBrowser.pinTab(pinnedTab);
    await BrowserTestUtils.closeWindow(win);
    Assert.greater(
      SessionStore.getClosedWindowCount(),
      closedWindowCount,
      "the closed window was saved"
    );

    // Sent when the last browser window closes. On macOS the browser keeps
    // running, so the next window opened restores the last closed window.
    Services.obs.notifyObservers(null, "browser-lastwindow-close-granted");

    let tab = await BrowserTestUtils.openNewForegroundTab(
      gBrowser,
      EXAMPLE_URL + "popped"
    );
    let miniWin = await popWholeTabForTest(tab);
    Assert.ok(
      !miniWin.gBrowser.tabs.some(t => t.pinned),
      "the closed window wasn't restored into the mini window"
    );

    let restoredWin = await BrowserTestUtils.openNewBrowserWindow({
      openerWindow: null,
    });
    Assert.ok(
      restoredWin.gBrowser.tabs.some(t => t.pinned),
      "the closed window's pinned tab was restored into the next regular window"
    );

    await BrowserTestUtils.closeWindow(restoredWin);
    [...MiniWindowManager._miniwindows][0].close();
    await BrowserTestUtils.domWindowClosed(miniWin);
    assertNoMiniWindowsOpen();
    while (SessionStore.getClosedWindowCount() > closedWindowCount) {
      SessionStore.forgetClosedWindow(0);
    }
    removeTestTabs(EXAMPLE_URL);
  }
);
