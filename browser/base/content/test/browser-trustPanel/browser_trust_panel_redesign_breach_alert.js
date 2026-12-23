/* Any copyright is dedicated to the Public Domain.
   http://creativecommons.org/publicdomain/zero/1.0/ */

/**
 * Test the breach alert card of the redesigned trust panel.
 */

"use strict";

ChromeUtils.defineESModuleGetters(this, {
  BreachAlertStorage: "resource://gre/modules/BreachAlertStore.sys.mjs",
  ContentBlockingAllowList:
    "moz-src:///toolkit/components/antitracking/ContentBlockingAllowList.sys.mjs",
  RemoteSettings: "resource://services-settings/remote-settings.sys.mjs",
  UrlClassifierTestUtils:
    "resource://testing-common/UrlClassifierTestUtils.sys.mjs",
});

const TRACKING_PAGE =
  // eslint-disable-next-line sdl/no-insecure-url
  "http://tracking.example.org/browser/browser/base/content/test/browser-protectionsUI/trackingPage.html";

const TEST_BREACH = {
  AddedDate: Temporal.Now.plainDateTimeISO().toString(),
  BreachDate: Temporal.Now.plainDateISO().toString(),
  Domain: "example.org",
  Name: "TestBreach",
  PwnCount: 42,
  DataClasses: ["Email addresses", "Passwords"],
  _status: "synced",
  id: "047940fe-d2fd-4314-b636-b4a952ee1234",
  last_modified: "1541615610052",
  schema: "1541615609018",
};

add_setup(async function () {
  await RemoteSettings("fxmonitor-breaches").emit("sync", {
    data: { current: [TEST_BREACH] },
  });
  await SpecialPowers.pushPrefEnv({
    set: [
      ["browser.protectionsPanelRedesign.enabled", true],
      ["browser.urlbar.trustPanel.breachAlerts", true],
      ["browser.tabs.hoverPreview.enabled", false],
    ],
  });
  registerCleanupFunction(async () => {
    await RemoteSettings("fxmonitor-breaches").emit("sync", {
      data: { current: [] },
    });
    const storage = new BreachAlertStorage();
    await storage.initialize();
    await storage.clearAllBreachAlertDismissals();
  });
});

async function openPanelOnBreachedSite() {
  const storage = new BreachAlertStorage();
  await storage.initialize();
  await storage.clearAllBreachAlertDismissals();

  const tab = await BrowserTestUtils.openNewForegroundTab({
    gBrowser,
    opening: "https://example.org",
    waitForLoad: true,
  });
  await UrlbarTestUtils.openTrustPanel(window);
  const section = document.getElementById(
    "trustpanel-breach-alert-section-redesign"
  );
  await TestUtils.waitForCondition(
    () => section.shadowRoot?.querySelector(".card-redesign"),
    "The redesigned breach card renders"
  );
  await section.updateComplete;
  return { tab, section };
}

add_task(async function test_redesign_breach_card() {
  const { tab, section } = await openPanelOnBreachedSite();

  Assert.ok(!section.hidden, "The redesigned breach section is visible");
  Assert.ok(
    document.getElementById("trustpanel-graphic-section-redesign").hidden,
    "The redesigned graphic section is hidden"
  );

  const root = section.shadowRoot;
  Assert.equal(
    root.querySelector(".card-redesign .heading").getAttribute("data-l10n-id"),
    "trustpanel-breachalerts-breached-header",
    "The heading uses the redesign string"
  );
  Assert.equal(
    JSON.parse(
      root
        .querySelector(".card-redesign .heading")
        .getAttribute("data-l10n-args")
    ).host,
    "example.org",
    "The heading names the site"
  );
  const breachLink = root.querySelector("a[data-l10n-name=breach-link]");
  Assert.ok(breachLink, "The description has a data breach link");
  Assert.ok(
    breachLink.href.startsWith(
      "https://monitor.mozilla.org/breach-details/TestBreach?"
    ),
    "The link goes to the breach's own Monitor page"
  );
  Assert.ok(
    root.querySelector("moz-button.close-button"),
    "There is a close button"
  );
  Assert.ok(
    !root.querySelector("moz-button[data-l10n-id$=button-dismiss]"),
    "There is no Dismiss text button"
  );

  const opened = [];
  const original = window.switchToTabHavingURI;
  window.switchToTabHavingURI = url => opened.push(url);
  let monitorOpened = BrowserTestUtils.waitForEvent(
    section,
    "breachAlertMonitorOpened"
  );
  try {
    EventUtils.synthesizeMouseAtCenter(breachLink, {}, window);
    await monitorOpened;
    await TestUtils.waitForCondition(() => opened.length, "Wait for the click");
  } finally {
    window.switchToTabHavingURI = original;
  }
  Assert.ok(
    opened[0].startsWith(
      "https://monitor.mozilla.org/breach-details/TestBreach?"
    ),
    "Clicking the link opens the breach's own Monitor page"
  );

  await UrlbarTestUtils.closeTrustPanel(window);
  await BrowserTestUtils.removeTab(tab);
});

add_task(async function test_redesign_breach_card_dismiss() {
  const { tab, section } = await openPanelOnBreachedSite();

  section.shadowRoot.querySelector("moz-button.close-button").click();
  await TestUtils.waitForCondition(
    () => section.shadowRoot.querySelector(".container").hidden,
    "The card hides after the close button is clicked"
  );

  await UrlbarTestUtils.closeTrustPanel(window);
  await UrlbarTestUtils.openTrustPanel(window);
  Assert.ok(
    section.hidden,
    "The dismissed breach is not shown the next time the panel opens"
  );

  await UrlbarTestUtils.closeTrustPanel(window);
  await BrowserTestUtils.removeTab(tab);
});

