/* Any copyright is dedicated to the Public Domain.
 * http://creativecommons.org/publicdomain/zero/1.0/ */

"use strict";

add_setup(async function () {
  await SpecialPowers.pushPrefEnv({
    set: [
      ["captivedetect.canonicalURL", CANONICAL_URL],
      ["captivedetect.canonicalContent", CANONICAL_CONTENT],
      ["security.certerrors.felt-privacy-v1", true],
    ],
  });
});

async function openCertErrorTab() {
  let tab = BrowserTestUtils.addTab(gBrowser, BAD_CERT_PAGE);
  gBrowser.selectedTab = tab;
  await BrowserTestUtils.waitForErrorPage(tab.linkedBrowser);
  return tab;
}

function hasPortalButton(browser) {
  return SpecialPowers.spawn(browser, [], async () => {
    let card = await ContentTaskUtils.waitForCondition(
      () => content.document.querySelector("net-error-card")?.wrappedJSObject,
      "Waiting for the error card"
    );
    await card.getUpdateComplete();
    return !!card.openPortalButton;
  });
}

add_task(async function test_open_login_page() {
  await portalDetected();
  let tab = await openCertErrorTab();
  let browser = tab.linkedBrowser;
  ok(await hasPortalButton(browser), "The login page button is shown");

  let portalTabPromise = BrowserTestUtils.waitForNewTab(
    gBrowser,
    CANONICAL_URL
  );
  await SpecialPowers.spawn(browser, [], async () => {
    let card = content.document.querySelector("net-error-card").wrappedJSObject;
    Assert.equal(
      card.errorTitle.dataset.l10nId,
      "captivePortal-title",
      "The title asks the user to log in"
    );
    Assert.equal(
      card.errorIntro.dataset.l10nId,
      "neterror-captive-portal",
      "The text asks the user to log in"
    );
    Assert.ok(!card.returnButton, "The go back button isn't shown");
    await ContentTaskUtils.waitForCondition(
      () => card.shadowRoot.activeElement == card.openPortalButton,
      "The login page button has focus"
    );
    EventUtils.synthesizeMouseAtCenter(card.openPortalButton, {}, content);
  });
  let portalTab = await portalTabPromise;
  is(gBrowser.selectedTab, portalTab, "The login page is in the foreground");

  let portalTabClosing = BrowserTestUtils.waitForTabClosing(portalTab);
  let errorTabReloaded = BrowserTestUtils.waitForErrorPage(browser);
  await freePortal(true);
  await portalTabClosing;
  await errorTabReloaded;
  ok(
    !(await hasPortalButton(browser)),
    "The normal page is shown once the user has logged in"
  );

  BrowserTestUtils.removeTab(tab);
});

add_task(async function test_advanced_section() {
  await portalDetected();
  let tab = await openCertErrorTab();
  let browser = tab.linkedBrowser;
  ok(await hasPortalButton(browser), "The login page button is shown");

  await SpecialPowers.spawn(browser, [], async () => {
    let card = content.document.querySelector("net-error-card").wrappedJSObject;
    card.advancedButton.click();
    await ContentTaskUtils.waitForCondition(
      () => card.exceptionButton && !card.exceptionButton.disabled,
      "The user can still add an exception"
    );
  });

  await freePortal(true);
  BrowserTestUtils.removeTab(tab);
});
