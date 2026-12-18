/* Any copyright is dedicated to the Public Domain.
   http://creativecommons.org/publicdomain/zero/1.0/ */

"use strict";

const { NimbusTestUtils } = ChromeUtils.importESModule(
  "resource://testing-common/NimbusTestUtils.sys.mjs"
);

const TEST_ROOT = getRootDirectory(gTestPath).replace(
  "chrome://mochitests/content/",
  "https://example.com/"
);
const TEST_PAGE = TEST_ROOT + "get_user_media.html";
const SHARED_TAB_TITLE = "Title of the shared tab";
const permissionError =
  "error: NotAllowedError: The request is not allowed " +
  "by the user agent or the platform in the current context.";

/**
 * Opens the screen sharing picker and looks up the tab entry.
 *
 * @param {Element} aBrowser - The browser requesting screen sharing.
 * @param {number} aBrowserId - The browserId of the tab to look up.
 * @returns {Promise<Element|null>} The tab entry, if listed.
 */
async function openPickerAndFindTab(aBrowser, aBrowserId) {
  let promise = promisePopupNotificationShown("webRTC-shareDevices");
  await promiseRequestDevice(false, true, null, "screen", aBrowser);
  await promise;
  checkDeviceSelectors(["screen"]);

  let menulist = document.getElementById("webRTC-selectWindow-menulist");
  for (let i = 0; i < menulist.itemCount; ++i) {
    let item = menulist.getItemAtIndex(i);
    if (item.mediaSource == "browser" && item.deviceId == String(aBrowserId)) {
      return item;
    }
  }
  return null;
}

async function denyPicker(aBrowser) {
  let observerPromise = expectObserverCalled("getUserMedia:response:deny");
  await promiseMessage(
    permissionError,
    () => activateSecondaryAction(kActionDeny),
    1,
    aBrowser
  );
  await observerPromise;
  SitePermissions.removeFromPrincipal(null, "screen", aBrowser);
}

/**
 * Tests sharing a tab that was opened after a previous request.
 */
add_task(async function testTabSharing() {
  await SpecialPowers.pushPrefEnv({
    set: [["media.getusermedia.browser.enabled", true]],
  });
  let tab = await BrowserTestUtils.openNewForegroundTab(gBrowser, TEST_PAGE);
  let browser = tab.linkedBrowser;

  await openPickerAndFindTab(browser, browser.browserId);
  await denyPicker(browser);

  let sharedTab = BrowserTestUtils.addTab(
    gBrowser,
    `data:text/html,<title>${SHARED_TAB_TITLE}</title>`
  );
  await BrowserTestUtils.browserLoaded(sharedTab.linkedBrowser);
  await TestUtils.waitForCondition(
    () => sharedTab.linkedBrowser.contentTitle == SHARED_TAB_TITLE,
    "Waiting for the tab title"
  );

  let menuitem = await openPickerAndFindTab(
    browser,
    sharedTab.linkedBrowser.browserId
  );
  is(
    menuitem?.label,
    SHARED_TAB_TITLE,
    "The picker lists the new tab with its title"
  );
  if (!menuitem) {
    await denyPicker(browser);
    BrowserTestUtils.removeTab(sharedTab);
    await BrowserTestUtils.removeTab(tab);
    return;
  }

  menuitem.doCommand();
  let observerPromise1 = expectObserverCalled("getUserMedia:response:allow");
  let observerPromise2 = expectObserverCalled("recording-device-events");
  await promiseMessage(
    "ok",
    () => PopupNotifications.panel.firstElementChild.button.click(),
    1,
    browser
  );
  await observerPromise1;
  await observerPromise2;

  let label = await SpecialPowers.spawn(browser, [], () => {
    return content.wrappedJSObject.gStreams[0].getVideoTracks()[0].label;
  });
  is(label, "Tab", "The track label does not expose the tab title");

  let recordingEndedPromise = expectObserverCalled(
    "recording-window-ended",
    1,
    browser.browsingContext
  );
  await BrowserTestUtils.removeTab(tab);
  await recordingEndedPromise;
  BrowserTestUtils.removeTab(sharedTab);
});

async function addTabToShare() {
  let tab = BrowserTestUtils.addTab(
    gBrowser,
    `data:text/html,<title>${SHARED_TAB_TITLE}</title>`
  );
  await BrowserTestUtils.browserLoaded(tab.linkedBrowser);
  return tab;
}

