/* Any copyright is dedicated to the Public Domain.
   http://creativecommons.org/publicdomain/zero/1.0/ */

"use strict";

const TEST_ROOT = getRootDirectory(gTestPath).replace(
  "chrome://mochitests/content/",
  "https://example.com/"
);
const TEST_PAGE = TEST_ROOT + "get_user_media.html";

function startDisplayMediaRequest(aBrowser, aConstraints) {
  return SpecialPowers.spawn(aBrowser, [aConstraints], constraints => {
    content.wrappedJSObject.requestDisplayMedia(
      Cu.cloneInto(constraints, content)
    );
  });
}

async function addTabWithTitle(aTitle) {
  let tab = BrowserTestUtils.addTab(
    gBrowser,
    `data:text/html,<title>${aTitle}</title>`
  );
  await BrowserTestUtils.browserLoaded(tab.linkedBrowser);
  return tab;
}

async function shareTab(aBrowser, aSharedBrowser, aConstraints) {
  let sharePromptShown = promisePopupNotificationShown("webRTC-shareDevices");
  await startDisplayMediaRequest(aBrowser, aConstraints);
  await sharePromptShown;
  let menulist = document.getElementById("webRTC-selectWindow-menulist");
  let item = Array.from({ length: menulist.itemCount }, (_, i) =>
    menulist.getItemAtIndex(i)
  ).find(
    i =>
      i.mediaSource == "browser" &&
      i.deviceId == String(aSharedBrowser.browserId)
  );
  ok(item, "The picker lists the tab to share");
  item.doCommand();
  return promiseMessage(
    null,
    () => PopupNotifications.panel.firstElementChild.button.click(),
    1,
    aBrowser
  );
}

function getTracksReceivedBy(aBrowser) {
  return SpecialPowers.spawn(aBrowser, [], () => {
    let [stream] = content.wrappedJSObject.gStreams;
    let [audioTrack] = stream.getAudioTracks();
    return {
      videoCount: stream.getVideoTracks().length,
      audioCount: stream.getAudioTracks().length,
      audioReadyState: audioTrack?.readyState,
      audioConstraints: audioTrack?.getConstraints(),
    };
  });
}

function getDevicesSharedBy(aBrowser) {
  let share = webrtcUI
    .getActiveStreams(false, false, false, true)
    .find(s => s.browser == aBrowser);
  return share?.devices ?? [];
}

async function waitForDevicesSharedBy(aBrowser) {
  await TestUtils.waitForCondition(
    () => getDevicesSharedBy(aBrowser).some(d => d.type == "videoinput"),
    "Waiting for the tab share to reach webrtcUI"
  );
  return getDevicesSharedBy(aBrowser);
}

async function closeTabAndWaitForSharingToEnd(aTab) {
  let recordingEnded = expectObserverCalledOnClose(
    "recording-window-ended",
    1,
    aTab.linkedBrowser.browsingContext
  );
  await BrowserTestUtils.removeTab(aTab);
  await recordingEnded;
}

add_setup(async function () {
  await SpecialPowers.pushPrefEnv({
    set: [["media.getusermedia.browser.enabled", true]],
  });
});

/**
 * Tests that sharing a tab returns one live audio track when the site asks for
 * it, and that the audio belongs to the picked tab and not another open tab.
 */
