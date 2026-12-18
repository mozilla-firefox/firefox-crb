/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

const { UrlClassifierTestUtils } = ChromeUtils.importESModule(
  "resource://testing-common/UrlClassifierTestUtils.sys.mjs"
);

const FINGERPRINTER = "https://test1.example.org";
const CRYPTOMINER = "https://test2.example.org";
const EMAIL_TRACKER = "https://email-tracking.example.org";
const TRACKER_COOKIE =
  "https://itisatracker.org/browser/browser/base/content/test/browser-protectionsUI/cookieServer.sjs?type=partitioned";
const CRYPTOMINING_PREF = "privacy.trackingprotection.cryptomining.enabled";

add_setup(async function () {
  await SpecialPowers.pushPrefEnv({
    set: [
      ["browser.tabs.hoverPreview.enabled", false],
      ["browser.protectionsPanelRedesign.enabled", false],
      ["browser.urlbar.trustPanel.breachAlerts", false],
      [
        "network.cookie.cookieBehavior",
        Ci.nsICookieService.BEHAVIOR_PARTITION_FOREIGN,
      ],
      // Standard ETP allows tracking content in a normal window while
      // protecting against tracking cookies, cryptominers and fingerprinters.
      ["privacy.trackingprotection.enabled", false],
      ["privacy.trackingprotection.pbmode.enabled", true],
      ["privacy.trackingprotection.emailtracking.enabled", false],
      ["privacy.trackingprotection.emailtracking.pbmode.enabled", true],
      ["privacy.trackingprotection.fingerprinting.enabled", true],
      [CRYPTOMINING_PREF, true],
    ],
  });

  // The built-in test tables include the email tracker and the cookie tracker.
  registerCleanupFunction(() => UrlClassifierTestUtils.cleanupTestTrackers());
  await UrlClassifierTestUtils.addTestTrackers();
  await SpecialPowers.pushPrefEnv({
    set: [
      [
        "urlclassifier.features.fingerprinting.blacklistHosts",
        new URL(FINGERPRINTER).hostname,
      ],
      [
        "urlclassifier.features.fingerprinting.annotate.blacklistHosts",
        new URL(FINGERPRINTER).hostname,
      ],
      [
        "urlclassifier.features.cryptomining.blacklistHosts",
        new URL(CRYPTOMINER).hostname,
      ],
      [
        "urlclassifier.features.cryptomining.annotate.blacklistHosts",
        new URL(CRYPTOMINER).hostname,
      ],
    ],
  });
  await UrlClassifierTestUtils.addTestHostsFromPrefs();
  registerCleanupFunction(
    () =>
      new Promise(resolve =>
        Services.clearData.deleteDataFromSite(
          "itisatracker.org",
          {},
          false,
          Ci.nsIClearDataService.CLEAR_COOKIES,
          resolve
        )
      )
  );
});

function trackerFrame(origin) {
  return origin + "/document-builder.sjs?html=Tracker";
}

async function openTrackerSubview(button, viewId) {
  const view = button.ownerDocument.getElementById(viewId);
  const shown = BrowserTestUtils.waitForEvent(view, "ViewShown");
  button.click();
  await shown;
  return view;
}

async function withTrackerList(win, resources, check) {
  // All frame URLs point at Mochitest's local HTTPS server.
  const frames = resources
    .map(src => `<iframe src="${src}"></iframe>`)
    .join("");
  const url = `https://example.net/document-builder.sjs?html=${encodeURIComponent(
    frames
  )}`;
  const doc = win.document;
  await BrowserTestUtils.withNewTab(
    { gBrowser: win.gBrowser, url },
    async browser => {
      await TestUtils.waitForCondition(
        () =>
          doc
            .getElementById("trust-icon-container")
            .classList.contains("has-blocked-trackers"),
        "The Trust Panel reports a blocked tracker"
      );
      try {
        await UrlbarTestUtils.openTrustPanel(win);
        const seeAll = doc.getElementById("trustpanel-blocker-see-all");
        Assert.ok(BrowserTestUtils.isVisible(seeAll), "See All is visible");
        const list = await openTrackerSubview(seeAll, "trustpanel-blockerView");
        await check(list, browser);
      } finally {
        if (doc.getElementById("trustpanel-popup")?.state === "open") {
          await UrlbarTestUtils.closeTrustPanel(win);
        }
      }
    }
  );
}