/**
 * Shares aSharedTab with the page in aBrowser through the screen sharing picker.
 *
 * This drives the screen sharing doorhanger, which the Screensharing Revamp
 * replaces with a tab dialog. Update it to use the new UI once that ships:
 * https://bugzilla.mozilla.org/show_bug.cgi?id=2100091
 *
 * @param {Element} aBrowser - The browser requesting screen sharing.
 * @param {Element} aSharedTab - The tab to share.
 */
async function shareTab(aBrowser, aSharedTab) {
  let menuitem = await openPickerAndFindTab(
    aBrowser,
    aSharedTab.linkedBrowser.browserId
  );
  ok(menuitem, "The picker lists the tab to share");
  menuitem.doCommand();
  let observerPromise1 = expectObserverCalled("getUserMedia:response:allow");
  let observerPromise2 = expectObserverCalled("recording-device-events");
  await promiseMessage(
    "ok",
    () => PopupNotifications.panel.firstElementChild.button.click(),
    1,
    aBrowser
  );
  await observerPromise1;
  await observerPromise2;
}

async function waitForBeingShared(aTab, aShared) {
  return BrowserTestUtils.waitForMutationCondition(
    aTab,
    { attributes: true },
    () => aTab.hasAttribute("is-being-shared") == aShared,
    {
      msg: `Waiting for is-being-shared to be ${aShared ? "set" : "removed"}`,
    }
  );
}

/**
 * Tests that the shared tab, not the sharing tab, gets is-being-shared, and
 * that it is removed once the stream is closed.
 */
add_task(async function testSharedTabAttribute() {
  await SpecialPowers.pushPrefEnv({
    set: [["media.getusermedia.browser.enabled", true]],
  });
  let tab = await BrowserTestUtils.openNewForegroundTab(gBrowser, TEST_PAGE);
  let browser = tab.linkedBrowser;
  let sharedTab = await addTabToShare();

  await shareTab(browser, sharedTab);
  await waitForBeingShared(sharedTab, true);
  ok(
    sharedTab.hasAttribute("is-being-shared"),
    "The shared tab is marked as being shared"
  );
  ok(
    !tab.hasAttribute("is-being-shared"),
    "The tab doing the sharing is not marked as being shared"
  );

  await closeStream(false, null, true);
  await waitForBeingShared(sharedTab, false);
  ok(
    !sharedTab.hasAttribute("is-being-shared"),
    "The shared tab is no longer marked once the stream is closed"
  );

  BrowserTestUtils.removeTab(sharedTab);
  BrowserTestUtils.removeTab(tab);
});

/**
 * Tests that is-being-shared is removed when the tab doing the sharing closes.
 */
add_task(async function testSharedTabAttributeOnSharingTabClose() {
  await SpecialPowers.pushPrefEnv({
    set: [["media.getusermedia.browser.enabled", true]],
  });
  let tab = await BrowserTestUtils.openNewForegroundTab(gBrowser, TEST_PAGE);
  let browser = tab.linkedBrowser;
  let sharedTab = await addTabToShare();

  await shareTab(browser, sharedTab);
  await waitForBeingShared(sharedTab, true);

  let recordingEndedPromise = expectObserverCalled(
    "recording-window-ended",
    1,
    browser.browsingContext
  );
  BrowserTestUtils.removeTab(tab);
  await recordingEndedPromise;
  await waitForBeingShared(sharedTab, false);
  ok(
    !sharedTab.hasAttribute("is-being-shared"),
    "The shared tab is no longer marked once the sharing tab is closed"
  );

  BrowserTestUtils.removeTab(sharedTab);
});

/**
 * Tests that is-being-shared is removed when the shared tab is unloaded.
 */
add_task(async function testSharedTabAttributeOnSharedTabUnload() {
  await SpecialPowers.pushPrefEnv({
    set: [["media.getusermedia.browser.enabled", true]],
  });
  let tab = await BrowserTestUtils.openNewForegroundTab(gBrowser, TEST_PAGE);
  let browser = tab.linkedBrowser;
  let sharedTab = await addTabToShare();

  await shareTab(browser, sharedTab);
  await waitForBeingShared(sharedTab, true);

  ok(gBrowser.discardBrowser(sharedTab), "The shared tab was unloaded");
  ok(
    !sharedTab.hasAttribute("is-being-shared"),
    "The shared tab is no longer marked once it is unloaded"
  );

  await closeStream(false, null, true);
  ok(
    !sharedTab.hasAttribute("is-being-shared"),
    "The unloaded tab is still not marked once the stream is closed"
  );

  BrowserTestUtils.removeTab(sharedTab);
  BrowserTestUtils.removeTab(tab);
});

