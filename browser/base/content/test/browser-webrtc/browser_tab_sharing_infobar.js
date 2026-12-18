/* Any copyright is dedicated to the Public Domain.
   http://creativecommons.org/publicdomain/zero/1.0/ */

"use strict";

/**
 * Tests the tab sharing infobar against the shared-tab state of webrtcUI,
 * without capturing a tab for real.
 */

const { NimbusTestUtils } = ChromeUtils.importESModule(
  "resource://testing-common/NimbusTestUtils.sys.mjs"
);
const { sinon } = ChromeUtils.importESModule(
  "resource://testing-common/Sinon.sys.mjs"
);
const { ObjectUtils } = ChromeUtils.importESModule(
  "resource://gre/modules/ObjectUtils.sys.mjs"
);

function getInfobars(aWindow) {
  return aWindow.document.querySelectorAll(
    "notification-message[value='webrtc-sharing-tab']"
  );
}

async function waitForInfobar(aWindow, aShown) {
  await TestUtils.waitForCondition(
    () => !!getInfobars(aWindow).length == aShown,
    `Waiting for the tab sharing infobar to be ${aShown ? "shown" : "removed"}`
  );
  return getInfobars(aWindow)[0];
}

function getMessageArgs(aInfobar) {
  let message = aInfobar.querySelector("[slot='message']");
  let { id, args } = document.l10n.getAttributes(message);
  is(id, "webrtc-sharing-tab", "The infobar has the tab sharing message");
  return args;
}

/**
 * Makes webrtcUI report the given tabs as shared by aSharingTab, and notifies
 * about the change.
 */
function setSharedTabs(aStub, aSharedTabs, aSharingTab) {
  aStub.returns(
    aSharedTabs.map(tab => ({
      sharedBrowser: tab.linkedBrowser,
      sharingBrowser: aSharingTab.linkedBrowser,
    }))
  );
  webrtcUI.emitter.emit("tab-share-changed");
}

async function addTab(aUrl) {
  let tab = BrowserTestUtils.addTab(gBrowser, aUrl);
  await BrowserTestUtils.browserLoaded(tab.linkedBrowser);
  return tab;
}

add_task(async function testNoInfobarWithFeatureDisabled() {
  let stub = sinon.stub(webrtcUI, "getTabShares");
  let sharedTab = await addTab("https://example.org/");

  setSharedTabs(stub, [sharedTab], gBrowser.selectedTab);
  // The infobar is appended asynchronously, so give it a chance to show up.
  await new Promise(resolve => requestAnimationFrame(resolve));
  await TestUtils.waitForTick();
  is(getInfobars(window).length, 0, "There is no tab sharing infobar");

  let doExperimentCleanup = await NimbusTestUtils.enrollWithFeatureConfig({
    featureId: "screenSharing",
    value: { enabled: true },
  });
  await waitForInfobar(window, true);
  ok(true, "Enabling the feature while sharing shows the infobar");

  await doExperimentCleanup();
  await waitForInfobar(window, false);
  ok(true, "Disabling the feature while sharing removes the infobar");

  setSharedTabs(stub, [], gBrowser.selectedTab);
  stub.restore();
  BrowserTestUtils.removeTab(sharedTab);
});

add_task(async function testInfobarInEachWindow() {
  let doExperimentCleanup = await NimbusTestUtils.enrollWithFeatureConfig({
    featureId: "screenSharing",
    value: { enabled: true },
  });
  let stub = sinon.stub(webrtcUI, "getTabShares");
  let sharingTab = await addTab("https://example.com/");
  let sharedTab = await addTab("https://example.org/");
  let otherTab = await addTab("https://example.net/");
  let otherWin = await BrowserTestUtils.openNewBrowserWindow();
  is(getInfobars(window).length, 0, "No infobar before sharing");

  setSharedTabs(stub, [sharedTab], sharingTab);
  for (let win of [window, otherWin]) {
    let infobar = await waitForInfobar(win, true);
    Assert.deepEqual(
      getMessageArgs(infobar),
      { sharedTab: "example.org", sharingTab: "example.com" },
      "The infobar names the shared tab and the tab doing the sharing"
    );
    ok(!infobar.dismissable, "The infobar can't be dismissed");
    is(
      infobar.parentNode,
      win.gNotificationBox.stack,
      "The infobar is in the window's notification box"
    );
  }

  let newWin = await BrowserTestUtils.openNewBrowserWindow();
  await waitForInfobar(newWin, true);
  ok(true, "A window opened while sharing shows the infobar");

  setSharedTabs(stub, [otherTab], sharingTab);
  for (let win of [window, otherWin, newWin]) {
    is(getInfobars(win).length, 1, "There is still a single infobar");
    is(
      getMessageArgs(getInfobars(win)[0]).sharedTab,
      "example.net",
      "The infobar names the newly shared tab"
    );
  }

  setSharedTabs(stub, [otherTab, sharedTab], sharingTab);
  is(
    getMessageArgs(getInfobars(window)[0]).sharedTab,
    "example.net",
    "With two shared tabs, the infobar names the oldest share"
  );

  await BrowserTestUtils.closeWindow(newWin);

  setSharedTabs(stub, [], sharingTab);
  for (let win of [window, otherWin]) {
    await waitForInfobar(win, false);
  }
  ok(true, "The infobar is removed from every window");

  let lateWin = await BrowserTestUtils.openNewBrowserWindow();
  is(
    getInfobars(lateWin).length,
    0,
    "A window opened after sharing ended has no infobar"
  );

  await BrowserTestUtils.closeWindow(lateWin);
  await BrowserTestUtils.closeWindow(otherWin);
  stub.restore();
  BrowserTestUtils.removeTab(otherTab);
  BrowserTestUtils.removeTab(sharedTab);
  BrowserTestUtils.removeTab(sharingTab);
  await doExperimentCleanup();
});

