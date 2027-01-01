/* Any copyright is dedicated to the Public Domain.
   http://creativecommons.org/publicdomain/zero/1.0/ */

// Tests that sharing a tab ends when that tab is closed or discarded, and
// continues when it navigates or moves to another window.

"use strict";

const TEST_ROOT = getRootDirectory(gTestPath).replace(
  "chrome://mochitests/content/",
  "https://example.com/"
);
const TEST_PAGE = TEST_ROOT + "get_user_media.html";

const ORIGINS = ["https://example.org", "https://example.com"];
const COLORS = ["red", "lime", "blue"];
// Enough to switch process three times in each direction.
const CROSS_PROCESS_NAVIGATIONS = 6;
// TabCapturerWebrtc::CaptureFrame allows this many pending requests. Any frame
// after that many was requested after the change being tested.
const MAX_FRAMES_IN_FLIGHT = 3;

// Each page is a solid color, so that the test can tell from the captured video
// which page it shows. Consecutive pages are on different sites.
function getColorPage(step) {
  let color = COLORS[step % COLORS.length];
  let html = `<title>Shared ${step}</title><body style="background: ${color}">`;
  let origin = ORIGINS[step % ORIGINS.length];
  return {
    color,
    url: `${origin}/document-builder.sjs?html=${encodeURIComponent(html)}`,
  };
}

function getProcessId(browser) {
  return browser.browsingContext.currentWindowGlobal?.osPid;
}

async function waitUntil(condition, message) {
  try {
    await TestUtils.waitForCondition(condition, message);
    return true;
  } catch (e) {
    info(e);
    return false;
  }
}

// This uses the screen sharing doorhanger. Update it when the Screensharing
// Revamp's picker ships (bug 2100091).
async function shareTab(browser, sharedTab) {
  await SimpleTest.promiseFocus(window);
  let popupShown = promisePopupNotificationShown("webRTC-shareDevices");
  await promiseRequestDevice(false, true, null, "screen", browser);
  await popupShown;

  let menulist = document.getElementById("webRTC-selectWindow-menulist");
  let deviceId = String(sharedTab.linkedBrowser.browserId);
  let item = Array.from({ length: menulist.itemCount }, (_, i) =>
    menulist.getItemAtIndex(i)
  ).find(i => i.mediaSource == "browser" && i.deviceId == deviceId);
  Assert.ok(item, "The picker lists the tab to share");
  item.doCommand();

  let responseAllowed = expectObserverCalled("getUserMedia:response:allow");
  let recordingStarted = expectObserverCalled("recording-device-events");
  await promiseMessage(
    "ok",
    () => PopupNotifications.panel.firstElementChild.button.click(),
    1,
    browser
  );
  await responseAllowed;
  await recordingStarted;
}

async function playSharedTrack(browser) {
  await SpecialPowers.spawn(browser, [], async () => {
    let video = content.document.createElement("video");
    video.id = "shared";
    video.muted = true;
    video.dataset.frames = 0;
    video.srcObject = content.wrappedJSObject.gStreams[0];
    content.document.body.append(video);
    let countFrame = () => {
      video.dataset.frames++;
      video.requestVideoFrameCallback(countFrame);
    };
    video.requestVideoFrameCallback(countFrame);
    await video.play();
  });
}

async function getTrackState(browser) {
  return SpecialPowers.spawn(browser, [], () => {
    let { gStreams, gVideoEvents } = content.wrappedJSObject;
    let video = content.document.getElementById("shared");
    let canvas = content.document.createElement("canvas");
    canvas.width = canvas.height = 1;
    let context = canvas.getContext("2d");
    context.drawImage(
      video,
      video.videoWidth / 2,
      video.videoHeight / 2,
      1,
      1,
      0,
      0,
      1,
      1
    );
    let [red, green, blue] = context.getImageData(0, 0, 1, 1).data;
    let isOn = [red, green, blue].map(channel => channel > 127).join();
    let colors = {
      "true,false,false": "red",
      "false,true,false": "lime",
      "false,false,true": "blue",
    };
    return {
      readyState: gStreams[0].getVideoTracks()[0].readyState,
      endedEvents: gVideoEvents.filter(name => name == "ended").length,
      frames: Number(video.dataset.frames),
      color: colors[isOn] ?? `rgb(${red}, ${green}, ${blue})`,
    };
  });
}

async function checkCaptureContinues(browser, color, when) {
  let state;
  let showsColor = await waitUntil(async () => {
    state = await getTrackState(browser);
    return state.color == color || state.readyState == "ended";
  }, `Waiting for the video to show the ${color} page ${when}`);
  is(state.color, color, `The video shows the shared tab ${when}`);

  let framesNeeded = state.frames + MAX_FRAMES_IN_FLIGHT + 1;
  let framesArrive =
    showsColor &&
    (await waitUntil(async () => {
      state = await getTrackState(browser);
      return state.frames >= framesNeeded || state.readyState == "ended";
    }, `Waiting for new frames ${when}`));
  Assert.greaterOrEqual(
    state.frames,
    framesNeeded,
    `Frames keep arriving ${when}`
  );
  is(state.readyState, "live", `The track is live ${when}`);

  return (
    framesArrive &&
    state.color == color &&
    state.frames >= framesNeeded &&
    state.readyState == "live"
  );
}