/**
 * Tests that is-being-shared follows the shared tab into a new window, and is
 * still removed from it once the stream is closed.
 */
add_task(async function testSharedTabAttributeAfterTearOff() {
  await SpecialPowers.pushPrefEnv({
    set: [["media.getusermedia.browser.enabled", true]],
  });
  let tab = await BrowserTestUtils.openNewForegroundTab(gBrowser, TEST_PAGE);
  let browser = tab.linkedBrowser;
  let sharedTab = await addTabToShare();

  await shareTab(browser, sharedTab);
  await waitForBeingShared(sharedTab, true);

  let win = gBrowser.replaceTabWithWindow(sharedTab);
  await whenDelayedStartupFinished(win);
  let movedTab = win.gBrowser.selectedTab;
  ok(
    movedTab.hasAttribute("is-being-shared"),
    "The torn off tab is still marked as being shared"
  );

  await closeStream(
    false,
    null,
    true,
    browser.browsingContext,
    browser.browsingContext
  );
  await waitForBeingShared(movedTab, false);
  ok(
    !movedTab.hasAttribute("is-being-shared"),
    "The torn off tab is no longer marked once the stream is closed"
  );

  await BrowserTestUtils.closeWindow(win);
  BrowserTestUtils.removeTab(tab);
});

/**
 * Tests that sharing a camera and microphone does not mark any tab as being
 * shared.
 */
add_task(async function testNoSharedTabAttributeForCamera() {
  await SpecialPowers.pushPrefEnv({
    set: [
      [PREF_PERMISSION_FAKE, true],
      [PREF_AUDIO_LOOPBACK, ""],
      [PREF_VIDEO_LOOPBACK, ""],
      [PREF_FAKE_STREAMS, true],
      [PREF_FOCUS_SOURCE, false],
    ],
  });
  let tab = await BrowserTestUtils.openNewForegroundTab(gBrowser, TEST_PAGE);
  let browser = tab.linkedBrowser;

  let promise = promisePopupNotificationShown("webRTC-shareDevices");
  let observerPromise = expectObserverCalled("getUserMedia:request");
  await promiseRequestDevice(true, true, null, null, browser);
  await promise;
  await observerPromise;
  checkDeviceSelectors(["microphone", "camera"]);

  let observerPromise1 = expectObserverCalled("getUserMedia:response:allow");
  let observerPromise2 = expectObserverCalled("recording-device-events");
  await promiseMessage(
    "ok",
    () => PopupNotifications.panel.firstElementChild.button.click(),
    1,
    browser
  );
  await observerPromise1;
  await observerPromise2;
  await checkSharingUI({ audio: true, video: true });

  ok(
    !gBrowser.tabs.some(t => t.hasAttribute("is-being-shared")),
    "No tab is marked as being shared"
  );

  await closeStream(false, null, true);
  BrowserTestUtils.removeTab(tab);
});

/**
 * Tests that while the screenSharing feature is disabled, the sharing
 * indicator stays on the tab doing the sharing.
 */
add_task(async function testSharingIndicatorWithFeatureDisabled() {
  await SpecialPowers.pushPrefEnv({
    set: [["media.getusermedia.browser.enabled", true]],
  });
  let tab = await BrowserTestUtils.openNewForegroundTab(gBrowser, TEST_PAGE);
  let browser = tab.linkedBrowser;
  let sharedTab = await addTabToShare();

  await shareTab(browser, sharedTab);
  await waitForBeingShared(sharedTab, true);
  is(
    tab.getAttribute("sharing"),
    "screen",
    "The tab doing the sharing has the sharing indicator"
  );
  ok(
    !sharedTab.hasAttribute("sharing"),
    "The shared tab has no sharing indicator"
  );
  is(
    getComputedStyle(sharedTab.sharingIcon).display,
    "none",
    "The sharing icon of the shared tab is hidden"
  );

  await closeStream(false, null, true);
  await waitForBeingShared(sharedTab, false);
  ok(!tab.hasAttribute("sharing"), "The sharing indicator is gone");

  BrowserTestUtils.removeTab(sharedTab);
  BrowserTestUtils.removeTab(tab);
});

