/* Any copyright is dedicated to the Public Domain.
   http://creativecommons.org/publicdomain/zero/1.0/ */

"use strict";

ChromeUtils.defineESModuleGetters(this, {
  ExperimentAPI: "resource://nimbus/ExperimentAPI.sys.mjs",
  NimbusTestUtils: "resource://testing-common/NimbusTestUtils.sys.mjs",
});

const TEST_PAGE =
  getRootDirectory(gTestPath).replace(
    "chrome://mochitests/content/",
    "https://example.com/"
  ) + "get_user_media.html";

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

add_task(async function test_hidden_on_macos() {
  await BrowserTestUtils.withNewTab(TEST_PAGE, async browser => {
    let indicatorPromise = promiseIndicatorWindow();
    await shareDevices(browser, false, false, SHARE_SCREEN);
    let indicator = await indicatorPromise;

    let message = indicator.document.getElementById("revamp-message");
    await TestUtils.waitForCondition(
      () => message.textContent,
      "Waiting for the indicator to update"
    );
    Assert.notEqual(
      indicator.document.documentElement.getAttribute("visible"),
      "true",
      "The revamped indicator is not shown on macOS."
    );

    let activeStreams = webrtcUI.getActiveStreams(
      false,
      false,
      true,
      true,
      true
    );
    webrtcUI.stopSharingStreams(activeStreams, false, false, true, true);
    await TestUtils.waitForCondition(
      () => !webrtcUI.showScreenSharingIndicator,
      "Waiting for display sharing to stop"
    );
  });
});
