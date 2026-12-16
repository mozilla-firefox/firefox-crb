/* Any copyright is dedicated to the Public Domain.
 * http://creativecommons.org/publicdomain/zero/1.0/ */

"use strict";

const BASE_URL = "https://example.com/";
const LARGE_URL = BASE_URL + "?large";
const LARGE_VALUE = "b".repeat(2048);
const LIMIT_PREF = "browser.sessionstore.history_state_limit";

async function getSavedEntries(url) {
  const { windows } = JSON.parse(await promiseRecoveryFileContents());
  let savedTab = windows
    .flatMap(win => win.tabs)
    .find(tab => tab.entries.some(entry => entry.url == url));
  Assert.ok(savedTab, `The recovery file contains a tab with URL ${url}`);
  return savedTab.entries;
}

async function checkLargeState(browser, message) {
  await SpecialPowers.spawn(
    browser,
    [LARGE_VALUE, message],
    (expected, msg) => {
      is(content.history.state?.large, expected, msg);
    }
  );
}

add_task(async function test_large_history_state() {
  await SpecialPowers.pushPrefEnv({ set: [[LIMIT_PREF, 1024]] });

  let selectedTab = gBrowser.selectedTab;
  await BrowserTestUtils.withNewTab(BASE_URL, async browser => {
    let tab = gBrowser.getTabForBrowser(browser);
    await SpecialPowers.spawn(browser, [LARGE_VALUE], large => {
      content.history.pushState({ small: "a" }, "", "?small");
      content.history.pushState({ large }, "", "?large");
    });

    await TabStateFlusher.flush(browser);
    let entries = await getSavedEntries(LARGE_URL);
    Assert.deepEqual(
      entries.map(entry => entry.url),
      [BASE_URL, BASE_URL + "?small", LARGE_URL],
      "The recovery file contains all history entries"
    );
    ok(entries[1].structuredCloneState, "The recovery file keeps small state");
    ok(
      !("structuredCloneState" in entries[2]),
      "The recovery file omits large state"
    );

    let duplicate = ss.duplicateTab(window, tab);
    try {
      await BrowserTestUtils.browserLoaded(
        duplicate.linkedBrowser,
        false,
        LARGE_URL
      );
      await checkLargeState(
        duplicate.linkedBrowser,
        "Duplicate keeps large state"
      );
    } finally {
      BrowserTestUtils.removeTab(duplicate);
    }

    await BrowserTestUtils.switchTab(gBrowser, selectedTab);
    ok(gBrowser.discardBrowser(tab, { forceDiscard: true }), "Tab unloaded");
    let loaded = BrowserTestUtils.browserLoaded(browser, false, LARGE_URL);
    await BrowserTestUtils.switchTab(gBrowser, tab);
    await loaded;
    await checkLargeState(browser, "Unloaded tab keeps large state");
  });
});

add_task(async function test_undo_close_tab_with_large_history_state() {
  await SpecialPowers.pushPrefEnv({ set: [[LIMIT_PREF, 1024]] });

  let tab = await BrowserTestUtils.openNewForegroundTab(gBrowser, BASE_URL);
  await SpecialPowers.spawn(tab.linkedBrowser, [LARGE_VALUE], large => {
    content.history.pushState({ large }, "", "?closed");
  });
  await promiseRemoveTabAndSessionState(tab);

  let reopened = ss.undoCloseTab(window, 0);
  try {
    await promiseTabRestored(reopened);
    await checkLargeState(
      reopened.linkedBrowser,
      "Reopened tab keeps large state"
    );
  } finally {
    BrowserTestUtils.removeTab(reopened);
  }
});

add_task(async function test_move_unloaded_tab_with_large_history_state() {
  await SpecialPowers.pushPrefEnv({ set: [[LIMIT_PREF, 1024]] });

  let tab = BrowserTestUtils.addTab(gBrowser, BASE_URL);
  let browser = tab.linkedBrowser;
  let loaded = BrowserTestUtils.browserLoaded(browser, false, BASE_URL);
  let targetWindow = await BrowserTestUtils.openNewBrowserWindow();
  try {
    await loaded;
    await SpecialPowers.spawn(browser, [LARGE_VALUE], large => {
      content.history.pushState({ large }, "", "?large");
    });
    await gBrowser.prepareDiscardBrowser(tab);
    ok(gBrowser.discardBrowser(tab, { forceDiscard: true }), "Tab unloaded");

    let movedTab = targetWindow.gBrowser.adoptTab(tab);
    ok(movedTab.hasAttribute("discarded"), "Moved tab is still unloaded");
    let movedBrowser = movedTab.linkedBrowser;
    let movedLoaded = BrowserTestUtils.browserLoaded(
      movedBrowser,
      false,
      LARGE_URL
    );
    await BrowserTestUtils.switchTab(targetWindow.gBrowser, movedTab);
    await movedLoaded;
    await checkLargeState(movedBrowser, "Moved tab keeps large state");
  } finally {
    if (tab.parentNode && !tab.closing) {
      BrowserTestUtils.removeTab(tab);
    }
    await BrowserTestUtils.closeWindow(targetWindow);
  }
});

