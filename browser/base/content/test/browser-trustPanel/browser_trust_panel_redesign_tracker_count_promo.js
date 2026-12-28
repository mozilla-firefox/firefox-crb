/* Any copyright is dedicated to the Public Domain.
   http://creativecommons.org/publicdomain/zero/1.0/ */

/**
 * Test the tracker count promo in the redesigned trust panel.
 */

"use strict";

const PROMO_ID = "trustpanel-tracker-count-promo-redesign";

add_setup(async function () {
  await SpecialPowers.pushPrefEnv({
    set: [
      ["browser.protectionsPanelRedesign.enabled", true],
      ["browser.urlbar.trackerCount.featureGate", true],
      ["browser.urlbar.trackerCountPromoDismissed", false],
    ],
  });
});

async function openRedesignTrustPanel() {
  await UrlbarTestUtils.openTrustPanel(window);
  // Wait for the redesign view to be shown
  let view = document.getElementById("trustpanel-popup-mainView-redesign");
  await TestUtils.waitForCondition(
    () => BrowserTestUtils.isVisible(view),
    "Waiting for the redesigned trust panel view to be visible"
  );
  return view;
}

add_task(async function test_promo_visible_when_feature_gate_enabled() {
  const tab = await BrowserTestUtils.openNewForegroundTab({
    gBrowser,
    opening: "https://example.com",
    waitForLoad: true,
  });

  await openRedesignTrustPanel();
  const promo = document.getElementById(PROMO_ID);
  Assert.ok(promo, "Promo element exists");
  Assert.ok(
    BrowserTestUtils.isVisible(promo),
    "Promo is visible when feature gate is enabled and not dismissed"
  );

  await UrlbarTestUtils.closeTrustPanel(window);
  BrowserTestUtils.removeTab(tab);
});

add_task(async function test_promo_hidden_when_feature_gate_disabled() {
  await SpecialPowers.pushPrefEnv({
    set: [["browser.urlbar.trackerCount.featureGate", false]],
  });

  const tab = await BrowserTestUtils.openNewForegroundTab({
    gBrowser,
    opening: "https://example.com",
    waitForLoad: true,
  });

  await openRedesignTrustPanel();
  const promo = document.getElementById(PROMO_ID);
  Assert.ok(promo, "Promo element exists");
  Assert.ok(
    BrowserTestUtils.isHidden(promo),
    "Promo is hidden when feature gate is disabled"
  );

  await UrlbarTestUtils.closeTrustPanel(window);
  BrowserTestUtils.removeTab(tab);
  await SpecialPowers.popPrefEnv();
});

add_task(async function test_promo_dismissal_persists() {
  const tab = await BrowserTestUtils.openNewForegroundTab({
    gBrowser,
    opening: "https://example.com",
    waitForLoad: true,
  });

  await openRedesignTrustPanel();
  let promo = document.getElementById(PROMO_ID);
  Assert.ok(BrowserTestUtils.isVisible(promo), "Promo is initially visible");

  const closeButton = document.getElementById(
    "trustpanel-tracker-count-promo-close"
  );
  EventUtils.synthesizeMouseAtCenter(closeButton, {}, window);

  Assert.ok(
    BrowserTestUtils.isHidden(promo),
    "Promo is hidden after clicking close"
  );
  Assert.ok(
    Services.prefs.getBoolPref("browser.urlbar.trackerCountPromoDismissed"),
    "Dismissal pref is set to true"
  );

  await UrlbarTestUtils.closeTrustPanel(window);

  // Reopen the panel to verify dismissal persists
  await openRedesignTrustPanel();
  promo = document.getElementById(PROMO_ID);
  Assert.ok(
    BrowserTestUtils.isHidden(promo),
    "Promo remains hidden after reopening panel"
  );

  await UrlbarTestUtils.closeTrustPanel(window);
  BrowserTestUtils.removeTab(tab);

  // Reset the pref for other tests
  Services.prefs.setBoolPref(
    "browser.urlbar.trackerCountPromoDismissed",
    false
  );
});

add_task(async function test_promo_link_opens_privacy_settings() {
  const tab = await BrowserTestUtils.openNewForegroundTab({
    gBrowser,
    opening: "https://example.com",
    waitForLoad: true,
  });

  await openRedesignTrustPanel();
  const promoText = document.getElementById(
    "trustpanel-tracker-count-promo-text"
  );
  const link = promoText.querySelector('[data-l10n-name="promo-link"]');
  Assert.ok(link, "Promo link exists");

  const newTabPromise = BrowserTestUtils.waitForNewTab(
    gBrowser,
    "about:preferences#privacy"
  );
  EventUtils.synthesizeMouseAtCenter(link, {}, window);
  const newTab = await newTabPromise;

  Assert.ok(
    newTab.linkedBrowser.currentURI.spec.startsWith(
      "about:preferences#privacy"
    ),
    "Link opens privacy settings"
  );

  BrowserTestUtils.removeTab(newTab);
  BrowserTestUtils.removeTab(tab);
});
