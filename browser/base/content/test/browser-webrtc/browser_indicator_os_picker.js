/* Any copyright is dedicated to the Public Domain.
   http://creativecommons.org/publicdomain/zero/1.0/ */

"use strict";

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
});

/**
 * Tests that the floating indicator is hidden on macOS while sharing through
 * the OS picker, since macOS offers its own controls to stop sharing.
 * Tests disable the OS picker, so mark the shared devices as if it were used.
 */
add_task(async function testOsPickerHidesFloatingIndicator() {
  const { WebRTCParent } = ChromeUtils.importESModule(
    "resource:///actors/WebRTCParent.sys.mjs"
  );
  const { receiveMessage } = WebRTCParent.prototype;
  WebRTCParent.prototype.receiveMessage = function (aMessage) {
    if (aMessage.name == "webrtc:UpdateIndicators") {
      for (const device of aMessage.data.devices ?? []) {
        device.canRequestOsLevelPrompt = true;
      }
    }
    return receiveMessage.call(this, aMessage);
  };
  try {
    await BrowserTestUtils.withNewTab(TEST_PAGE, async () => {
      let indicatorPromise = promiseIndicatorWindow();
      await shareDevices(gBrowser.selectedBrowser, false, false, SHARE_SCREEN);
      let indicator = await indicatorPromise;

      is(
        indicator.document.documentElement.getAttribute("visible"),
        String(AppConstants.platform != "macosx"),
        "Floating indicator is hidden only on macOS"
      );

      let indicatorClosedPromise = BrowserTestUtils.domWindowClosed(indicator);
      await closeStream();
      await indicatorClosedPromise;
    });
  } finally {
    WebRTCParent.prototype.receiveMessage = receiveMessage;
  }
});