add_task(
  async function test_window_state_round_trip_keeps_large_history_state() {
    await SpecialPowers.pushPrefEnv({ set: [[LIMIT_PREF, 1024]] });

    let sourceWindow = await BrowserTestUtils.openNewBrowserWindow();
    let targetWindow;
    try {
      let browser = sourceWindow.gBrowser.selectedBrowser;
      let loaded = BrowserTestUtils.browserLoaded(browser, false, BASE_URL);
      BrowserTestUtils.startLoadingURIString(browser, BASE_URL);
      await loaded;
      await SpecialPowers.spawn(browser, [LARGE_VALUE], large => {
        content.history.pushState({ large }, "", "?large");
      });
      await TabStateFlusher.flush(browser);

      let state = ss.getWindowState(sourceWindow);
      targetWindow = await BrowserTestUtils.openNewBrowserWindow();
      let restored = BrowserTestUtils.waitForEvent(
        targetWindow,
        "SSTabRestored"
      );
      ss.setWindowState(targetWindow, state, true);
      let { target: tab } = await restored;
      is(
        tab.linkedBrowser.currentURI.spec,
        LARGE_URL,
        "The window restores the URL"
      );
      await checkLargeState(
        tab.linkedBrowser,
        "The window restores large state"
      );
    } finally {
      if (targetWindow) {
        await BrowserTestUtils.closeWindow(targetWindow);
      }
      await BrowserTestUtils.closeWindow(sourceWindow);
    }
  }
);

add_task(async function test_window_snapshot_keeps_closed_tab_history_state() {
  await SpecialPowers.pushPrefEnv({ set: [[LIMIT_PREF, 1024]] });
  const { TabGroupTestUtils } = ChromeUtils.importESModule(
    "resource://testing-common/TabGroupTestUtils.sys.mjs"
  );

  let source = await BrowserTestUtils.openNewBrowserWindow();
  let target;
  try {
    let tabs = [];
    for (let query of ["closed", "grouped"]) {
      let tab = await BrowserTestUtils.openNewForegroundTab(
        source.gBrowser,
        BASE_URL
      );
      await SpecialPowers.spawn(
        tab.linkedBrowser,
        [LARGE_VALUE, query],
        (large, suffix) =>
          content.history.pushState({ large }, "", "?" + suffix)
      );
      await TabStateFlusher.flush(tab.linkedBrowser);
      tabs.push(tab);
    }
    await promiseRemoveTabAndSessionState(tabs[0]);
    let group = source.gBrowser.addTabGroup([tabs[1]]);
    let groupId = group.id;
    await TabGroupTestUtils.removeTabGroup(group);

    target = await BrowserTestUtils.openNewBrowserWindow();
    let ready = BrowserTestUtils.waitForEvent(target, "SSWindowStateReady");
    ss.setWindowState(target, ss.getWindowState(source), true);
    await ready;

    let restoredGroup = ss.undoCloseTabGroup(target, groupId, target);
    let [groupedTab] = restoredGroup.tabs;
    await promiseTabRestored(groupedTab);
    await checkLargeState(groupedTab.linkedBrowser, "Closed group keeps state");

    let closedTab = ss.undoCloseTab(target, 0, target);
    await promiseTabRestored(closedTab);
    is(closedTab.linkedBrowser.currentURI.spec, BASE_URL + "?closed");
    await checkLargeState(closedTab.linkedBrowser, "Closed tab keeps state");
  } finally {
    if (target) {
      await BrowserTestUtils.closeWindow(target);
    }
    await BrowserTestUtils.closeWindow(source);
  }
});

add_task(async function test_shared_history_collection_keeps_large_state() {
  await SpecialPowers.pushPrefEnv({ set: [[LIMIT_PREF, 1024]] });
  const { SessionHistory } = ChromeUtils.importESModule(
    "resource://gre/modules/sessionstore/SessionHistory.sys.mjs"
  );
  const { HistoryStateLimit } = ChromeUtils.importESModule(
    "moz-src:///browser/components/sessionstore/HistoryStateLimit.sys.mjs"
  );

  await BrowserTestUtils.withNewTab(BASE_URL, async browser => {
    await SpecialPowers.spawn(browser, [LARGE_VALUE], large => {
      content.history.pushState({ large }, "", "?large");
    });

    await TabStateFlusher.flush(browser);
    let history = browser.browsingContext.sessionHistory;
    let snapshot = SessionHistory.collectFromParent(LARGE_URL, true, history);
    let { entries } = JSON.parse(JSON.stringify(snapshot));
    is(
      entries[1].url,
      LARGE_URL,
      "The snapshot contains the large-state entry"
    );
    ok(
      entries[1].structuredCloneState,
      "Callers that use the shared collector's defaults can export large state"
    );

    let limitedSnapshot = SessionHistory.collectFromParent(
      LARGE_URL,
      true,
      history,
      -1,
      HistoryStateLimit.serializeState
    );
    is(
      limitedSnapshot.entries[1].url,
      LARGE_URL,
      "The limited snapshot keeps the URL"
    );
    ok(
      !("structuredCloneState" in limitedSnapshot.entries[1]),
      "Callers that opt in to the limit omit large state"
    );
    ok(
      !("stateData" in limitedSnapshot.entries[1]),
      "The limited snapshot does not keep the raw state"
    );
  });
});

