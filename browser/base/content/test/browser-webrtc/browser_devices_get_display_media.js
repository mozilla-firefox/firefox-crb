/* Any copyright is dedicated to the Public Domain.
   http://creativecommons.org/publicdomain/zero/1.0/ */

"use strict";

const TEST_ROOT = getRootDirectory(gTestPath).replace(
  "chrome://mochitests/content/",
  "https://example.com/"
);
const TEST_PAGE = TEST_ROOT + "get_user_media.html";

function waitForSharePrompt() {
  return promisePopupNotificationShown("webRTC-shareDevices");
}

function startDisplayMediaRequest(aBrowser, aConstraints) {
  return SpecialPowers.spawn(aBrowser, [aConstraints], constraints => {
    content.wrappedJSObject.requestDisplayMedia(
      Cu.cloneInto(constraints, content)
    );
  });
}

function findTabInSharePrompt(aSharedBrowser) {
  let menulist = document.getElementById("webRTC-selectWindow-menulist");
  let items = Array.from({ length: menulist.itemCount }, (_, i) =>
    menulist.getItemAtIndex(i)
  );
  return items.find(
    i =>
      i.mediaSource == "browser" &&
      i.deviceId == String(aSharedBrowser.browserId)
  );
}

function pickTabInSharePrompt(aSharedBrowser) {
  let item = findTabInSharePrompt(aSharedBrowser);
  ok(item, "The picker lists the tab to share");
  item.doCommand();
}

function clickAllowInSharePrompt() {
  PopupNotifications.panel.firstElementChild.button.click();
}

function allowAndWaitForPageReply(aBrowser) {
  return promiseMessage(null, clickAllowInSharePrompt, 1, aBrowser);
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
  let sharePromptShown = waitForSharePrompt();
  await startDisplayMediaRequest(aBrowser, aConstraints);
  await sharePromptShown;
  pickTabInSharePrompt(aSharedBrowser);
  return allowAndWaitForPageReply(aBrowser);
}

function getVideoConstraintsReceivedBy(aBrowser) {
  return SpecialPowers.spawn(aBrowser, [], () => {
    let [stream] = content.wrappedJSObject.gStreams;
    let [videoTrack] = stream.getVideoTracks();
    return videoTrack.getConstraints();
  });
}

async function closeTabAndWaitForSharingToEnd(aTab) {
  let recordingEnded = expectObserverCalled(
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
 * Tests that getDisplayMedia's video track reports the constraints the page
 * passed, and nothing Firefox adds internally to pick the kind of capture.
 */
add_task(async function testVideoTrackKeepsThePagesConstraints() {
  let requestingTab = await BrowserTestUtils.openNewForegroundTab(
    gBrowser,
    TEST_PAGE
  );
  let sharedTab = await addTabWithTitle("Shared tab");
  let pageVideoConstraints = { frameRate: { max: 30 } };

  let reply = await shareTab(
    requestingTab.linkedBrowser,
    sharedTab.linkedBrowser,
    { video: pageVideoConstraints }
  );
  is(reply, "ok", "getDisplayMedia resolves");

  Assert.deepEqual(
    await getVideoConstraintsReceivedBy(requestingTab.linkedBrowser),
    pageVideoConstraints,
    "The video track's constraints are the page's own"
  );

  await closeTabAndWaitForSharingToEnd(requestingTab);
  BrowserTestUtils.removeTab(sharedTab);
});
