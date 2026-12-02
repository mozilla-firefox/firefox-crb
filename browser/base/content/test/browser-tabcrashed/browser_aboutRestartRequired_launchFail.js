/* Any copyright is dedicated to the Public Domain.
 * https://creativecommons.org/publicdomain/zero/1.0/ */

"use strict";

const kFailLaunchEnv = "MOZ_TEST_FAIL_CONTENT_PROCESS_LAUNCH";
const kLaunchFailedTopic = "test-content-process-launch-failed";
const START_PAGE = "https://example.com/";
const NEW_SITE_PAGE = "https://example.com.test/";

add_setup(async function () {
  await SpecialPowers.pushPrefEnv({
    set: [["dom.ipc.processPrelaunch.enabled", false]],
  });
  registerCleanupFunction(() => {
    Services.env.set(kFailLaunchEnv, "0");
    unsetBuildidMismatchEnv();
  });
});

/**
 * Tests that a navigation whose new content process fails to launch shows
 * about:restartrequired when the installed build has changed.
 */
add_task(async function test_launch_failure_after_update_navigation() {
  await BrowserTestUtils.withNewTab(START_PAGE, async browser => {
    let restartRequiredLoaded = BrowserTestUtils.waitForContentEvent(
      browser,
      "AboutRestartRequiredLoad",
      false,
      null,
      true
    );
    setBuildidMismatchEnv();
    Services.env.set(kFailLaunchEnv, "1");
    BrowserTestUtils.startLoadingURIString(browser, NEW_SITE_PAGE);
    await restartRequiredLoaded;
    Services.env.set(kFailLaunchEnv, "0");
    unsetBuildidMismatchEnv();

    Assert.equal(
      TabCrashHandler.queuedCrashedBrowsers,
      0,
      "No crashed browsers should be queued."
    );
    let tab = gBrowser.getTabForBrowser(browser);
    Assert.ok(tab.hasAttribute("crashed"), "The tab is marked as crashed.");
  });
});

/**
 * Tests that a failed launch doesn't show about:restartrequired when the
 * installed build is unchanged.
 */
add_task(async function test_launch_failure_without_update() {
  await BrowserTestUtils.withNewTab(START_PAGE, async browser => {
    let observedMismatch = false;
    let listener = () => (observedMismatch = true);
    browser.addEventListener("oop-browser-buildid-mismatch", listener);
    let launchFailed = TestUtils.topicObserved(kLaunchFailedTopic);
    Services.env.set(kFailLaunchEnv, "1");
    BrowserTestUtils.startLoadingURIString(browser, NEW_SITE_PAGE);
    await launchFailed;
    // A restart-required notification would be queued right after the launch
    // failure is reported, so it would run before this tick.
    await TestUtils.waitForTick();
    Services.env.set(kFailLaunchEnv, "0");
    browser.removeEventListener("oop-browser-buildid-mismatch", listener);

    Assert.ok(!observedMismatch, "No restart-required notification was sent.");
    Assert.ok(
      !browser.documentURI.spec.startsWith("about:restartrequired"),
      "The browser isn't showing about:restartrequired."
    );
  });
});
