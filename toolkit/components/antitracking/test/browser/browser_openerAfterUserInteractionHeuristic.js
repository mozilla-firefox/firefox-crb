/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

"use strict";

/**
 * Bug 2064392 - Tests that the opener-after-user-interaction heuristic is
 * triggered by the very first user interaction in the opened window, i.e. when
 * the opened window's principal doesn't have a user-interaction permission yet.
 */

const TEST_POPUP_ORIGIN = TEST_DOMAIN_7.slice(0, -1);
const TEST_OTHER_ORIGIN = TEST_DOMAIN_4.slice(0, -1);

function checkStorageAccessPermission(top, third, set) {
  return SpecialPowers.testPermission(
    `3rdPartyStorage^${third}`,
    set ? Services.perms.ALLOW_ACTION : Services.perms.UNKNOWN_ACTION,
    top
  );
}

add_setup(async function () {
  await SpecialPowers.pushPrefEnv({
    set: [
      ["network.cookie.cookieBehavior", BEHAVIOR_PARTITION_FOREIGN],
      ["network.cookie.cookieBehavior.pbmode", BEHAVIOR_PARTITION_FOREIGN],
      [
        "privacy.restrict3rdpartystorage.heuristic.opened_window_after_interaction",
        true,
      ],
    ],
  });

  registerCleanupFunction(clearSiteTestData);

  await clearSiteTestData();
});

async function navigateFrame(browser, id, url) {
  await SpecialPowers.spawn(browser, [id, url], async (frameId, src) => {
    let iframe = content.document.getElementById(frameId);
    if (!iframe) {
      iframe = content.document.createElement("iframe");
      iframe.id = frameId;
      content.document.body.appendChild(iframe);
    }
    await new content.Promise(resolve => {
      iframe.addEventListener("load", resolve, { once: true });
      iframe.src = src;
    });
  });
}

async function openPopupFromFrame(tab, frameIndex, url) {
  let tabOpenPromise = BrowserTestUtils.waitForNewTab(gBrowser, url, true);
  await SpecialPowers.spawn(
    tab.linkedBrowser.browsingContext.children[frameIndex],
    [url],
    popupURL => {
      content.open(popupURL);
    }
  );
  return tabOpenPromise;
}

async function interactWithPopup(popupTab) {
  await SpecialPowers.spawn(popupTab.linkedBrowser, [], () => {
    content.document.userInteractionForTesting();
  });
}

// Opens a popup to TEST_TOP_PAGE_7 from a same-origin frame in a new tab.
async function openTabWithPopup() {
  let tab = await BrowserTestUtils.openNewForegroundTab(
    gBrowser,
    TEST_TOP_PAGE
  );
  await navigateFrame(tab.linkedBrowser, "opener", TEST_TOP_PAGE_7);
  let popupTab = await openPopupFromFrame(tab, 0, TEST_TOP_PAGE_7);
  return { tab, popupTab };
}

add_task(async function test_first_user_interaction_triggers_heuristic() {
  info("Call window.open() in a third-party frame to open its own origin.");
  let { tab, popupTab } = await openTabWithPopup();

  ok(
    await checkStorageAccessPermission(TEST_TOP_PAGE, TEST_POPUP_ORIGIN, false),
    "The storage access permission isn't set before the user interaction"
  );

  info("Trigger the first user interaction in the popup.");
  await interactWithPopup(popupTab);

  info("Verify that the opener-after-user-interaction heuristic ran.");
  await TestUtils.waitForCondition(
    () => checkStorageAccessPermission(TEST_TOP_PAGE, TEST_POPUP_ORIGIN, true),
    "Waiting for the storage access permission to be granted"
  );

  BrowserTestUtils.removeTab(popupTab);
  BrowserTestUtils.removeTab(tab);
  await clearSiteTestData();
});

// Round-trips through the popup's process so that a grant request sent by the
// interaction has reached the parent.
async function flushPopup(popupTab) {
  for (let i = 0; i < 2; i++) {
    await SpecialPowers.spawn(popupTab.linkedBrowser, [], async () => {
      await new content.Promise(resolve => content.setTimeout(resolve, 0));
    });
  }
}

add_task(async function test_disowned_opener_is_not_granted() {
  let { tab, popupTab } = await openTabWithPopup();

  info("Disown the opener before the user interaction.");
  await SpecialPowers.spawn(popupTab.linkedBrowser, [], () => {
    content.opener = null;
    is(content.opener, null, "The popup has no opener");
  });

  await interactWithPopup(popupTab);
  await flushPopup(popupTab);

  ok(
    await checkStorageAccessPermission(TEST_TOP_PAGE, TEST_POPUP_ORIGIN, false),
    "The popup isn't granted storage access after disowning its opener"
  );

  BrowserTestUtils.removeTab(popupTab);
  BrowserTestUtils.removeTab(tab);
  await clearSiteTestData();
});