/**
 * Tests that the infobar doesn't stay behind if sharing ends while it is
 * still being appended.
 */
add_task(async function testSharingEndsWhileAppending() {
  let doExperimentCleanup = await NimbusTestUtils.enrollWithFeatureConfig({
    featureId: "screenSharing",
    value: { enabled: true },
  });
  let stub = sinon.stub(webrtcUI, "getTabShares");
  let sharedTab = await addTab("https://example.org/");

  setSharedTabs(stub, [sharedTab], gBrowser.selectedTab);
  setSharedTabs(stub, [], gBrowser.selectedTab);
  await new Promise(resolve => requestAnimationFrame(resolve));
  await TestUtils.waitForTick();
  is(getInfobars(window).length, 0, "There is no tab sharing infobar");

  stub.restore();
  BrowserTestUtils.removeTab(sharedTab);
  await doExperimentCleanup();
});

/**
 * Tests that the infobar's button stops the share of the tab doing the
 * sharing, and leaves the selected tab alone.
 */
add_task(async function testStopSharingButton() {
  let doExperimentCleanup = await NimbusTestUtils.enrollWithFeatureConfig({
    featureId: "screenSharing",
    value: { enabled: true },
  });
  let stub = sinon.stub(webrtcUI, "getTabShares");
  let stopStub = sinon.stub(webrtcUI, "clearPermissionsAndStopSharing");
  let selectedTab = gBrowser.selectedTab;
  let sharingTab = await addTab("https://example.com/");
  let sharedTab = await addTab("https://example.org/");
  let otherWin = await BrowserTestUtils.openNewBrowserWindow();

  setSharedTabs(stub, [sharedTab], sharingTab);
  await waitForInfobar(window, true);
  let infobar = await waitForInfobar(otherWin, true);
  let button = infobar.buttonContainer.querySelector("moz-button");
  is(
    button.dataset.l10nId,
    "webrtc-sharing-tab-stop-button",
    "The infobar has a stop sharing button"
  );
  is(button.type, "primary", "It is the primary button");
  await TestUtils.waitForCondition(
    () => !button.disabled,
    "Waiting for the button to be enabled"
  );

  button.click();
  is(stopStub.callCount, 1, "Sharing was stopped once");
  Assert.deepEqual(
    stopStub.firstCall.args[0],
    ["screen"],
    "The screen share was stopped"
  );
  is(
    stopStub.firstCall.args[1],
    sharingTab.linkedBrowser,
    "It was stopped for the tab doing the sharing"
  );
  is(gBrowser.selectedTab, selectedTab, "The selected tab didn't change");
  is(
    getInfobars(otherWin).length,
    1,
    "The infobar stays until the share has ended"
  );

  setSharedTabs(stub, [], sharingTab);
  for (let win of [window, otherWin]) {
    await waitForInfobar(win, false);
  }

  await BrowserTestUtils.closeWindow(otherWin);
  stopStub.restore();
  stub.restore();
  BrowserTestUtils.removeTab(sharedTab);
  BrowserTestUtils.removeTab(sharingTab);
  await doExperimentCleanup();
});

/**
 * Returns which of the two websites in the infobar's message are links.
 */
async function getLinks(aWindow) {
  let message = getInfobars(aWindow)[0].querySelector("[slot='message']");
  await aWindow.document.l10n.translateFragment(message);
  let links = {};
  for (let link of message.querySelectorAll("a")) {
    ok(link.textContent, "The website is filled in");
    links[link.dataset.l10nName] = link.hasAttribute("href") ? link : null;
  }
  return links;
}

/**
 * Tests that the websites in the infobar link to their tabs, except for the
 * tab the user is on, and that this follows tab switches.
 */
