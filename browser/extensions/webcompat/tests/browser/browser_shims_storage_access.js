"use strict";

const SHIM_ID = "MochitestStorageAccessShim";
const PERMISSION = "3rdPartyStorage^https://itisatracker.org";
const OTHER_PAGE = `${THIRD_PARTY_ROOT}shims_test.html`;

add_setup(async function () {
  await SpecialPowers.pushPrefEnv({
    set: [
      ["extensions.background.idle.timeout", 300_000],
      ["dom.storage_access.prompt.testing", true],
      ["dom.storage_access.prompt.testing.allow", true],
    ],
  });
  await generateTestShims();
  registerCleanupFunction(() => {
    Services.perms.removeByType(PERMISSION);
  });
});

function setUserActivation(browser, active) {
  return SpecialPowers.spawn(browser, [active], isActive => {
    if (isActive) {
      content.document.notifyUserGestureActivation();
    } else {
      content.document.clearUserGestureActivation();
    }
  });
}

function requestStorageAccess(tab) {
  return WebCompatExtension.sendMessageFromContentScript(tab, {
    message: "requestStorageAccess",
    shimId: SHIM_ID,
  });
}

function grantedFor(browser) {
  return Services.perms.testPermissionFromPrincipal(
    browser.contentPrincipal,
    PERMISSION
  );
}

add_task(async function test_granted_on_shim_page_with_activation() {
  const tab = await BrowserTestUtils.openNewForegroundTab(
    gBrowser,
    SHIMMABLE_TEST_PAGE
  );
  const { linkedBrowser: browser } = tab;
  is(
    grantedFor(browser),
    Services.perms.UNKNOWN_ACTION,
    "No storage access grant before the request"
  );

  await setUserActivation(browser, true);
  ok(await requestStorageAccess(tab), "The shim's request is granted");
  is(
    grantedFor(browser),
    Services.perms.ALLOW_ACTION,
    "The grant is stored for the page's site"
  );

  Services.perms.removeByType(PERMISSION);
  BrowserTestUtils.removeTab(tab);
});

add_task(async function test_denied_on_shim_page_without_activation() {
  const tab = await BrowserTestUtils.openNewForegroundTab(
    gBrowser,
    SHIMMABLE_TEST_PAGE
  );
  const { linkedBrowser: browser } = tab;

  await setUserActivation(browser, false);
  await Assert.rejects(
    requestStorageAccess(tab),
    /denied/,
    "The request needs user activation on the page"
  );
  is(
    grantedFor(browser),
    Services.perms.UNKNOWN_ACTION,
    "Nothing is stored for a denied request"
  );

  BrowserTestUtils.removeTab(tab);
});

add_task(async function test_refused_on_other_page() {
  const tab = await BrowserTestUtils.openNewForegroundTab(gBrowser, OTHER_PAGE);
  const { linkedBrowser: browser } = tab;

  await setUserActivation(browser, true);
  await Assert.rejects(
    requestStorageAccess(tab),
    /not allowed/,
    "A page the shim does not run on cannot request access through it"
  );
  is(
    grantedFor(browser),
    Services.perms.UNKNOWN_ACTION,
    "Nothing is stored for a refused request"
  );

  BrowserTestUtils.removeTab(tab);
});
