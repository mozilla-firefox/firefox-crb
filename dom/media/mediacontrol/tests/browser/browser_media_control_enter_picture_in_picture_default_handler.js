/**
 * This test checks the default handler of the enterpictureinpicture action.
 * When the page has no handler, one video enters Picture-in-Picture: the video
 * that played last among the videos that can enter.
 */
// Import this in order to use the Picture-in-Picture test helpers.
Services.scriptloader.loadSubScript(
  "chrome://mochitests/content/browser/toolkit/components/pictureinpicture/tests/head.js",
  this
);

const PAGE_URL = GetTestWebBasedURL("file_enter_picture_in_picture.html");

add_setup(async function () {
  await SpecialPowers.pushPrefEnv({
    set: [["media.mediacontrol.testingevents.enabled", true]],
  });
});

add_task(async function testDefaultHandlerEntersPictureInPicture() {
  const tab = await createLoadedTabWrapper(PAGE_URL);
  await playMedia(tab, "video");
  await supportedKeysShouldEqualTo(tab, DEFAULT_KEYS_WITH_PIP);
  await startObservingPictureInPictureEvents(tab.linkedBrowser);

  let pipWindow = await enterPictureInPictureAndWait(tab);
  is(countPictureInPictureWindows(), 1, "one PiP window is open");
  await SpecialPowers.spawn(tab.linkedBrowser, [], () =>
    ContentTaskUtils.waitForCondition(
      () =>
        content.document.pictureInPictureElement ==
        content.document.getElementById("video"),
      "video is the Picture-in-Picture element"
    )
  );
  Assert.deepEqual(
    await getPictureInPictureEventCounts(tab.linkedBrowser),
    { request: 1, enter: 1, leave: 0 },
    "default handler requests PiP once"
  );

  await ensureMessageAndClosePiP(tab.linkedBrowser, "video", pipWindow);
  await SpecialPowers.spawn(tab.linkedBrowser, [], () =>
    ContentTaskUtils.waitForCondition(
      () => !content.document.pictureInPictureElement,
      "video leaves Picture-in-Picture"
    )
  );
  Assert.deepEqual(
    await getPictureInPictureEventCounts(tab.linkedBrowser),
    { request: 1, enter: 1, leave: 1 },
    "closing the window leaves PiP once"
  );

  info(`a paused video can enter PiP`);
  await pauseMedia(tab, "video");
  await supportedKeysShouldEqualTo(tab, DEFAULT_KEYS_WITH_PIP);
  pipWindow = await enterPictureInPictureAndWait(tab);
  await ensureMessageAndClosePiP(tab.linkedBrowser, "video", pipWindow);

  info(`a video that is already in PiP stays there`);
  await replayMedia(tab.linkedBrowser, "video");
  pipWindow = await triggerPictureInPicture(tab.linkedBrowser, "video");
  await startObservingPictureInPictureEvents(tab.linkedBrowser);
  tab.controller.enterPictureInPicture("useraction");
  await waitUntilActionsAreHandled(tab, "video");
  Assert.deepEqual(
    await getPictureInPictureEventCounts(tab.linkedBrowser),
    { request: 0, enter: 0, leave: 0 },
    "existing PiP is not requested again"
  );
  ok(!pipWindow.closed, "PiP window stays open");
  is(countPictureInPictureWindows(), 1, "no other PiP window opens");

  await ensureMessageAndClosePiP(tab.linkedBrowser, "video", pipWindow);
  await tab.close();
});

add_task(async function testPageHandlerReplacesDefaultHandler() {
  const tab = await createLoadedTabWrapper(PAGE_URL);
  await playMedia(tab, "video");
  await setPageHandler(tab);
  await supportedKeysShouldEqualTo(tab, DEFAULT_KEYS_WITH_PIP);
  await startObservingPictureInPictureEvents(tab.linkedBrowser);

  tab.controller.enterPictureInPicture("useraction");
  is(await waitForPageHandler(tab), "handled", "page handler runs");
  await waitUntilActionsAreHandled(tab, "video");
  Assert.deepEqual(
    await getPictureInPictureEventCounts(tab.linkedBrowser),
    { request: 0, enter: 0, leave: 0 },
    "default handler does not run"
  );
  assertNoPiPWindowsOpen();

  info(`clearing the page handler brings the default handler back`);
  await clearPageHandler(tab);
  await supportedKeysShouldEqualTo(tab, DEFAULT_KEYS_WITH_PIP);
  const pipWindow = await enterPictureInPictureAndWait(tab);
  Assert.deepEqual(
    await getPageHandlerDetails(tab),
    [{ action: ENTER_PIP_KEY, enterPictureInPictureReason: "useraction" }],
    "cleared page handler does not run again"
  );

  await ensureMessageAndClosePiP(tab.linkedBrowser, "video", pipWindow);
  await tab.close();
});