/**
 * Tests that while the screenSharing feature is enabled, the sharing indicator
 * is on the shared tab instead of the tab doing the sharing, and that it is
 * removed once the stream is closed.
 */
add_task(async function testSharingIndicatorOnSharedTab() {
  await SpecialPowers.pushPrefEnv({
    set: [["media.getusermedia.browser.enabled", true]],
  });
  let doExperimentCleanup = await NimbusTestUtils.enrollWithFeatureConfig({
    featureId: "screenSharing",
    value: { enabled: true },
  });
  let tab = await BrowserTestUtils.openNewForegroundTab(gBrowser, TEST_PAGE);
  let browser = tab.linkedBrowser;
  let sharedTab = await addTabToShare();

  await shareTab(browser, sharedTab);
  await waitForBeingShared(sharedTab, true);
  is(
    sharedTab.getAttribute("sharing"),
    "tab",
    "The shared tab has the sharing indicator"
  );
  ok(
    !tab.hasAttribute("sharing"),
    "The tab doing the sharing has no sharing indicator"
  );
  isnot(
    getComputedStyle(sharedTab.sharingIcon).display,
    "none",
    "The sharing icon of the shared tab is shown"
  );
  is(
    browser.sharingState.webRTC.screen,
    "Browser",
    "The tab doing the sharing is still known to share a tab"
  );

  await closeStream(false, null, true);
  await waitForBeingShared(sharedTab, false);
  ok(
    !sharedTab.hasAttribute("sharing"),
    "The shared tab has no sharing indicator once the stream is closed"
  );
  ok(
    !tab.hasAttribute("sharing"),
    "The tab doing the sharing still has no sharing indicator"
  );

  BrowserTestUtils.removeTab(sharedTab);
  BrowserTestUtils.removeTab(tab);
  await doExperimentCleanup();
});

/**
 * Tests that the sharing indicator follows the shared tab into a new window,
 * and is still removed from it once the stream is closed.
 */
add_task(async function testSharingIndicatorAfterTearOff() {
  await SpecialPowers.pushPrefEnv({
    set: [["media.getusermedia.browser.enabled", true]],
  });
  let doExperimentCleanup = await NimbusTestUtils.enrollWithFeatureConfig({
    featureId: "screenSharing",
    value: { enabled: true },
  });
  let tab = await BrowserTestUtils.openNewForegroundTab(gBrowser, TEST_PAGE);
  let browser = tab.linkedBrowser;
  let sharedTab = await addTabToShare();

  await shareTab(browser, sharedTab);
  await waitForBeingShared(sharedTab, true);

  let win = gBrowser.replaceTabWithWindow(sharedTab);
  await whenDelayedStartupFinished(win);
  let movedTab = win.gBrowser.selectedTab;
  is(
    movedTab.getAttribute("sharing"),
    "tab",
    "The torn off tab still has the sharing indicator"
  );

  await closeStream(
    false,
    null,
    true,
    browser.browsingContext,
    browser.browsingContext
  );
  await waitForBeingShared(movedTab, false);
  ok(
    !movedTab.hasAttribute("sharing"),
    "The torn off tab has no sharing indicator once the stream is closed"
  );

  await BrowserTestUtils.closeWindow(win);
  BrowserTestUtils.removeTab(tab);
  await doExperimentCleanup();
});

function listenForTabShareChanges() {
  let changes = { count: 0 };
  let listener = () => changes.count++;
  webrtcUI.on("tab-share-changed", listener);
  changes.stop = () => webrtcUI.off("tab-share-changed", listener);
  registerCleanupFunction(changes.stop);
  return changes;
}

function waitForTabShareCount(aCount) {
  return TestUtils.waitForCondition(
    () => webrtcUI.getTabShares().length == aCount,
    `Waiting for ${aCount} tab shares`
  );
}

/**
 * Tests that getTabShares() lists the shared and sharing tabs, and that
 * tab-share-changed fires once when sharing starts and once when it stops.
 */
