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

add_task(async function test_close_button_minimizes() {
  await BrowserTestUtils.withNewTab(TEST_PAGE, async browser => {
    let indicatorPromise = promiseIndicatorWindow();
    await shareDevices(browser, false, false, SHARE_SCREEN);
    let indicator = await indicatorPromise;
    await waitForRevampMessage(indicator);

    indicator.document.getElementById("revamp-indicator").closeButton.click();
    await TestUtils.waitForCondition(
      () => indicator.windowState == indicator.STATE_MINIMIZED,
      "Waiting for the indicator to minimize"
    );
    Assert.equal(
      webrtcUI.showScreenSharingIndicator,
      "Screen",
      "The screen is still shared."
    );

    await stopDisplaySharing();
  });
});