add_task(async function test_top_level_opener_is_granted() {
  let tab = await BrowserTestUtils.openNewForegroundTab(
    gBrowser,
    TEST_TOP_PAGE
  );

  info("Open a cross-origin popup from the top-level page.");
  let tabOpenPromise = BrowserTestUtils.waitForNewTab(
    gBrowser,
    TEST_TOP_PAGE_7,
    true
  );
  await SpecialPowers.spawn(tab.linkedBrowser, [TEST_TOP_PAGE_7], url => {
    content.open(url);
  });
  let popupTab = await tabOpenPromise;
  await interactWithPopup(popupTab);

  await TestUtils.waitForCondition(
    () => checkStorageAccessPermission(TEST_TOP_PAGE, TEST_POPUP_ORIGIN, true),
    "Waiting for the popup opened by the top-level page to be granted"
  );

  BrowserTestUtils.removeTab(popupTab);
  BrowserTestUtils.removeTab(tab);
  await clearSiteTestData();
});

add_task(async function test_cross_origin_frame_opener_is_not_granted() {
  let tab = await BrowserTestUtils.openNewForegroundTab(
    gBrowser,
    TEST_TOP_PAGE
  );
  await navigateFrame(tab.linkedBrowser, "opener", TEST_TOP_PAGE_7);

  info("Open a popup of another origin from a cross-origin frame.");
  let popupTab = await openPopupFromFrame(tab, 0, TEST_TOP_PAGE_4);
  await interactWithPopup(popupTab);
  await flushPopup(popupTab);

  for (let origin of [TEST_OTHER_ORIGIN, TEST_POPUP_ORIGIN]) {
    ok(
      await checkStorageAccessPermission(TEST_TOP_PAGE, origin, false),
      `${origin} isn't granted when a cross-origin frame opened the popup`
    );
  }

  BrowserTestUtils.removeTab(popupTab);
  BrowserTestUtils.removeTab(tab);
  await clearSiteTestData();
});

add_task(async function test_missing_prior_interaction_is_logged_for_popup() {
  await SpecialPowers.pushPrefEnv({
    set: [
      [
        "privacy.restrict3rdpartystorage.userInteractionRequiredForHosts",
        new URL(TEST_POPUP_ORIGIN).host,
      ],
    ],
  });

  let tab = await BrowserTestUtils.openNewForegroundTab(
    gBrowser,
    TEST_TOP_PAGE
  );
  await navigateFrame(tab.linkedBrowser, "opener", TEST_TOP_PAGE_7);

  info("The first interaction with the popup's origin is refused.");
  let popupTab = await openPopupFromFrame(tab, 0, TEST_TOP_PAGE_7);
  await interactWithPopup(popupTab);

  await TestUtils.waitForCondition(async () => {
    let log = JSON.parse(await tab.linkedBrowser.getContentBlockingLog());
    return log[TEST_POPUP_ORIGIN]?.some(
      ([type, blocked]) =>
        type == Ci.nsIWebProgressListener.STATE_COOKIES_BLOCKED_TRACKER &&
        blocked
    );
  }, "Waiting for the refusal to be logged for the popup's origin");

  let log = JSON.parse(await tab.linkedBrowser.getContentBlockingLog());
  ok(
    !log[TEST_DOMAIN.slice(0, -1)]?.some(
      ([type]) =>
        type == Ci.nsIWebProgressListener.STATE_COOKIES_BLOCKED_TRACKER
    ),
    "The refusal isn't logged for the opener's origin"
  );
  ok(
    await checkStorageAccessPermission(TEST_TOP_PAGE, TEST_POPUP_ORIGIN, false),
    "The popup isn't granted storage access without prior user interaction"
  );
  BrowserTestUtils.removeTab(popupTab);

  info(
    "The origin has now been interacted with, so the next popup is granted."
  );
  popupTab = await openPopupFromFrame(tab, 0, TEST_TOP_PAGE_7);
  await SpecialPowers.spawn(popupTab.linkedBrowser, [], async () => {
    await ContentTaskUtils.waitForCondition(
      () =>
        Services.perms.testPermissionFromPrincipal(
          content.document.nodePrincipal,
          "storageAccessAPI"
        ) == Services.perms.ALLOW_ACTION,
      "Waiting for the user interaction permission in the popup's process"
    );
  });
  await interactWithPopup(popupTab);

  await TestUtils.waitForCondition(
    () => checkStorageAccessPermission(TEST_TOP_PAGE, TEST_POPUP_ORIGIN, true),
    "Waiting for the storage access permission to be granted"
  );

  BrowserTestUtils.removeTab(popupTab);
  BrowserTestUtils.removeTab(tab);
  await clearSiteTestData();
  await SpecialPowers.popPrefEnv();
});