add_task(async function testTabSharesForAnotherTab() {
  await SpecialPowers.pushPrefEnv({
    set: [["media.getusermedia.browser.enabled", true]],
  });
  let tab = await BrowserTestUtils.openNewForegroundTab(gBrowser, TEST_PAGE);
  let browser = tab.linkedBrowser;
  let sharedTab = await addTabToShare();
  let changes = listenForTabShareChanges();

  await shareTab(browser, sharedTab);
  await waitForTabShareCount(1);
  let [share] = webrtcUI.getTabShares();
  is(share.sharedBrowser, sharedTab.linkedBrowser, "The shared tab is listed");
  is(share.sharingBrowser, browser, "The sharing tab is listed");
  is(changes.count, 1, "tab-share-changed fired once when sharing started");

  await closeStream(false, null, true);
  await waitForTabShareCount(0);
  is(changes.count, 2, "tab-share-changed fired once when sharing stopped");

  changes.stop();
  BrowserTestUtils.removeTab(sharedTab);
  BrowserTestUtils.removeTab(tab);
});

function setVideoTrackEnabled(aBrowser, aEnabled) {
  return SpecialPowers.spawn(aBrowser, [aEnabled], enabled => {
    content.wrappedJSObject.gStreams[0].getVideoTracks()[0].enabled = enabled;
  });
}

function waitForScreenState(aBrowser, aState) {
  return TestUtils.waitForCondition(
    () => aBrowser.sharingState?.webRTC?.screen == aState,
    `Waiting for the screen sharing state to be ${aState}`
  );
}

/**
 * Tests that a paused tab share is still listed, and that pausing or resuming
 * doesn't fire tab-share-changed.
 */
add_task(async function testTabSharesNoEventOnPause() {
  await SpecialPowers.pushPrefEnv({
    set: [["media.getusermedia.browser.enabled", true]],
  });
  let tab = await BrowserTestUtils.openNewForegroundTab(gBrowser, TEST_PAGE);
  let browser = tab.linkedBrowser;
  let sharedTab = await addTabToShare();
  let changes = listenForTabShareChanges();

  await shareTab(browser, sharedTab);
  await waitForTabShareCount(1);
  is(changes.count, 1, "tab-share-changed fired once when sharing started");

  await setVideoTrackEnabled(browser, false);
  await waitForScreenState(browser, "BrowserPaused");
  is(webrtcUI.getTabShares().length, 1, "A paused share is still listed");
  is(changes.count, 1, "Pausing doesn't fire tab-share-changed");

  await setVideoTrackEnabled(browser, true);
  await waitForScreenState(browser, "Browser");
  is(webrtcUI.getTabShares().length, 1, "A resumed share is still listed");
  is(changes.count, 1, "Resuming doesn't fire tab-share-changed");

  await closeStream(false, null, true);
  await waitForTabShareCount(0);

  changes.stop();
  BrowserTestUtils.removeTab(sharedTab);
  BrowserTestUtils.removeTab(tab);
});

/**
 * Unlike closeStream(), doesn't check that the global indicator is hidden, so
 * it can stop one share while another continues.
 *
 * @param {Element} aBrowser - The browser whose streams to close.
 */
function closeStreamInBrowser(aBrowser) {
  return SpecialPowers.spawn(aBrowser, [], () =>
    content.wrappedJSObject.closeStream()
  );
}

/**
 * Tests that two tab shares are listed oldest first, and that stopping one
 * leaves the other.
 */
add_task(async function testTabSharesTwoShares() {
  await SpecialPowers.pushPrefEnv({
    set: [["media.getusermedia.browser.enabled", true]],
  });
  let changes = listenForTabShareChanges();

  let firstTab = await BrowserTestUtils.openNewForegroundTab(
    gBrowser,
    TEST_PAGE
  );
  let firstSharedTab = await addTabToShare();
  await shareTab(firstTab.linkedBrowser, firstSharedTab);
  await waitForTabShareCount(1);

  let secondTab = await BrowserTestUtils.openNewForegroundTab(
    gBrowser,
    TEST_PAGE
  );
  let secondSharedTab = await addTabToShare();
  await shareTab(secondTab.linkedBrowser, secondSharedTab);
  await waitForTabShareCount(2);

  let shares = webrtcUI.getTabShares();
  is(
    shares[0].sharedBrowser,
    firstSharedTab.linkedBrowser,
    "The first shared tab is listed first"
  );
  is(
    shares[0].sharingBrowser,
    firstTab.linkedBrowser,
    "The first sharing tab is listed first"
  );
  is(
    shares[1].sharedBrowser,
    secondSharedTab.linkedBrowser,
    "The second shared tab is listed second"
  );
  is(
    shares[1].sharingBrowser,
    secondTab.linkedBrowser,
    "The second sharing tab is listed second"
  );
  is(changes.count, 2, "tab-share-changed fired once for each share");

  await closeStreamInBrowser(firstTab.linkedBrowser);
  await waitForTabShareCount(1);
  let [share] = webrtcUI.getTabShares();
  is(
    share.sharedBrowser,
    secondSharedTab.linkedBrowser,
    "The second shared tab is still listed"
  );
  is(
    share.sharingBrowser,
    secondTab.linkedBrowser,
    "The second sharing tab is still listed"
  );
  is(changes.count, 3, "tab-share-changed fired once when one share stopped");

  await closeStream(false, null, true);
  await waitForTabShareCount(0);
  is(changes.count, 4, "tab-share-changed fired once when sharing stopped");

  changes.stop();
  BrowserTestUtils.removeTab(secondSharedTab);
  BrowserTestUtils.removeTab(secondTab);
  BrowserTestUtils.removeTab(firstSharedTab);
  BrowserTestUtils.removeTab(firstTab);
});