function visibleTrackerCategory(list, section, category) {
  const button = list.querySelector(
    `#trustpanel-${section} [data-l10n-id="trustpanel-list-label-${category}"]`
  );
  return button && BrowserTestUtils.isVisible(button) ? button : null;
}

function waitForTrackerCategory(list, section, category) {
  return TestUtils.waitForCondition(
    () => visibleTrackerCategory(list, section, category),
    `${category} appears in the ${section} tracker list`
  );
}

async function checkTrackerDetails(button, title, origin) {
  const view = await openTrackerSubview(
    button,
    "trustpanel-blockerDetailsView"
  );
  Assert.equal(
    view.dataset.l10nId,
    title,
    "The tracker details show the expected title"
  );
  const labels = view.querySelectorAll(
    "#trustpanel-blocker-items .protections-popup-list-host-label"
  );
  Assert.ok(
    Array.from(labels).some(
      label => label.value === origin && BrowserTestUtils.isVisible(label)
    ),
    `${origin} is visible in the tracker details`
  );
}

// C446404 and C3054915: known fingerprinters are blocked, while cryptominers
// still appear under Detected when their blocking pref is off.
add_task(async function test_blocked_fingerprinter_and_detected_cryptominer() {
  await SpecialPowers.pushPrefEnv({ set: [[CRYPTOMINING_PREF, false]] });
  try {
    await withTrackerList(
      window,
      [trackerFrame(FINGERPRINTER), trackerFrame(CRYPTOMINER)],
      async list => {
        await waitForTrackerCategory(list, "blocked", "fingerprinter");
        const cryptominer = await waitForTrackerCategory(
          list,
          "detected",
          "cryptominer"
        );
        await checkTrackerDetails(
          cryptominer,
          "protections-not-blocking-cryptominers",
          CRYPTOMINER
        );
      }
    );
  } finally {
    await SpecialPowers.popPrefEnv();
  }
});

// C3054033 and C3054905: See All splits blocked and detected trackers,
// and the categories reflect the selected tab's page.
add_task(async function test_see_all_tracker_categories() {
  await withTrackerList(
    window,
    [TRACKER_COOKIE, trackerFrame(FINGERPRINTER), trackerFrame(CRYPTOMINER)],
    async list => {
      await waitForTrackerCategory(list, "blocked", "tracking-cookies");
      await waitForTrackerCategory(list, "blocked", "cryptominer");
      await waitForTrackerCategory(list, "detected", "tracking-content");
      const fingerprinter = await waitForTrackerCategory(
        list,
        "blocked",
        "fingerprinter"
      );
      await checkTrackerDetails(
        fingerprinter,
        "protections-blocking-fingerprinters",
        FINGERPRINTER
      );

      // Leave the first tab open to check that its categories don't leak.
      await UrlbarTestUtils.closeTrustPanel(window);
      await withTrackerList(window, [TRACKER_COOKIE], async cookieList => {
        await waitForTrackerCategory(cookieList, "blocked", "tracking-cookies");
        for (const category of ["fingerprinter", "cryptominer"]) {
          Assert.ok(
            !visibleTrackerCategory(cookieList, "blocked", category) &&
              !visibleTrackerCategory(cookieList, "detected", category),
            `${category} is absent from the cookie-only tab`
          );
        }
      });
    }
  );
});

// C2119673: an email tracker is blocked in a private window and listed under
// Tracking Content.
add_task(async function test_blocked_email_tracker_in_private_window() {
  const win = await BrowserTestUtils.openNewBrowserWindow({ private: true });
  try {
    await withTrackerList(
      win,
      [trackerFrame(EMAIL_TRACKER)],
      async (list, browser) => {
        // Verify the block reason directly, without matching console text.
        const log = JSON.parse(browser.getContentBlockingLog());
        const emailBlocked =
          Ci.nsIWebProgressListener.STATE_BLOCKED_EMAILTRACKING_CONTENT;
        Assert.ok(
          log[EMAIL_TRACKER]?.some(
            ([state, blocked]) => state === emailBlocked && blocked
          ),
          `${EMAIL_TRACKER} was blocked by Email Tracking Protection`
        );

        const tracking = await waitForTrackerCategory(
          list,
          "blocked",
          "tracking-content"
        );
        await checkTrackerDetails(
          tracking,
          "protections-blocking-tracking-content",
          EMAIL_TRACKER
        );
      }
    );
  } finally {
    await BrowserTestUtils.closeWindow(win);
  }
});
