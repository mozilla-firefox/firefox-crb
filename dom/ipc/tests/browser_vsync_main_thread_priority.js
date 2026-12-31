/* Any copyright is dedicated to the Public Domain.
   http://creativecommons.org/publicdomain/zero/1.0/ */

"use strict";

// From <sys/qos.h>
const QOS_CLASS_USER_INTERACTIVE = 0x21;
const QOS_CLASS_BACKGROUND = 0x09;

function getMainThreadPriority(browser) {
  return SpecialPowers.spawn(browser, [], () => {
    const { ctypes } = ChromeUtils.importESModule(
      "moz-src:///toolkit/components/ctypes/ctypes.sys.mjs"
    );
    const lib = ctypes.open("/usr/lib/libSystem.B.dylib");
    try {
      return lib.declare(
        "qos_class_self",
        ctypes.default_abi,
        ctypes.unsigned_int
      )();
    } finally {
      lib.close();
    }
  });
}

function setRefreshing(browser, refreshing) {
  return SpecialPowers.spawn(browser, [refreshing], value => {
    content.refreshing = value;
    const loop = () =>
      content.refreshing && content.requestAnimationFrame(loop);
    loop();
  });
}

add_task(async function test_low_priority_only_without_vsync() {
  await SpecialPowers.pushPrefEnv({
    set: [
      ["dom.ipc.processPriorityManager.testMode", true],
      ["threads.lower_mainthread_priority_in_background.enabled", true],
      ["threads.use_low_power.enabled", true],
      // Keep the hidden page loaded, so that it can still use vsync.
      ["browser.tabs.remote.unloadDelayMs", 1000000],
    ],
  });

  const win = await BrowserTestUtils.openNewBrowserWindow();
  registerCleanupFunction(() => BrowserTestUtils.closeWindow(win));
  const { gBrowser } = win;
  const initialTab = gBrowser.selectedTab;
  const { linkedBrowser } = await BrowserTestUtils.openNewForegroundTab(
    gBrowser,
    "https://example.com/browser/dom/ipc/tests/file_dummy.html"
  );
  await setRefreshing(linkedBrowser, true);

  const { childID } =
    linkedBrowser.browsingContext.currentWindowGlobal.domProcess;
  const deprioritized = TestUtils.topicObserved(
    "process-priority-manager:TEST-ONLY:process-priority-set",
    (_, data) => data == `${childID}:BACKGROUND`
  );
  await BrowserTestUtils.switchTab(gBrowser, initialTab);
  await deprioritized;

  // Nothing tells when the process has handled its new priority.
  for (let i = 0; i < 10; i++) {
    Assert.equal(
      await getMainThreadPriority(linkedBrowser),
      QOS_CLASS_USER_INTERACTIVE,
      "The main thread keeps its priority while the hidden page uses vsync"
    );
    // eslint-disable-next-line mozilla/no-arbitrary-setTimeout
    await new Promise(resolve => setTimeout(resolve, 50));
  }

  await setRefreshing(linkedBrowser, false);
  await TestUtils.waitForCondition(
    async () =>
      (await getMainThreadPriority(linkedBrowser)) == QOS_CLASS_BACKGROUND,
    "Waiting for a low priority once the page stops using vsync"
  );
  await TestUtils.waitForCondition(
    () => !ChromeUtils.vsyncEnabled(),
    "Waiting for vsync to be disabled"
  );

  await setRefreshing(linkedBrowser, true);
  await TestUtils.waitForCondition(
    async () =>
      (await getMainThreadPriority(linkedBrowser)) ==
      QOS_CLASS_USER_INTERACTIVE,
    "Waiting for the normal priority once the page uses vsync again"
  );
});