/**
 * Tests that an unloaded shared tab isn't listed, and that tab-share-changed
 * fires once the share stops. Unloading doesn't end the capture yet (bug
 * 2102622).
 */
add_task(async function testTabSharesSharedTabDiscarded() {
  await SpecialPowers.pushPrefEnv({
    set: [["media.getusermedia.browser.enabled", true]],
  });
  let tab = await BrowserTestUtils.openNewForegroundTab(gBrowser, TEST_PAGE);
  let browser = tab.linkedBrowser;
  let sharedTab = await addTabToShare();
  let changes = listenForTabShareChanges();

  await shareTab(browser, sharedTab);
  await waitForTabShareCount(1);
  is(changes.count, 1, "tab-share-changed fired once when sharing started");

  ok(gBrowser.discardBrowser(sharedTab), "The shared tab was unloaded");
  is(webrtcUI.getTabShares().length, 0, "An unloaded shared tab isn't listed");

  await closeStream(false, null, true);
  is(changes.count, 2, "tab-share-changed fired once when sharing stopped");

  changes.stop();
  BrowserTestUtils.removeTab(sharedTab);
  BrowserTestUtils.removeTab(tab);
});

/**
 * Tests that a share follows the shared tab into a new window, without firing
 * tab-share-changed.
 */
add_task(async function testTabSharesAfterTearOff() {
  await SpecialPowers.pushPrefEnv({
    set: [["media.getusermedia.browser.enabled", true]],
  });
  let tab = await BrowserTestUtils.openNewForegroundTab(gBrowser, TEST_PAGE);
  let browser = tab.linkedBrowser;
  let sharedTab = await addTabToShare();
  let changes = listenForTabShareChanges();

  await shareTab(browser, sharedTab);
  await waitForTabShareCount(1);
  is(changes.count, 1, "tab-share-changed fired once when sharing started");

  let win = gBrowser.replaceTabWithWindow(sharedTab);
  await whenDelayedStartupFinished(win);
  let movedBrowser = win.gBrowser.selectedBrowser;
  let [share] = webrtcUI.getTabShares();
  is(share.sharedBrowser, movedBrowser, "The share follows the torn off tab");
  is(share.sharingBrowser, browser, "The sharing tab is unchanged");
  is(
    changes.count,
    1,
    "Tearing off the shared tab doesn't fire tab-share-changed"
  );

  await closeStream(
    false,
    null,
    true,
    browser.browsingContext,
    browser.browsingContext
  );
  await waitForTabShareCount(0);
  is(changes.count, 2, "tab-share-changed fired once when sharing stopped");

  changes.stop();
  await BrowserTestUtils.closeWindow(win);
  BrowserTestUtils.removeTab(tab);
});

function getSharedTabNotification(aWindow) {
  return aWindow.document.querySelector(
    "notification-message[value='webrtc-sharing-tab']"
  );
}

async function waitForSharedTabNotification(aWindow, aShown) {
  await TestUtils.waitForCondition(
    () => !!getSharedTabNotification(aWindow) == aShown,
    `Waiting for the tab sharing infobar to be ${aShown ? "shown" : "removed"}`
  );
  return getSharedTabNotification(aWindow);
}

