/* Any copyright is dedicated to the Public Domain.
   http://creativecommons.org/publicdomain/zero/1.0/ */

"use strict";

ChromeUtils.defineESModuleGetters(this, {
  ExperimentAPI: "resource://nimbus/ExperimentAPI.sys.mjs",
  NimbusTestUtils: "resource://testing-common/NimbusTestUtils.sys.mjs",
});

const TEST_ROOT = getRootDirectory(gTestPath).replace(
  "chrome://mochitests/content/",
  "https://example.com/"
);
const TEST_PAGE = TEST_ROOT + "get_user_media.html";

add_setup(async function () {
  await SpecialPowers.pushPrefEnv({
    set: [
      [PREF_PERMISSION_FAKE, true],
      [PREF_AUDIO_LOOPBACK, ""],
      [PREF_VIDEO_LOOPBACK, ""],
      [PREF_FAKE_STREAMS, true],
      [PREF_FOCUS_SOURCE, false],
    ],
  });

  await ExperimentAPI.ready();
  let doCleanup = await NimbusTestUtils.enrollWithFeatureConfig({
    featureId: "screenSharing",
    value: { enabled: true },
  });
  registerCleanupFunction(doCleanup);
});

/**
 * Waits for the revamped indicator to show its translated message.
 *
 * @param {Window} indicator
 * @returns {Promise<Element>} The message element.
 */
async function waitForRevampMessage(indicator) {
  let message = indicator.document.getElementById("revamp-message");
  await TestUtils.waitForCondition(
    () => message.textContent,
    "Waiting for the message to be translated"
  );
  return message;
}

function isIndicatorVisible(indicator) {
  return indicator.document.documentElement.getAttribute("visible") == "true";
}

async function stopDisplaySharing() {
  let activeStreams = webrtcUI.getActiveStreams(false, false, true, true, true);
  webrtcUI.stopSharingStreams(activeStreams, false, false, true, true);
  await TestUtils.waitForCondition(
    () => !webrtcUI.showScreenSharingIndicator,
    "Waiting for display sharing to stop"
  );
}

add_task(async function test_screen_message_and_stop_sharing() {
  await BrowserTestUtils.withNewTab(TEST_PAGE, async browser => {
    let indicatorPromise = promiseIndicatorWindow();
    await shareDevices(browser, false, false, SHARE_SCREEN);
    let indicator = await indicatorPromise;
    let doc = indicator.document;

    Assert.ok(
      doc.documentElement.hasAttribute("revamp"),
      "The indicator uses the revamped UI."
    );
    Assert.ok(
      BrowserTestUtils.isVisible(doc.getElementById("revamp-indicator")),
      "The message bar is visible."
    );
    Assert.ok(
      BrowserTestUtils.isHidden(doc.getElementById("display-share")),
      "The old indicator content is hidden."
    );

    let message = await waitForRevampMessage(indicator);
    Assert.deepEqual(
      doc.l10n.getAttributes(message),
      {
        id: "webrtc-indicator-revamp-sharing-screen",
        args: { origin: "example.com" },
      },
      "The message names the sharing site and the screen."
    );

    let stopSharingPromise = expectObserverCalled("recording-device-events");
    doc.getElementById("revamp-stop-sharing").click();
    await stopSharingPromise;
    await TestUtils.waitForCondition(
      () => !webrtcUI.showScreenSharingIndicator,
      "Waiting for display sharing to stop"
    );
  });
});

add_task(async function test_window_message() {
  await BrowserTestUtils.withNewTab(TEST_PAGE, async browser => {
    let indicatorPromise = promiseIndicatorWindow();
    await shareDevices(browser, false, false, SHARE_WINDOW);
    let indicator = await indicatorPromise;

    let message = await waitForRevampMessage(indicator);
    Assert.equal(
      indicator.document.l10n.getAttributes(message).id,
      "webrtc-indicator-revamp-sharing-window",
      "The message says a window is shared."
    );

    await stopDisplaySharing();
  });
});

add_task(async function test_dismiss_keeps_sharing() {
  await BrowserTestUtils.withNewTab(TEST_PAGE, async browser => {
    let indicatorPromise = promiseIndicatorWindow();
    await shareDevices(browser, false, false, SHARE_SCREEN);
    let indicator = await indicatorPromise;
    await waitForRevampMessage(indicator);
    Assert.ok(isIndicatorVisible(indicator), "The indicator is visible.");

    let messageBar = indicator.document.getElementById("revamp-indicator");
    messageBar.closeButton.click();

    Assert.ok(!isIndicatorVisible(indicator), "The indicator is hidden.");
    Assert.ok(messageBar.isConnected, "The message bar is still there.");
    Assert.equal(
      webrtcUI.showScreenSharingIndicator,
      "Screen",
      "The screen is still shared."
    );

    let closedPromise = BrowserTestUtils.domWindowClosed(indicator);
    await stopDisplaySharing();
    await closedPromise;

    info("Sharing again should open a new, visible indicator.");
    indicatorPromise = promiseIndicatorWindow();
    await shareDevices(browser, false, false, SHARE_SCREEN);
    indicator = await indicatorPromise;
    await waitForRevampMessage(indicator);
    Assert.ok(isIndicatorVisible(indicator), "The new indicator is visible.");

    await stopDisplaySharing();
  });
});

add_task(async function test_dismiss_resets_in_retained_window() {
  await BrowserTestUtils.withNewTab(TEST_PAGE, async browser => {
    let indicatorPromise = promiseIndicatorWindow();
    await shareDevices(browser, true, false, SHARE_SCREEN);
    let indicator = await indicatorPromise;
    await waitForRevampMessage(indicator);

    indicator.document.getElementById("revamp-indicator").closeButton.click();
    Assert.ok(!isIndicatorVisible(indicator), "The indicator is hidden.");

    info("The camera keeps the indicator window open after the screen stops.");
    await stopDisplaySharing();
    Assert.ok(!indicator.closed, "The indicator window is still open.");

    await shareDevices(browser, false, false, SHARE_SCREEN);
    await TestUtils.waitForCondition(
      () => isIndicatorVisible(indicator),
      "Waiting for the indicator to show again"
    );
  });
});