add_task(async function testDefaultHandlerIgnoresMediaThatCannotEnter() {
  for (const mediaId of ["audio", "video-audio-only", "video-no-pip"]) {
    info(`no PiP for '${mediaId}'`);
    const tab = await createLoadedTabWrapper(PAGE_URL);
    await playMediaAndWaitForMediaControl(tab.linkedBrowser, mediaId);
    await supportedKeysShouldEqualTo(tab, DEFAULT_KEYS);
    await enterPictureInPictureAndExpectNoRequest(tab, mediaId);
    await tab.close();
  }
});

add_task(async function testDefaultHandlerFollowsCapabilityChanges() {
  const tab = await createLoadedTabWrapper(PAGE_URL);
  await playMedia(tab, "video");
  await supportedKeysShouldEqualTo(tab, DEFAULT_KEYS_WITH_PIP);

  info(`disabling PiP on the playing video removes the key`);
  await setDisablePictureInPicture(tab.linkedBrowser, "video", true);
  await supportedKeysShouldEqualTo(tab, DEFAULT_KEYS);
  await enterPictureInPictureAndExpectNoRequest(tab, "video");

  info(`enabling PiP again adds the key back`);
  await setDisablePictureInPicture(tab.linkedBrowser, "video", false);
  await supportedKeysShouldEqualTo(tab, DEFAULT_KEYS_WITH_PIP);
  const pipWindow = await enterPictureInPictureAndWait(tab);
  await ensureMessageAndClosePiP(tab.linkedBrowser, "video", pipWindow);

  info(`disabling the Picture-in-Picture API stops the default handler`);
  await SpecialPowers.pushPrefEnv({
    set: [["dom.media-pip.enabled", false]],
  });
  await enterPictureInPictureAndExpectNoRequest(tab, "video");
  await supportedKeysShouldEqualTo(tab, DEFAULT_KEYS);
  await SpecialPowers.popPrefEnv();
  await tab.close();
});

add_task(async function testDefaultHandlerUsesVideoThatPlayedLastInFrame() {
  const tab = await createLoadedTabWrapper(PAGE_URL);
  await playMedia(tab, "video");
  await setDisablePictureInPicture(tab.linkedBrowser, "video-no-pip", false);
  await playMediaAndWaitForMediaControl(tab.linkedBrowser, "video-no-pip");
  await supportedKeysShouldEqualTo(tab, DEFAULT_KEYS_WITH_PIP);

  info(`the video that started last enters PiP`);
  let pipWindow = await enterPictureInPictureAndWait(
    tab,
    tab.linkedBrowser,
    "video-no-pip"
  );
  is(countPictureInPictureWindows(), 1, "only one PiP window opens");
  await ensureMessageAndClosePiP(tab.linkedBrowser, "video-no-pip", pipWindow);

  info(`the video that started first plays again, after the other video`);
  await replayMedia(tab.linkedBrowser, "video");
  pipWindow = await enterPictureInPictureAndWait(tab);
  await ensureMessageAndClosePiP(tab.linkedBrowser, "video", pipWindow);

  info(`a video that played later but cannot enter PiP is skipped`);
  await replayMedia(tab.linkedBrowser, "video-no-pip");
  await setDisablePictureInPicture(tab.linkedBrowser, "video-no-pip", true);
  await supportedKeysShouldEqualTo(tab, DEFAULT_KEYS_WITH_PIP);
  pipWindow = await enterPictureInPictureAndWait(tab);

  await ensureMessageAndClosePiP(tab.linkedBrowser, "video", pipWindow);
  await tab.close();
});

