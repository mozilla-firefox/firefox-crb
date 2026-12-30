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

/**
 * Starts a request and checks that the share prompt appears, rather than the
 * page getting an answer without one.
 *
 * @returns {{prompted: boolean, reply: Promise<string>}}
 */
async function requestAndExpectPrompt(aBrowser, aStartRequest) {
  let sharePromptShown = promisePopupNotificationShown("webRTC-shareDevices");
  let reply = promiseMessage(null, null, 1, aBrowser);
  await aStartRequest();
  let first = await Promise.race([
    sharePromptShown.then(() => "prompt"),
    reply,
  ]);
  is(first, "prompt", "The share prompt appears");
  return { prompted: first == "prompt", reply };
}

function pickTab(aSharedBrowser) {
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
}

async function shareTab(aBrowser, aSharedBrowser, aConstraints) {
  let { prompted, reply } = await requestAndExpectPrompt(aBrowser, () =>
    startDisplayMediaRequest(aBrowser, aConstraints)
  );
  if (prompted) {
    pickTab(aSharedBrowser);
    PopupNotifications.panel.firstElementChild.button.click();
  }
  return reply;
}

/**
 * Makes the share prompt answer with the video device only, as it does when a
 * screen or window is picked. Capturing a real one isn't reliable in tests.
 */
function allowOnlyVideo(aBrowser) {
  let actor = aBrowser.browsingContext.currentWindowGlobal.getActor("WebRTC");
  let send = actor.sendAsyncMessage.bind(actor);
  actor.sendAsyncMessage = (aName, aData) => {
    if (aName == "webrtc:Allow") {
      is(aData.devices.length, 2, "The prompt allows video and audio");
      aData = { ...aData, devices: aData.devices.slice(0, 1) };
    }
    return send(aName, aData);
  };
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

async function stopTracksAndWaitForSharingToEnd(aBrowser) {
  let recordingEnded = expectObserverCalled(
    "recording-window-ended",
    1,
    aBrowser.browsingContext
  );
  await SpecialPowers.spawn(aBrowser, [], () => {
    let [stream] = content.wrappedJSObject.gStreams;
    stream.getTracks().forEach(t => t.stop());
  });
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

/**
 * Tests that a share with no audio to offer, like a screen or window, returns
 * video only instead of failing when the site asks for audio.
 */
add_task(async function testVideoOnlyWhenThePickHasNoAudio() {
  let requestingTab = await BrowserTestUtils.openNewForegroundTab(
    gBrowser,
    TEST_PAGE
  );
  let tabB = await addTabWithTitle("Tab B");
  allowOnlyVideo(requestingTab.linkedBrowser);

  let reply = await shareTab(requestingTab.linkedBrowser, tabB.linkedBrowser, {
    video: true,
    audio: true,
  });
  is(reply, "ok", "getDisplayMedia resolves");
  if (reply == "ok") {
    let tracks = await getTracksReceivedBy(requestingTab.linkedBrowser);
    is(tracks.videoCount, 1, "The stream has one video track");
    is(tracks.audioCount, 0, "The stream has no audio track");
    await stopTracksAndWaitForSharingToEnd(requestingTab.linkedBrowser);
  }
  BrowserTestUtils.removeTab(requestingTab);
  BrowserTestUtils.removeTab(tabB);
});

/**
 * Tests that asking for audio still shows the prompt when tabs can't be shared.
 */
add_task(async function testPromptAppearsWithoutTabSharing() {
  await SpecialPowers.pushPrefEnv({
    set: [["media.getusermedia.browser.enabled", false]],
  });
  let requestingTab = await BrowserTestUtils.openNewForegroundTab(
    gBrowser,
    TEST_PAGE
  );
  let browser = requestingTab.linkedBrowser;

  let { prompted, reply } = await requestAndExpectPrompt(browser, () =>
    startDisplayMediaRequest(browser, { video: true, audio: true })
  );
  if (prompted) {
    activateSecondaryAction(kActionDeny);
  }
  await reply;

  BrowserTestUtils.removeTab(requestingTab);
  await SpecialPowers.popPrefEnv();
});

/**
 * Tests that a site with its microphone blocked can still share a tab with
 * audio, since tab audio doesn't use the microphone.
 */
add_task(async function testTabAudioIsReturnedWithMicrophoneBlocked() {
  let requestingTab = await BrowserTestUtils.openNewForegroundTab(
    gBrowser,
    TEST_PAGE
  );
  let tabB = await addTabWithTitle("Tab B");
  let principal = requestingTab.linkedBrowser.contentPrincipal;
  PermissionTestUtils.add(principal, "microphone", Services.perms.DENY_ACTION);

  let reply = await shareTab(requestingTab.linkedBrowser, tabB.linkedBrowser, {
    video: true,
    audio: true,
  });
  is(reply, "ok", "getDisplayMedia resolves");
  if (reply == "ok") {
    let tracks = await getTracksReceivedBy(requestingTab.linkedBrowser);
    is(tracks.videoCount, 1, "The stream has one video track");
    is(tracks.audioCount, 1, "The stream has one audio track");
    await closeTabAndWaitForSharingToEnd(requestingTab);
  } else {
    BrowserTestUtils.removeTab(requestingTab);
  }

  PermissionTestUtils.remove(principal, "microphone");
  BrowserTestUtils.removeTab(tabB);
});

/**
 * Tests that audio is only optional for getDisplayMedia: getUserMedia still
 * fails if it asks for a microphone and the prompt doesn't return one.
 */
add_task(async function testGetUserMediaStillRequiresItsMicrophone() {
  let requestingTab = await BrowserTestUtils.openNewForegroundTab(
    gBrowser,
    TEST_PAGE
  );
  let browser = requestingTab.linkedBrowser;
  let tabB = await addTabWithTitle("Tab B");
  allowOnlyVideo(browser);
  // Don't let the real microphone permission of the OS affect the result.
  browser.browsingContext.currentWindowGlobal.getActor(
    "WebRTC"
  ).checkOSPermission = async () => true;

  let { prompted, reply } = await requestAndExpectPrompt(browser, () =>
    promiseRequestDevice(true, true, null, "window", browser)
  );
  if (prompted) {
    pickTab(tabB.linkedBrowser);
    PopupNotifications.panel.firstElementChild.button.click();
  }
  is(
    await reply,
    "error: NotAllowedError: The request is not allowed by the user agent or the platform in the current context.",
    "getUserMedia is denied"
  );

  BrowserTestUtils.removeTab(requestingTab);
  BrowserTestUtils.removeTab(tabB);
});

/**
 * Tests that getUserMedia still fails if it asks for a microphone and there
 * isn't one.
 */
add_task(async function testGetUserMediaStillFailsWithoutAMicrophone() {
  await SpecialPowers.pushPrefEnv({
    set: [
      ["media.navigator.streams.fake", false],
      ["media.audio_loopback_dev", "No such microphone"],
    ],
  });
  let requestingTab = await BrowserTestUtils.openNewForegroundTab(
    gBrowser,
    TEST_PAGE
  );

  let error = await SpecialPowers.spawn(
    requestingTab.linkedBrowser,
    [],
    async () => {
      content.document.notifyUserGestureActivation();
      try {
        await content.wrappedJSObject.navigator.mediaDevices.getUserMedia(
          Cu.cloneInto(
            { video: { mediaSource: "window" }, audio: true },
            content
          )
        );
        return null;
      } catch (e) {
        return e.name;
      }
    }
  );
  is(error, "NotFoundError", "getUserMedia finds no microphone");

  BrowserTestUtils.removeTab(requestingTab);
  await SpecialPowers.popPrefEnv();
});