// On macOS, closing the last browser window leaves Firefox running, so a new
// window can restore its pinned tabs from the current session.
add_task(
  { skip_if: () => AppConstants.platform != "macosx" },
  async function test_restore_pinned_tab_with_large_history_state() {
    await SpecialPowers.pushPrefEnv({
      set: [
        [LIMIT_PREF, 1024],
        ["browser.tabs.warnOnClose", false],
        ["browser.startup.page", 3],
      ],
    });

    const url = BASE_URL + "?pinned";
    let sourceWindow = await BrowserTestUtils.openNewBrowserWindow();
    let originalWindowType =
      document.documentElement.getAttribute("windowtype");
    let restoredWindow;
    try {
      let tab = await BrowserTestUtils.openNewForegroundTab(
        sourceWindow.gBrowser,
        BASE_URL
      );
      sourceWindow.gBrowser.pinTab(tab);
      await SpecialPowers.spawn(
        tab.linkedBrowser,
        [LARGE_VALUE, url],
        (large, spec) => {
          content.history.pushState({ large }, "", spec);
        }
      );
      await TabStateFlusher.flush(tab.linkedBrowser);

      // Keep the test harness window from counting as an open browser window.
      document.documentElement.setAttribute(
        "windowtype",
        "navigator:testrunner"
      );
      let closeGranted = TestUtils.topicObserved(
        "browser-lastwindow-close-granted"
      );
      let closed = BrowserTestUtils.windowClosed(sourceWindow);
      sourceWindow.BrowserCommands.tryToCloseWindow();
      await Promise.all([closeGranted, closed]);
      await TestUtils.waitForCondition(
        () =>
          ss
            .getClosedWindowData()
            .some(win =>
              win.tabs.some(tabState =>
                tabState.entries.some(entry => entry.url == url)
              )
            ),
        "Pinned tab is in the closed window state"
      );

      restoredWindow = await BrowserTestUtils.openNewBrowserWindow();
      let pinned = restoredWindow.gBrowser.tabs.find(
        candidate => candidate.pinned
      );
      Assert.ok(pinned, "Opening a new window restores the pinned tab");
      let browser = pinned.linkedBrowser;
      await SpecialPowers.spawn(browser, [url], async spec => {
        await ContentTaskUtils.waitForCondition(
          () =>
            content.location.href == spec &&
            content.document.readyState == "complete",
          "The restored pinned tab finished loading"
        );
      });
      await checkLargeState(browser, "Restored pinned tab keeps large state");
    } finally {
      document.documentElement.setAttribute("windowtype", originalWindowType);
      if (restoredWindow) {
        await BrowserTestUtils.closeWindow(restoredWindow);
      }
      if (!sourceWindow.closed) {
        await BrowserTestUtils.closeWindow(sourceWindow);
      }
    }
  }
);

add_task(async function test_preexisting_large_history_state() {
  const url = BASE_URL + "?preexisting";
  await SpecialPowers.pushPrefEnv({ set: [[LIMIT_PREF, 8192]] });
  let tabState = await BrowserTestUtils.withNewTab(BASE_URL, async browser => {
    await SpecialPowers.spawn(
      browser,
      [LARGE_VALUE, url],
      (large, stateURL) => {
        content.history.pushState({ large }, "", stateURL);
      }
    );
    await TabStateFlusher.flush(browser);
    return JSON.parse(ss.getTabState(gBrowser.getTabForBrowser(browser)));
  });
  ok(tabState.entries[1].structuredCloneState, "Captured an oversized state");
  await SpecialPowers.pushPrefEnv({ set: [[LIMIT_PREF, 1024]] });

  let tab = BrowserTestUtils.addTab(gBrowser, url, { createLazyBrowser: true });
  try {
    ss.setTabState(tab, tabState);
    ok(!tab.linkedPanel, "The tab is still unloaded");
    let entries = await getSavedEntries(url);
    is(entries[1].url, url, "The recovery file keeps the old snapshot's URL");
    ok(
      !("structuredCloneState" in entries[1]),
      "The recovery file omits oversized state from the old snapshot"
    );

    let browser = tab.linkedBrowser;
    let loaded = BrowserTestUtils.browserLoaded(browser, false, url);
    await BrowserTestUtils.switchTab(gBrowser, tab);
    await loaded;
    await checkLargeState(browser, "The pending tab retains its old state");
  } finally {
    BrowserTestUtils.removeTab(tab);
  }
});