add_task(async function testDefaultHandlerUsesFrameOfVideoThatPlayedLast() {
  const tab = await createLoadedTabWrapper(PAGE_URL);
  await playMedia(tab, "video");
  const iframe = await playMediaInCrossOriginIframe(tab);
  await supportedKeysShouldEqualTo(tab, DEFAULT_KEYS_WITH_PIP);

  info(`only the iframe video, which started last, enters PiP`);
  await startObservingPictureInPictureEvents(tab.linkedBrowser);
  let pipWindow = await enterPictureInPictureAndWait(tab, iframe);
  await waitUntilActionsAreHandled(tab, "video");
  Assert.deepEqual(
    await getPictureInPictureEventCounts(tab.linkedBrowser),
    { request: 0, enter: 0, leave: 0 },
    "the main frame does not request PiP"
  );
  is(countPictureInPictureWindows(), 1, "only one PiP window opens");
  await ensureMessageAndClosePiP(iframe, "video", pipWindow, true);

  info(`the main frame video plays again, after the iframe video`);
  await replayMedia(iframe, "video");
  await replayMedia(tab.linkedBrowser, "video");
  await startObservingPictureInPictureEvents(iframe);
  pipWindow = await enterPictureInPictureAndWait(tab);
  is(countPictureInPictureWindows(), 1, "only one PiP window opens");
  await waitUntilFrameActionsAreHandled(tab, iframe, "video");
  Assert.deepEqual(
    await getPictureInPictureEventCounts(iframe),
    { request: 0, enter: 0, leave: 0 },
    "the iframe does not request PiP"
  );

  await ensureMessageAndClosePiP(tab.linkedBrowser, "video", pipWindow);

  info(`audio that plays in the main frame after the iframe video is ignored`);
  await replayMedia(iframe, "video");
  await playMediaAndWaitForMediaControl(tab.linkedBrowser, "audio");
  await startObservingPictureInPictureEvents(tab.linkedBrowser);
  pipWindow = await enterPictureInPictureAndWait(tab, iframe);
  await waitUntilActionsAreHandled(tab, "audio");
  Assert.deepEqual(
    await getPictureInPictureEventCounts(tab.linkedBrowser),
    { request: 0, enter: 0, leave: 0 },
    "the main frame does not request PiP"
  );
  await ensureMessageAndClosePiP(iframe, "video", pipWindow, true);
  await tab.close();

  info(`a video that can enter only after it played keeps its play order`);
  const tab2 = await createLoadedTabWrapper(PAGE_URL);
  await playMediaAndWaitForMediaControl(tab2.linkedBrowser, "video-no-pip");
  const iframe2 = await playMediaInCrossOriginIframe(tab2);
  await supportedKeysShouldEqualTo(tab2, DEFAULT_KEYS_WITH_PIP);
  await setDisablePictureInPicture(tab2.linkedBrowser, "video-no-pip", false);
  pipWindow = await enterPictureInPictureAndWait(tab2, iframe2);
  await ensureMessageAndClosePiP(iframe2, "video", pipWindow, true);
  await removeIframe(tab2);
  await supportedKeysShouldEqualTo(tab2, DEFAULT_KEYS_WITH_PIP);
  pipWindow = await enterPictureInPictureAndWait(
    tab2,
    tab2.linkedBrowser,
    "video-no-pip"
  );
  await ensureMessageAndClosePiP(tab2.linkedBrowser, "video-no-pip", pipWindow);
  await tab2.close();
});

add_task(async function testDefaultHandlerSkipsFramesThatCannotEnter() {
  info(`a main frame that played last with only audio is skipped`);
  let tab = await createLoadedTabWrapper(PAGE_URL);
  const iframe = await playMediaInCrossOriginIframe(tab);
  await playMediaAndWaitForMediaControl(tab.linkedBrowser, "audio");
  await supportedKeysShouldEqualTo(tab, DEFAULT_KEYS_WITH_PIP);
  let pipWindow = await enterPictureInPictureAndWait(tab, iframe);
  await ensureMessageAndClosePiP(iframe, "video", pipWindow, true);
  await tab.close();

  info(`an iframe that the permissions policy blocks is skipped`);
  tab = await createLoadedTabWrapper(PAGE_URL);
  await playMedia(tab, "video");
  await SpecialPowers.spawn(tab.linkedBrowser, [], () => {
    content.document.getElementById("iframe").allow =
      "picture-in-picture 'none'";
  });
  await playMediaInCrossOriginIframe(tab);
  await supportedKeysShouldEqualTo(tab, DEFAULT_KEYS_WITH_PIP);
  pipWindow = await enterPictureInPictureAndWait(tab);
  await ensureMessageAndClosePiP(tab.linkedBrowser, "video", pipWindow);
  await tab.close();
});

