/**
 * This test checks that MediaController.enterPictureInPicture() sends the
 * enterpictureinpicture action with its reason to the page handler, and that
 * the handler can put a video in Picture-in-Picture.
 */
// Import this in order to use the Picture-in-Picture test helpers.
Services.scriptloader.loadSubScript(
  "chrome://mochitests/content/browser/toolkit/components/pictureinpicture/tests/head.js",
  this
);

const PAGE_URL = GetTestWebBasedURL("file_enter_picture_in_picture.html");

const ENTER_PIP_REASONS = ["other", "useraction", "contentoccluded"];

add_setup(async function () {
  await SpecialPowers.pushPrefEnv({
    set: [["media.mediacontrol.testingevents.enabled", true]],
  });
});

add_task(async function testPageHandlerEntersPictureInPicture() {
  for (const reason of ENTER_PIP_REASONS) {
    info(`page handler opens PiP for reason '${reason}'`);
    const tab = await createLoadedTabWrapper(PAGE_URL);
    await playMedia(tab, "video");
    await setPageHandler(tab, "video");
    await supportedKeysShouldEqualTo(tab, DEFAULT_KEYS_WITH_PIP);
    await startObservingPictureInPictureEvents(tab.linkedBrowser);

    const pipWindowOpened = BrowserTestUtils.domWindowOpenedAndLoaded(null);
    await SpecialPowers.spawn(tab.linkedBrowser, [], () =>
      content.document.notifyUserGestureActivation()
    );
    tab.controller.enterPictureInPicture(reason);
    is(
      await waitForPageHandler(tab),
      "entered",
      "requestPictureInPicture() resolves"
    );
    const pipWindow = await pipWindowOpened;

    Assert.deepEqual(
      await getPageHandlerDetails(tab),
      [{ action: ENTER_PIP_KEY, enterPictureInPictureReason: reason }],
      "handler runs once with the reason"
    );
    ok(
      await SpecialPowers.spawn(
        tab.linkedBrowser,
        [],
        () =>
          content.document.pictureInPictureElement ==
          content.document.getElementById("video")
      ),
      "video is the Picture-in-Picture element"
    );
    is(countPictureInPictureWindows(), 1, "one PiP window is open");
    Assert.deepEqual(
      await getPictureInPictureEventCounts(tab.linkedBrowser),
      { request: 0, enter: 1, leave: 0 },
      "enterpictureinpicture fires once"
    );

    await ensureMessageAndClosePiP(tab.linkedBrowser, "video", pipWindow);
    await tab.close();
  }
});

add_task(async function testPageHandlerForMediaWithoutVideo() {
  const tab = await createLoadedTabWrapper(PAGE_URL);
  await playMedia(tab, "audio");
  await setPageHandler(tab);
  await supportedKeysShouldEqualTo(tab, DEFAULT_KEYS_WITH_PIP);

  tab.controller.enterPictureInPicture("other");
  is(await waitForPageHandler(tab), "handled", "page handler runs");
  Assert.deepEqual(
    await getPageHandlerDetails(tab),
    [{ action: ENTER_PIP_KEY, enterPictureInPictureReason: "other" }],
    "handler runs once with the reason"
  );
  await tab.close();
});

add_task(async function testPageHandlerWithoutUserActivation() {
  const tab = await createLoadedTabWrapper(PAGE_URL);
  await playMedia(tab, "video");
  await setPageHandler(tab, "video");
  await supportedKeysShouldEqualTo(tab, DEFAULT_KEYS_WITH_PIP);

  tab.controller.enterPictureInPicture("useraction");
  is(
    await waitForPageHandler(tab),
    "NotAllowedError",
    "requestPictureInPicture() needs user activation"
  );
  assertNoPiPWindowsOpen();
  await tab.close();
});

add_task(async function testMediaControlKeySendsAction() {
  const tab = await createLoadedTabWrapper(PAGE_URL);
  await playMedia(tab, "video");
  await setPageHandler(tab);
  await supportedKeysShouldEqualTo(tab, DEFAULT_KEYS_WITH_PIP);

  info(
    `a media control key event sends the action with the user action reason`
  );
  MediaControlService.generateMediaControlKey(ENTER_PIP_KEY);
  is(await waitForPageHandler(tab), "handled", "page handler runs");
  Assert.deepEqual(
    await getPageHandlerDetails(tab),
    [{ action: ENTER_PIP_KEY, enterPictureInPictureReason: "useraction" }],
    "handler runs once with the reason"
  );
  await tab.close();
});