async function navigateAndCheck(browser, sharedBrowser, step) {
  let { color, url } = getColorPage(step);
  let oldProcessId = getProcessId(sharedBrowser);
  let loaded = BrowserTestUtils.browserLoaded(sharedBrowser, false, url);
  BrowserTestUtils.startLoadingURIString(sharedBrowser, url);
  await loaded;
  isnot(
    getProcessId(sharedBrowser),
    oldProcessId,
    `Navigation ${step} switched process`
  );
  return checkCaptureContinues(browser, color, `after navigation ${step}`);
}

async function traverseAndCheck(browser, sharedBrowser, direction, step) {
  let { color, url } = getColorPage(step);
  let oldProcessId = getProcessId(sharedBrowser);
  if (direction == "back") {
    sharedBrowser.goBack();
  } else {
    sharedBrowser.goForward();
  }
  await waitUntil(
    () =>
      sharedBrowser.currentURI.spec == url &&
      getProcessId(sharedBrowser) != oldProcessId,
    `Waiting to go ${direction}`
  );
  is(sharedBrowser.currentURI.spec, url, `The shared tab went ${direction}`);
  isnot(
    getProcessId(sharedBrowser),
    oldProcessId,
    `Going ${direction} switched process`
  );
  return checkCaptureContinues(browser, color, `after going ${direction}`);
}

async function withTabShare(task) {
  let firstPage = getColorPage(0);
  let tab = await BrowserTestUtils.openNewForegroundTab(gBrowser, TEST_PAGE);
  let browser = tab.linkedBrowser;
  let sharedTab = BrowserTestUtils.addTab(gBrowser, firstPage.url);
  try {
    await BrowserTestUtils.browserLoaded(
      sharedTab.linkedBrowser,
      false,
      firstPage.url
    );
    await shareTab(browser, sharedTab);
    await playSharedTrack(browser);

    Assert.ok(
      await checkCaptureContinues(browser, firstPage.color, "at the start"),
      "The tab is being captured"
    );
    is(webrtcUI._streams.length, 1, "The browser UI knows about the share");
    is(tab.getAttribute("sharing"), "screen", "The tab is marked as sharing");

    await task({ tab, browser, sharedTab });
  } finally {
    BrowserTestUtils.removeTab(tab);
    if (sharedTab.isConnected && !sharedTab.closing) {
      BrowserTestUtils.removeTab(sharedTab);
    }
    await TestUtils.waitForCondition(
      () => !webrtcUI._streams.length,
      "Waiting for the browser UI to forget the share"
    );
  }
}

async function checkShareEnds({ tab, browser }, action) {
  let deviceEventsFired = false;
  BrowserTestUtils.contentTopicObserved(
    browser.browsingContext,
    "recording-device-events"
  ).then(
    () => (deviceEventsFired = true),
    () => {}
  );
  await getTrackState(browser);
  ok(!deviceEventsFired, "No device event before the shared tab goes away");

  action();

  let state;
  await waitUntil(async () => {
    state = await getTrackState(browser);
    return (
      state.endedEvents &&
      state.readyState == "ended" &&
      deviceEventsFired &&
      !webrtcUI._streams.length &&
      !tab.hasAttribute("sharing")
    );
  }, "Waiting for the share to end");
  is(state.endedEvents, 1, "The ended event fired once");
  is(state.readyState, "ended", "The track ended");
  ok(deviceEventsFired, "recording-device-events fired");
  is(webrtcUI._streams.length, 0, "The browser UI has no share left");
  ok(!tab.hasAttribute("sharing"), "The tab is no longer marked as sharing");
}

async function checkNeverEnded(browser) {
  let { endedEvents, readyState } = await getTrackState(browser);
  is(endedEvents, 0, "The ended event never fired");
  is(readyState, "live", "The track is still live");
}

add_setup(async function () {
  await SpecialPowers.pushPrefEnv({
    set: [["media.getusermedia.browser.enabled", true]],
  });
});

add_task(async function testShareEndsWhenSharedTabCloses() {
  await withTabShare(async share => {
    await checkShareEnds(share, () =>
      BrowserTestUtils.removeTab(share.sharedTab)
    );
  });
});

add_task(async function testShareEndsWhenSharedTabIsDiscarded() {
  await withTabShare(async share => {
    await checkShareEnds(share, () =>
      ok(gBrowser.discardBrowser(share.sharedTab), "The tab was discarded")
    );
  });
});

add_task(async function testShareSurvivesCrossProcessNavigation() {
  await withTabShare(async ({ browser, sharedTab }) => {
    let sharedBrowser = sharedTab.linkedBrowser;
    let captured = true;
    for (let i = 1; captured && i <= CROSS_PROCESS_NAVIGATIONS; i++) {
      captured = await navigateAndCheck(browser, sharedBrowser, i);
    }
    if (captured) {
      await traverseAndCheck(
        browser,
        sharedBrowser,
        "back",
        CROSS_PROCESS_NAVIGATIONS - 1
      );
      await traverseAndCheck(
        browser,
        sharedBrowser,
        "forward",
        CROSS_PROCESS_NAVIGATIONS
      );
    }
    await checkNeverEnded(browser);
  });
});

add_task(async function testShareSurvivesMoveToNewWindow() {
  await withTabShare(async ({ browser, sharedTab }) => {
    let win = gBrowser.replaceTabWithWindow(sharedTab);
    try {
      await whenDelayedStartupFinished(win);
      let captured = await checkCaptureContinues(
        browser,
        getColorPage(0).color,
        "after moving to a new window"
      );
      if (captured) {
        await navigateAndCheck(browser, win.gBrowser.selectedBrowser, 1);
      }
      await checkNeverEnded(browser);
    } finally {
      await BrowserTestUtils.closeWindow(win);
    }
  });
});