add_task(async function testDefaultHandlerMovesWhenLatestVideoGoesAway() {
  info(`removing the iframe video moves the key to the main frame video`);
  let tab = await createLoadedTabWrapper(PAGE_URL);
  await playMedia(tab, "video");
  await pauseMedia(tab, "video");
  const iframe = await playMediaInCrossOriginIframe(tab);
  await TestUtils.waitForCondition(
    () => tab.controller.isPlaying,
    "the controller knows that the iframe video plays"
  );
  await SpecialPowers.spawn(iframe, [], () =>
    content.document.getElementById("video").remove()
  );
  await TestUtils.waitForCondition(
    () => !tab.controller.isPlaying,
    "the controller handles the removal"
  );
  await supportedKeysShouldEqualTo(tab, DEFAULT_KEYS_WITH_PIP);
  let pipWindow = await enterPictureInPictureAndWait(tab);
  await ensureMessageAndClosePiP(tab.linkedBrowser, "video", pipWindow);
  await tab.close();

  info(`removing the iframe moves the key to the main frame video`);
  tab = await createLoadedTabWrapper(PAGE_URL);
  await playMedia(tab, "video");
  await playMediaInCrossOriginIframe(tab);
  await supportedKeysShouldEqualTo(tab, DEFAULT_KEYS_WITH_PIP);
  await removeIframe(tab);
  await supportedKeysShouldEqualTo(tab, DEFAULT_KEYS_WITH_PIP);
  pipWindow = await enterPictureInPictureAndWait(tab);
  await ensureMessageAndClosePiP(tab.linkedBrowser, "video", pipWindow);
  await tab.close();
});

add_task(async function testDefaultHandlerFollowsActiveMediaSession() {
  info(`an active session without the handler does not get the key`);
  const tab = await createLoadedTabWrapper(PAGE_URL);
  await SpecialPowers.spawn(tab.linkedBrowser, [], () =>
    content.wrappedJSObject.setPlayHandler()
  );
  await playMedia(tab, "audio");
  const iframe = await playMediaInCrossOriginIframe(tab);
  await makeMainFrameSessionActive(iframe);
  await supportedKeysShouldEqualTo(tab, DEFAULT_KEYS_WITH_PIP);
  const pipWindow = await enterPictureInPictureAndWait(tab, iframe);
  await ensureMessageAndClosePiP(iframe, "video", pipWindow, true);

  info(`an active session with the handler gets the key`);
  await setPageHandler(tab);
  await startObservingPictureInPictureEvents(iframe);
  tab.controller.enterPictureInPicture("useraction");
  is(await waitForPageHandler(tab), "handled", "page handler runs");
  await waitUntilFrameActionsAreHandled(tab, iframe, "video");
  Assert.deepEqual(
    await getPictureInPictureEventCounts(iframe),
    { request: 0, enter: 0, leave: 0 },
    "the last played frame does not request PiP"
  );
  assertNoPiPWindowsOpen();
  await tab.close();
});

// Call enterPictureInPicture() and wait until the video with `videoId` in
// `browsingContext` enters Picture-in-Picture. Return the PiP window.
async function enterPictureInPictureAndWait(
  tab,
  browsingContext = tab.linkedBrowser,
  videoId = "video"
) {
  const pipWindowOpened = BrowserTestUtils.domWindowOpenedAndLoaded(null);
  tab.controller.enterPictureInPicture("useraction");
  const pipWindow = await pipWindowOpened;
  await assertVideoIsBeingCloned(browsingContext, `#${videoId}`);
  return pipWindow;
}

// The media must play, so that the pause from waitUntilActionsAreHandled()
// shows that the action has been handled.
async function enterPictureInPictureAndExpectNoRequest(tab, mediaId) {
  await replayMedia(tab.linkedBrowser, mediaId);
  await startObservingPictureInPictureEvents(tab.linkedBrowser);
  tab.controller.enterPictureInPicture("useraction");
  await waitUntilActionsAreHandled(tab, mediaId);
  Assert.deepEqual(
    await getPictureInPictureEventCounts(tab.linkedBrowser),
    { request: 0, enter: 0, leave: 0 },
    "default handler does not request PiP"
  );
  assertNoPiPWindowsOpen();
}

// Play the media again, so that it becomes the media that played last.
function replayMedia(browsingContext, mediaId) {
  return SpecialPowers.spawn(browsingContext, [mediaId], async id => {
    const media = content.document.getElementById(id);
    if (!media.paused) {
      const paused = new Promise(r => (media.onpause = r));
      media.pause();
      await paused;
    }
    const playing = new Promise(r => (media.onplaying = r));
    await media.play();
    await playing;
  });
}

// Mute the iframe video, which makes the main frame session active again.
async function makeMainFrameSessionActive(iframe) {
  const sessionChanged = TestUtils.topicObserved(
    "active-media-session-changed"
  );
  await SpecialPowers.spawn(iframe, [], () => {
    content.document.getElementById("video").muted = true;
  });
  await sessionChanged;
}