add_task(async function testTabAudioIsReturnedWhenRequested() {
  let requestingTab = await BrowserTestUtils.openNewForegroundTab(
    gBrowser,
    TEST_PAGE
  );
  let tabA = await addTabWithTitle("Tab A");
  let tabB = await addTabWithTitle("Tab B");
  let tabBId = String(tabB.linkedBrowser.browserId);

  let reply = await shareTab(requestingTab.linkedBrowser, tabB.linkedBrowser, {
    video: true,
    audio: true,
  });
  is(reply, "ok", "getDisplayMedia resolves");

  let tracks = await getTracksReceivedBy(requestingTab.linkedBrowser);
  is(tracks.videoCount, 1, "The stream has one video track");
  is(tracks.audioCount, 1, "The stream has one audio track");
  is(tracks.audioReadyState, "live", "The audio track is live");
  Assert.deepEqual(
    tracks.audioConstraints,
    {},
    "The audio track's constraints are the page's own"
  );

  let devices = await waitForDevicesSharedBy(requestingTab.linkedBrowser);
  let audioDevices = devices.filter(d => d.type == "audioinput");
  let videoDevices = devices.filter(d => d.type == "videoinput");
  is(audioDevices.length, 1, "One audio device is shared");
  is(
    audioDevices[0]?.rawId,
    tabBId,
    "The shared audio device belongs to tab B"
  );
  is(
    videoDevices[0]?.rawId,
    tabBId,
    "The shared video device belongs to tab B"
  );

  await closeTabAndWaitForSharingToEnd(requestingTab);
  BrowserTestUtils.removeTab(tabA);
  BrowserTestUtils.removeTab(tabB);
});

/**
 * Tests that sharing a tab returns no audio when the site doesn't ask for it.
 */
add_task(async function testNoAudioIsReturnedWhenNotRequested() {
  let requestingTab = await BrowserTestUtils.openNewForegroundTab(
    gBrowser,
    TEST_PAGE
  );
  let tabB = await addTabWithTitle("Tab B");

  let reply = await shareTab(requestingTab.linkedBrowser, tabB.linkedBrowser, {
    video: true,
    audio: false,
  });
  is(reply, "ok", "getDisplayMedia resolves");

  let tracks = await getTracksReceivedBy(requestingTab.linkedBrowser);
  is(tracks.videoCount, 1, "The stream has one video track");
  is(tracks.audioCount, 0, "The stream has no audio track");

  await closeTabAndWaitForSharingToEnd(requestingTab);
  BrowserTestUtils.removeTab(tabB);
});

/**
 * Tests that stopping the share from the browser ends the tab's audio track
 * along with its video track.
 */
add_task(async function testStopSharingEndsTabAudio() {
  let requestingTab = await BrowserTestUtils.openNewForegroundTab(
    gBrowser,
    TEST_PAGE
  );
  let tabB = await addTabWithTitle("Tab B");

  let reply = await shareTab(requestingTab.linkedBrowser, tabB.linkedBrowser, {
    video: true,
    audio: true,
  });
  is(reply, "ok", "getDisplayMedia resolves");
  await waitForDevicesSharedBy(requestingTab.linkedBrowser);

  await stopSharing("screen");

  let readyStates = await SpecialPowers.spawn(
    requestingTab.linkedBrowser,
    [],
    async () => {
      let [stream] = content.wrappedJSObject.gStreams;
      let [videoTrack] = stream.getVideoTracks();
      await ContentTaskUtils.waitForCondition(
        () => videoTrack.readyState == "ended",
        "Waiting for the video track to end"
      );
      return stream.getAudioTracks().map(t => t.readyState);
    }
  );
  Assert.deepEqual(readyStates, ["ended"], "The audio track has ended too");

  BrowserTestUtils.removeTab(requestingTab);
  BrowserTestUtils.removeTab(tabB);
});

/**
 * Tests that a page can't ask getUserMedia for a tab's audio directly.
 */
add_task(async function testGetUserMediaRefusesTabAudio() {
  let requestingTab = await BrowserTestUtils.openNewForegroundTab(
    gBrowser,
    TEST_PAGE
  );

  let error = await SpecialPowers.spawn(
    requestingTab.linkedBrowser,
    [],
    async () => {
      try {
        await content.wrappedJSObject.navigator.mediaDevices.getUserMedia(
          Cu.cloneInto({ audio: { mediaSource: "audioCapture" } }, content)
        );
        return null;
      } catch (e) {
        return { name: e.name, constraint: e.constraint };
      }
    }
  );
  Assert.deepEqual(
    error,
    { name: "OverconstrainedError", constraint: "mediaSource" },
    "getUserMedia refuses the tab audio source"
  );

  BrowserTestUtils.removeTab(requestingTab);
});