add_task(async function testLinksFollowSelectedTab() {
  let doExperimentCleanup = await NimbusTestUtils.enrollWithFeatureConfig({
    featureId: "screenSharing",
    value: { enabled: true },
  });
  let stub = sinon.stub(webrtcUI, "getTabShares");
  let otherTab = gBrowser.selectedTab;
  let sharingTab = await addTab("https://example.com/");
  let sharedTab = await addTab("https://example.org/");
  let otherWin = await BrowserTestUtils.openNewBrowserWindow();
  await SimpleTest.promiseFocus(window);

  setSharedTabs(stub, [sharedTab], sharingTab);
  await waitForInfobar(window, true);
  await waitForInfobar(otherWin, true);

  let links = await getLinks(window);
  ok(links["shared-tab"], "On a third tab, the shared tab is a link");
  ok(links["sharing-tab"], "On a third tab, the sharing tab is a link");

  EventUtils.synthesizeMouseAtCenter(links["shared-tab"], {});
  is(gBrowser.selectedTab, sharedTab, "The link selected the shared tab");
  links = await getLinks(window);
  ok(!links["shared-tab"], "On the shared tab, it isn't a link");
  ok(links["sharing-tab"], "On the shared tab, the sharing tab is a link");

  EventUtils.synthesizeMouseAtCenter(links["sharing-tab"], {});
  is(gBrowser.selectedTab, sharingTab, "The link selected the sharing tab");
  links = await getLinks(window);
  ok(links["shared-tab"], "On the sharing tab, the shared tab is a link");
  ok(!links["sharing-tab"], "On the sharing tab, it isn't a link");

  await SimpleTest.promiseFocus(otherWin);
  links = await getLinks(otherWin);
  ok(
    links["shared-tab"] && links["sharing-tab"],
    "A window with neither tab links to both"
  );
  let focused = BrowserTestUtils.waitForEvent(window, "focus", true);
  EventUtils.synthesizeMouseAtCenter(links["shared-tab"], {}, otherWin);
  await focused;
  is(
    gBrowser.selectedTab,
    sharedTab,
    "The link in another window selected the shared tab in its window"
  );

  gBrowser.selectedTab = otherTab;
  links = await getLinks(window);
  ok(
    links["shared-tab"] && links["sharing-tab"],
    "Back on a third tab, both are links again"
  );

  setSharedTabs(stub, [], sharingTab);
  await waitForInfobar(window, false);
  await BrowserTestUtils.closeWindow(otherWin);
  stub.restore();
  BrowserTestUtils.removeTab(sharedTab);
  BrowserTestUtils.removeTab(sharingTab);
  await doExperimentCleanup();
});

async function waitForMessageArgs(aWindow, aArgs) {
  await TestUtils.waitForCondition(
    () => {
      let message = getInfobars(aWindow)[0].querySelector("[slot='message']");
      let { args } = aWindow.document.l10n.getAttributes(message);
      return ObjectUtils.deepEqual(args, aArgs);
    },
    `Waiting for the infobar to show ${JSON.stringify(aArgs)}`
  );
}

/**
 * Tests that the infobar of every window follows the shared tab and the tab
 * doing the sharing when they navigate to another website.
 */
add_task(async function testInfobarFollowsNavigation() {
  let doExperimentCleanup = await NimbusTestUtils.enrollWithFeatureConfig({
    featureId: "screenSharing",
    value: { enabled: true },
  });
  let stub = sinon.stub(webrtcUI, "getTabShares");
  let sharingTab = await addTab("https://example.com/");
  let otherWin = await BrowserTestUtils.openNewBrowserWindow();
  let sharedTab = await BrowserTestUtils.openNewForegroundTab(
    otherWin.gBrowser,
    "https://example.org/"
  );

  setSharedTabs(stub, [sharedTab], sharingTab);
  await waitForInfobar(window, true);
  await waitForInfobar(otherWin, true);

  BrowserTestUtils.startLoadingURIString(
    sharedTab.linkedBrowser,
    "https://example.net/"
  );
  for (let win of [window, otherWin]) {
    await waitForMessageArgs(win, {
      sharedTab: "example.net",
      sharingTab: "example.com",
    });
  }
  ok(true, "Every window follows the shared tab");

  BrowserTestUtils.startLoadingURIString(
    sharingTab.linkedBrowser,
    "https://test1.example.com/"
  );
  for (let win of [window, otherWin]) {
    await waitForMessageArgs(win, {
      sharedTab: "example.net",
      sharingTab: "test1.example.com",
    });
  }
  ok(true, "Every window follows the tab doing the sharing");

  setSharedTabs(stub, [], sharingTab);
  await waitForInfobar(window, false);
  await BrowserTestUtils.closeWindow(otherWin);
  stub.restore();
  BrowserTestUtils.removeTab(sharingTab);
  await doExperimentCleanup();
});