/**
 * Tests that while the screenSharing feature is disabled, sharing a tab shows
 * no infobar.
 */
add_task(async function testNoInfobarWithFeatureDisabled() {
  await SpecialPowers.pushPrefEnv({
    set: [["media.getusermedia.browser.enabled", true]],
  });
  let tab = await BrowserTestUtils.openNewForegroundTab(gBrowser, TEST_PAGE);
  let browser = tab.linkedBrowser;
  let sharedTab = await addTabToShare();

  await shareTab(browser, sharedTab);
  await waitForBeingShared(sharedTab, true);
  ok(!getSharedTabNotification(window), "There is no tab sharing infobar");

  await closeStream(false, null, true);
  await waitForBeingShared(sharedTab, false);

  BrowserTestUtils.removeTab(sharedTab);
  BrowserTestUtils.removeTab(tab);
});

/**
 * Tests that while a tab is shared, every window shows the tab sharing
 * infobar, including a window opened during the share, and that the infobar
 * is removed from all of them once the stream is closed.
 */
add_task(async function testInfobarInEachWindow() {
  await SpecialPowers.pushPrefEnv({
    set: [["media.getusermedia.browser.enabled", true]],
  });
  let doExperimentCleanup = await NimbusTestUtils.enrollWithFeatureConfig({
    featureId: "screenSharing",
    value: { enabled: true },
  });
  let otherWin = await BrowserTestUtils.openNewBrowserWindow();
  await SimpleTest.promiseFocus(window);
  let tab = await BrowserTestUtils.openNewForegroundTab(gBrowser, TEST_PAGE);
  let browser = tab.linkedBrowser;
  let sharedTab = await addTabToShare();
  ok(!getSharedTabNotification(window), "No infobar before sharing");

  await shareTab(browser, sharedTab);
  for (let win of [window, otherWin]) {
    let notification = await waitForSharedTabNotification(win, true);
    is(
      notification.querySelector("[slot='message']").dataset.l10nId,
      "webrtc-sharing-tab",
      "The infobar has the tab sharing message"
    );
    ok(!notification.dismissable, "The infobar can't be dismissed");
  }

  let newWin = await BrowserTestUtils.openNewBrowserWindow();
  await waitForSharedTabNotification(newWin, true);
  ok(true, "A window opened while sharing shows the infobar");
  await SimpleTest.promiseFocus(window);

  await closeStream(false, null, true);
  for (let win of [window, otherWin, newWin]) {
    await waitForSharedTabNotification(win, false);
  }
  ok(true, "The infobar is removed from every window");

  await BrowserTestUtils.closeWindow(newWin);
  await BrowserTestUtils.closeWindow(otherWin);
  BrowserTestUtils.removeTab(sharedTab);
  BrowserTestUtils.removeTab(tab);
  await doExperimentCleanup();
});

/**
 * Tests that the stop sharing button of the infobar ends the tab share
 * without switching tabs.
 */
add_task(async function testInfobarStopSharingButton() {
  await SpecialPowers.pushPrefEnv({
    set: [["media.getusermedia.browser.enabled", true]],
  });
  let doExperimentCleanup = await NimbusTestUtils.enrollWithFeatureConfig({
    featureId: "screenSharing",
    value: { enabled: true },
  });
  let tab = await BrowserTestUtils.openNewForegroundTab(gBrowser, TEST_PAGE);
  let browser = tab.linkedBrowser;
  let sharedTab = await addTabToShare();

  await shareTab(browser, sharedTab);
  let otherTab = await BrowserTestUtils.openNewForegroundTab(gBrowser);
  let notification = await waitForSharedTabNotification(window, true);
  let button = notification.buttonContainer.querySelector("moz-button");
  await TestUtils.waitForCondition(
    () => !button.disabled,
    "Waiting for the button to be enabled"
  );

  button.click();
  await waitForBeingShared(sharedTab, false);
  await waitForSharedTabNotification(window, false);
  await TestUtils.waitForCondition(
    () => !browser.sharingState?.webRTC?.screen,
    "Waiting for the tab doing the sharing to stop sharing"
  );
  is(gBrowser.selectedTab, otherTab, "The selected tab didn't change");

  BrowserTestUtils.removeTab(otherTab);
  BrowserTestUtils.removeTab(sharedTab);
  BrowserTestUtils.removeTab(tab);
  await doExperimentCleanup();
});
