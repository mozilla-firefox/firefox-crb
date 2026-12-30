/**
 * This test checks when MediaController.supportedKeys has the
 * enterpictureinpicture key. The key is there when the page has a handler for
 * the action, or when the tab has a video that can enter Picture-in-Picture.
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

add_task(async function testKeyFollowsPageHandler() {
  const tab = await createLoadedTabWrapper(PAGE_URL);
  await playMedia(tab, "audio");
  await supportedKeysShouldEqualTo(tab, DEFAULT_KEYS);

  info(`setting a page handler adds the key`);
  await setPageHandler(tab);
  await supportedKeysShouldEqualTo(tab, DEFAULT_KEYS_WITH_PIP);

  info(`clearing the page handler removes the key`);
  await clearPageHandler(tab);
  await supportedKeysShouldEqualTo(tab, DEFAULT_KEYS);
  await tab.close();
});

add_task(async function testKeyFollowsVideoPlayback() {
  const tab = await createLoadedTabWrapper(PAGE_URL);
  info(`playing a video that can enter PiP adds the key`);
  await playMedia(tab, "video");
  await supportedKeysShouldEqualTo(tab, DEFAULT_KEYS_WITH_PIP);

  info(`pausing the video keeps the key`);
  await pauseMedia(tab, "video");
  await supportedKeysShouldEqualTo(tab, DEFAULT_KEYS_WITH_PIP);

  info(`stopping the video removes the key`);
  const deactivated = new Promise(r => (tab.controller.ondeactivated = r));
  tab.controller.stop();
  await supportedKeysShouldEqualTo(tab, DEFAULT_KEYS);
  await deactivated;
  await tab.close();
});

add_task(async function testKeyStaysForVideoInPictureInPicture() {
  const tab = await createLoadedTabWrapper(PAGE_URL);
  await playMedia(tab, "video");
  const pipWindow = await triggerPictureInPicture(tab.linkedBrowser, "video");
  await supportedKeysShouldEqualTo(tab, DEFAULT_KEYS_WITH_PIP);
  await ensureMessageAndClosePiP(tab.linkedBrowser, "video", pipWindow);
  await supportedKeysShouldEqualTo(tab, DEFAULT_KEYS_WITH_PIP);
  await tab.close();
});

add_task(async function testNoKeyForMediaThatCannotEnter() {
  for (const mediaId of ["audio", "video-audio-only", "video-no-pip"]) {
    info(`'${mediaId}' does not add the key`);
    const tab = await createLoadedTabWrapper(PAGE_URL);
    await playMediaAndWaitForMediaControl(tab.linkedBrowser, mediaId);
    await supportedKeysShouldEqualTo(tab, DEFAULT_KEYS);
    await tab.close();
  }
});

add_task(async function testKeyFollowsDisablePictureInPicture() {
  const tab = await createLoadedTabWrapper(PAGE_URL);
  await playMedia(tab, "video");
  await supportedKeysShouldEqualTo(tab, DEFAULT_KEYS_WITH_PIP);

  info(`adding disablepictureinpicture removes the key`);
  await setDisablePictureInPicture(tab.linkedBrowser, "video", true);
  await supportedKeysShouldEqualTo(tab, DEFAULT_KEYS);

  info(`removing disablepictureinpicture adds the key back`);
  await setDisablePictureInPicture(tab.linkedBrowser, "video", false);
  await supportedKeysShouldEqualTo(tab, DEFAULT_KEYS_WITH_PIP);
  await tab.close();
});

add_task(async function testKeyFollowsVideoSource() {
  const tab = await createLoadedTabWrapper(PAGE_URL);
  await playMedia(tab, "video");
  await supportedKeysShouldEqualTo(tab, DEFAULT_KEYS_WITH_PIP);

  info(`a new source without a video track removes the key`);
  await setMediaSource(tab.linkedBrowser, "video", "owl.mp3");
  await playMedia(tab, "video");
  await supportedKeysShouldEqualTo(tab, DEFAULT_KEYS);

  info(`a new source with a video track adds the key back`);
  await setMediaSource(tab.linkedBrowser, "video", "gizmo.mp4");
  await playMedia(tab, "video");
  await supportedKeysShouldEqualTo(tab, DEFAULT_KEYS_WITH_PIP);
  await tab.close();
});

add_task(async function testNoKeyWhenPictureInPictureIsDisabled() {
  await SpecialPowers.pushPrefEnv({
    set: [["dom.media-pip.enabled", false]],
  });
  const tab = await createLoadedTabWrapper(PAGE_URL);
  await playMediaAndWaitForMediaControl(tab.linkedBrowser, "video");
  await supportedKeysShouldEqualTo(tab, DEFAULT_KEYS);
  await tab.close();
  await SpecialPowers.popPrefEnv();
});

add_task(async function testKeyAfterPictureInPicturePrefChange() {
  const tab = await createLoadedTabWrapper(PAGE_URL);
  await playMedia(tab, "video");
  await supportedKeysShouldEqualTo(tab, DEFAULT_KEYS_WITH_PIP);

  info(`the video updates the key when the action reaches it`);
  await SpecialPowers.pushPrefEnv({
    set: [["dom.media-pip.enabled", false]],
  });
  tab.controller.enterPictureInPicture("useraction");
  await supportedKeysShouldEqualTo(tab, DEFAULT_KEYS);

  info(`after the pref is enabled again, playing the video adds the key back`);
  await SpecialPowers.popPrefEnv();
  await pauseMedia(tab, "video");
  await playMedia(tab, "video");
  await supportedKeysShouldEqualTo(tab, DEFAULT_KEYS_WITH_PIP);
  await tab.close();
});

add_task(async function testNoKeyWhenPermissionsPolicyBlocksIframe() {
  const tab = await createLoadedTabWrapper(PAGE_URL);
  await SpecialPowers.spawn(tab.linkedBrowser, [], () => {
    content.document.getElementById("iframe").allow =
      "picture-in-picture 'none'";
  });
  await playMediaInCrossOriginIframe(tab);
  await supportedKeysShouldEqualTo(tab, DEFAULT_KEYS);
  await tab.close();
});

add_task(async function testKeyFollowsIframeRemoval() {
  info(`removing the iframe with the only video removes the key`);
  let tab = await createLoadedTabWrapper(PAGE_URL);
  await playMediaInCrossOriginIframe(tab);
  await supportedKeysShouldEqualTo(tab, DEFAULT_KEYS_WITH_PIP);
  const deactivated = new Promise(r => (tab.controller.ondeactivated = r));
  await removeIframe(tab);
  await supportedKeysShouldEqualTo(tab, DEFAULT_KEYS);
  await deactivated;
  await tab.close();

  info(`removing the iframe keeps the key for the main frame video`);
  tab = await createLoadedTabWrapper(PAGE_URL);
  await playMedia(tab, "video");
  await playMediaInCrossOriginIframe(tab);
  await removeIframe(tab);
  await supportedKeysShouldEqualTo(tab, DEFAULT_KEYS_WITH_PIP);
  await tab.close();
});

add_task(async function testKeyFollowsIframeNavigation() {
  const tab = await createLoadedTabWrapper(PAGE_URL);
  const iframe = await playMediaInCrossOriginIframe(tab);
  await supportedKeysShouldEqualTo(tab, DEFAULT_KEYS_WITH_PIP);

  info(`navigating the iframe away from its video removes the key`);
  await loadCrossOriginIframe(
    tab.linkedBrowser,
    GetTestWebBasedURL("file_iframe_media.html", { crossOrigin: true }).replace(
      "https://example.org",
      "https://example.net"
    )
  );
  is(tab.linkedBrowser.browsingContext.children[0], iframe, "same context");
  await supportedKeysShouldEqualTo(tab, DEFAULT_KEYS);

  info(`playing the video of the new document adds the key back`);
  await playMediaAndWaitForMediaControl(iframe, "video");
  await supportedKeysShouldEqualTo(tab, DEFAULT_KEYS_WITH_PIP);
  await tab.close();
});

add_task(async function testKeyFollowsBackForwardCache() {
  const tab = await createLoadedTabWrapper(
    GetTestWebBasedURL("file_non_looping_media.html")
  );
  const browser = tab.linkedBrowser;
  await playMedia(tab, "video");
  await supportedKeysShouldEqualTo(tab, DEFAULT_KEYS_WITH_PIP);
  await pauseMedia(tab, "video");

  // A request in progress, such as the video download, keeps the page out of
  // the back-forward cache.
  await TestUtils.waitForCondition(
    () =>
      SpecialPowers.spawn(
        browser,
        [],
        () => !content.document.documentLoadGroup.activeCount
      ),
    "the page has no request in progress"
  );

  info(`a page that goes into the back-forward cache removes the key`);
  BrowserTestUtils.startLoadingURIString(
    browser,
    GetTestWebBasedURL("file_empty_title.html")
  );
  await BrowserTestUtils.browserLoaded(browser);
  await supportedKeysShouldEqualTo(tab, DEFAULT_KEYS);

  info(`a page that comes back from the back-forward cache adds the key back`);
  const restored = BrowserTestUtils.waitForContentEvent(
    browser,
    "pageshow",
    false,
    e => e.persisted
  );
  browser.goBack();
  await restored;
  await playMedia(tab, "video");
  await supportedKeysShouldEqualTo(tab, DEFAULT_KEYS_WITH_PIP);

  const pipWindowOpened = BrowserTestUtils.domWindowOpenedAndLoaded(null);
  browser.browsingContext.mediaController.enterPictureInPicture("useraction");
  const pipWindow = await pipWindowOpened;
  await assertVideoIsBeingCloned(browser, "#video");

  await ensureMessageAndClosePiP(browser, "video", pipWindow);
  await tab.close();
});
