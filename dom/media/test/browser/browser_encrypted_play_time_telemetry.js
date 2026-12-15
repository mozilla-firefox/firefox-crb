/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this file,
 * You can obtain one at http://mozilla.org/MPL/2.0/. */

// This test verifies that telemetry gathered around encrypted media playtime
// is gathered as expected.

"use strict";

/* import-globals-from ../eme_standalone.js */

// Clears any existing telemetry data that has been accumulated, including
// data still pending in content processes.
async function clearTelemetry() {
  await Services.fog.testFlushAllChildren();
  Services.fog.testResetFOG();
}

// Plays the media in `tab` until the 'ended' event is fire. Returns a promise
// that resolves once that state has been reached.
async function playMediaThrough(tab) {
  return SpecialPowers.spawn(tab.linkedBrowser, [], async () => {
    let video = content.document.getElementById("media");
    await Promise.all([new Promise(r => (video.onended = r)), video.play()]);
  });
}

// Plays the media in `tab` until the 'timeupdate' event is fire. Returns a
// promise that resolves once that state has been reached.
async function playMediaToTimeUpdate(tab) {
  return SpecialPowers.spawn(tab.linkedBrowser, [], async () => {
    let video = content.document.getElementById("media");
    await Promise.all([
      new Promise(r => (video.ontimeupdate = r)),
      video.play(),
    ]);
  });
}

// Aborts existing loads and replaces the media on the media element with an
// unencrypted file.
async function replaceMediaWithUnencrypted(tab) {
  return SpecialPowers.spawn(tab.linkedBrowser, [], async () => {
    let video = content.document.getElementById("media");
    video.src = "gizmo.mp4";
    video.load();
  });
}

// Clears/nulls the media keys on the media in `tab`.
async function clearMediaKeys(tab) {
  return SpecialPowers.spawn(tab.linkedBrowser, [], async () => {
    let video = content.document.getElementById("media");
    await video.setMediaKeys(null);
  });
}

// Wait for telemetry information to be received from the content process
// then get the relevant metrics for the tests and return the sums of
// those metrics. If a metric has no value this will return a 0
// sum. Returns a promise the resolves to an object with sums for
// - media.video_play_time
// - media.video_encrypted_play_time
// - media.video_clearkey_play_time
// This function clears the metrics as it gets them.
async function getTelemetrySums() {
  // The telemetry was gathered in the content process, so we have to wait
  // until is arrived in the parent to check it. At time of writing there's
  // not a more elegant way of doing this than polling.
  return TestUtils.waitForCondition(async () => {
    await Services.fog.testFlushAllChildren();
    // All the metric data should come at the same time, so we just check
    // for playtime here as we always expect it in these tests, but we'll
    // grab other values if present.
    const playTime = Glean.media.videoPlayTime.testGetValue();
    if (!playTime) {
      return null;
    }
    // We only expect to have one value for each metric, so returning the
    // sums is a short hand for returning that one value.
    const sums = {
      videoPlayTime: playTime.sum,
      videoEncryptedPlayTime:
        Glean.media.videoEncryptedPlayTime.testGetValue()?.sum ?? 0,
      videoClearkeyPlayTime:
        Glean.media.videoClearkeyPlayTime.testGetValue()?.sum ?? 0,
    };
    Services.fog.testResetFOG();
    return sums;
  }, "recorded telemetry from playing media");
}

// Clear telemetry before other tests. Internally the tests clear the telemetry
// when they check it, so we shouldn't need to do this between tests.
add_task(clearTelemetry);

add_task(async function testEncryptedMediaPlayback() {
  let testTab = await openTab();

  await loadEmeVideo(testTab);
  await playMediaThrough(testTab);

  BrowserTestUtils.removeTab(testTab);

  let telemetrySums = await getTelemetrySums();

  ok(telemetrySums, "Should get play time telemetry");
  is(
    telemetrySums.videoPlayTime,
    telemetrySums.videoEncryptedPlayTime,
    "Play time should be the same as encrypted play time"
  );
  is(
    telemetrySums.videoPlayTime,
    telemetrySums.videoClearkeyPlayTime,
    "Play time should be the same as clearkey play time"
  );
  Assert.greater(
    telemetrySums.videoPlayTime,
    0,
    "Should have a play time greater than zero"
  );
});

add_task(async function testChangingFromEncryptedToUnencrypted() {
  let testTab = await openTab();

  await loadEmeVideo(testTab);
  await replaceMediaWithUnencrypted(testTab);
  await playMediaToTimeUpdate(testTab);

  BrowserTestUtils.removeTab(testTab);

  let telemetrySums = await getTelemetrySums();

  ok(telemetrySums, "Should get play time telemetry");
  is(
    telemetrySums.videoEncryptedPlayTime,
    0,
    "Encrypted play time should be 0"
  );
  is(
    telemetrySums.videoPlayTime,
    telemetrySums.videoClearkeyPlayTime,
    "Play time should be the same as clearkey play time because the media element still has a media keys attached"
  );
  Assert.greater(
    telemetrySums.videoPlayTime,
    0,
    "Should have a play time greater than zero"
  );
});

add_task(
  async function testChangingFromEncryptedToUnencryptedAndClearingMediaKeys() {
    let testTab = await openTab();

    await loadEmeVideo(testTab);
    await replaceMediaWithUnencrypted(testTab);
    await clearMediaKeys(testTab);
    await playMediaToTimeUpdate(testTab);

    BrowserTestUtils.removeTab(testTab);

    let telemetrySums = await getTelemetrySums();

    ok(telemetrySums, "Should get play time telemetry");
    is(
      telemetrySums.videoEncryptedPlayTime,
      0,
      "Encrypted play time should be 0"
    );
    is(
      telemetrySums.videoClearkeyPlayTime,
      0,
      "Clearkey play time should be 0"
    );
    Assert.greater(
      telemetrySums.videoPlayTime,
      0,
      "Should have a play time greater than zero"
    );
  }
);