add_task(async function test_compact_summary() {
  const { tab } = await openPanelOnBreachedSite();

  const summary = document.getElementById(
    "trustpanel-compact-summary-redesign"
  );
  await TestUtils.waitForCondition(
    () => !summary.hidden,
    "The summary is shown under the breach card"
  );

  const toggle = document.getElementById("trustpanel-compact-toggle-redesign");
  Assert.ok(
    toggle.hasAttribute("pressed"),
    "The Enhanced Tracking Protection toggle is on"
  );

  Assert.ok(
    !document.getElementById("trustpanel-compact-no-trackers-card-redesign")
      .hidden,
    "The no trackers card is shown when nothing was blocked"
  );
  Assert.ok(
    document.getElementById("trustpanel-compact-trackers-redesign").hidden,
    "The clickable tracker count is hidden when nothing was blocked"
  );

  await UrlbarTestUtils.closeTrustPanel(window);
  await BrowserTestUtils.removeTab(tab);
});

add_task(async function test_compact_summary_hidden_when_not_breached() {
  const tab = await BrowserTestUtils.openNewForegroundTab({
    gBrowser,
    opening: "https://example.com",
    waitForLoad: true,
  });
  await UrlbarTestUtils.openTrustPanel(window);
  Assert.ok(
    document.getElementById("trustpanel-compact-summary-redesign").hidden,
    "The summary is hidden on a site without a breach"
  );
  await UrlbarTestUtils.closeTrustPanel(window);
  await BrowserTestUtils.removeTab(tab);
});

add_task(async function test_compact_summary_etp_off() {
  const { tab } = await openPanelOnBreachedSite();
  await TestUtils.waitForCondition(
    () =>
      !document.getElementById("trustpanel-compact-summary-redesign").hidden,
    "The summary is shown"
  );
  Assert.ok(
    document.getElementById("trustpanel-compact-etp-off-card-redesign").hidden,
    "The off card is hidden while ETP is on"
  );
  await UrlbarTestUtils.closeTrustPanel(window);

  let reloaded = BrowserTestUtils.browserLoaded(gBrowser.selectedBrowser);
  ContentBlockingAllowList.add(gBrowser.selectedBrowser);
  gBrowser.reload();
  await reloaded;

  await UrlbarTestUtils.openTrustPanel(window);
  await TestUtils.waitForCondition(
    () =>
      !document.getElementById("trustpanel-compact-etp-off-card-redesign")
        .hidden,
    "The off card replaces the tracker count when ETP is off"
  );
  Assert.ok(
    document.getElementById("trustpanel-compact-trackers-redesign").hidden,
    "The tracker count is hidden when ETP is off"
  );
  Assert.ok(
    document.getElementById("trustpanel-compact-no-trackers-card-redesign")
      .hidden,
    "The no trackers card is hidden when ETP is off"
  );
  Assert.ok(
    !document
      .getElementById("trustpanel-compact-toggle-redesign")
      .hasAttribute("pressed"),
    "The toggle is off"
  );

  await UrlbarTestUtils.closeTrustPanel(window);
  ContentBlockingAllowList.remove(gBrowser.selectedBrowser);
  await BrowserTestUtils.removeTab(tab);
});

add_task(async function test_compact_summary_tracker_count() {
  await SpecialPowers.pushPrefEnv({
    set: [
      [
        "urlclassifier.features.cryptomining.blacklistHosts",
        "cryptomining.example.com",
      ],
      [
        "urlclassifier.features.cryptomining.annotate.blacklistHosts",
        "cryptomining.example.com",
      ],
      ["privacy.trackingprotection.cryptomining.enabled", true],
      ["dom.security.https_first", false],
    ],
  });
  await UrlClassifierTestUtils.addBuiltInTestTrackers();
  await UrlClassifierTestUtils.addTestHostsFromPrefs();

  const tab = await BrowserTestUtils.openNewForegroundTab({
    gBrowser,
    opening: TRACKING_PAGE,
    waitForLoad: true,
  });
  await UrlbarTestUtils.openTrustPanel(window);
  await TestUtils.waitForCondition(
    () =>
      !document.getElementById("trustpanel-compact-summary-redesign").hidden,
    "The summary is shown"
  );

  await SpecialPowers.spawn(tab.linkedBrowser, [], () => {
    content.postMessage("cryptomining", "*");
  });
  const label = document.getElementById(
    "trustpanel-compact-tracker-label-redesign"
  );
  await TestUtils.waitForCondition(
    () => document.l10n.getAttributes(label).args.count == 1,
    "The caption shows the blocked tracker"
  );

  const button = document.getElementById(
    "trustpanel-compact-trackers-redesign"
  );
  Assert.ok(!button.hidden, "The tracker count is shown");
  Assert.ok(
    document.getElementById("trustpanel-compact-no-trackers-card-redesign")
      .hidden,
    "The no trackers card is hidden"
  );
  const view = document.getElementById("trustpanel-blockerView");
  const shown = BrowserTestUtils.waitForEvent(view, "ViewShown");
  EventUtils.synthesizeMouseAtCenter(button, {}, window);
  await shown;
  Assert.ok(true, "The tracker count opens the trackers subview");

  await UrlbarTestUtils.closeTrustPanel(window);
  await BrowserTestUtils.removeTab(tab);
  await UrlClassifierTestUtils.cleanupTestTrackers();
  await SpecialPowers.popPrefEnv();
});
