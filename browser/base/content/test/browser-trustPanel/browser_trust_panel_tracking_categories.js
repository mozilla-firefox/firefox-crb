/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

const { UrlClassifierTestUtils } = ChromeUtils.importESModule(
  "resource://testing-common/UrlClassifierTestUtils.sys.mjs"
);
const { ContentBlockingAllowList } = ChromeUtils.importESModule(
  "moz-src:///toolkit/components/antitracking/ContentBlockingAllowList.sys.mjs"
);

const FINGERPRINTER = "https://test1.example.org";
const CRYPTOMINER = "https://test2.example.org";
const EMAIL_TRACKER = "https://email-tracking.example.org";
const SOCIAL_TRACKER = "https://social-tracking.example.org";
const COOKIE_SERVER_PATH =
  "/browser/browser/base/content/test/browser-protectionsUI/cookieServer.sjs";
const TRACKER_COOKIE = `https://itisatracker.org${COOKIE_SERVER_PATH}?type=partitioned`;
const CRYPTOMINING_PREF = "privacy.trackingprotection.cryptomining.enabled";

add_setup(async function () {
  await SpecialPowers.pushPrefEnv({
    set: [
      ["browser.tabs.hoverPreview.enabled", false],
      ["browser.protectionsPanelRedesign.enabled", false],
      ["browser.urlbar.trustPanel.breachAlerts", false],
      ["browser.urlbar.trackerCount.enabled", true],
      [
        "network.cookie.cookieBehavior",
        Ci.nsICookieService.BEHAVIOR_PARTITION_FOREIGN,
      ],
      // Standard ETP allows tracking content in a normal window while
      // protecting against tracking cookies, cryptominers and fingerprinters.
      ["privacy.trackingprotection.enabled", false],
      ["privacy.trackingprotection.pbmode.enabled", true],
      ["privacy.trackingprotection.annotate_channels", true],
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
      [
        "urlclassifier.features.socialtracking.annotate.blacklistHosts",
        new URL(SOCIAL_TRACKER).hostname,
      ],
    ],
  });
  await UrlClassifierTestUtils.addTestHostsFromPrefs();
  registerCleanupFunction(async () => {
    for (const url of [TRACKER_COOKIE, SOCIAL_TRACKER]) {
      await new Promise(resolve =>
        Services.clearData.deleteDataFromSite(
          new URL(url).hostname,
          {},
          false,
          Ci.nsIClearDataService.CLEAR_COOKIES,
          resolve
        )
      );
    }
  });
});

function trackerFrame(origin) {
  return origin + "/document-builder.sjs?html=Tracker";
}

async function clickAndWaitForView(button, viewId) {
  const view = button.ownerDocument.getElementById(viewId);
  const shown = BrowserTestUtils.waitForEvent(view, "ViewShown");
  button.click();
  await shown;
  return view;
}

async function withOpenTrustPanel(win, check) {
  await SimpleTest.promiseFocus(win);
  try {
    await UrlbarTestUtils.openTrustPanel(win);
    await check(win.document);
  } finally {
    if (win.document.getElementById("trustpanel-popup")?.state === "open") {
      await UrlbarTestUtils.closeTrustPanel(win);
    }
  }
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
      await withOpenTrustPanel(win, async () => {
        const seeAll = doc.getElementById("trustpanel-blocker-see-all");
        Assert.ok(BrowserTestUtils.isVisible(seeAll), "See All is visible");
        const list = await clickAndWaitForView(
          seeAll,
          "trustpanel-blockerView"
        );
        await check(list, browser);
      });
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
  const view = await clickAndWaitForView(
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

// Known fingerprinters are blocked, while cryptominers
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

// See All splits blocked and detected trackers,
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

// An email tracker is blocked in a private window and listed in panel.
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

// C3054916: an allowed fingerprinter still appears in the Detected details.
add_task(
  async function test_fingerprinters_subpanel_display_when_not_blocked() {
    await SpecialPowers.pushPrefEnv({
      set: [
        ["privacy.trackingprotection.fingerprinting.enabled", false],
        ["privacy.fingerprintingProtection", false],
      ],
    });
    try {
      // The blocked cryptominer makes See All available.
      await withTrackerList(
        window,
        [trackerFrame(FINGERPRINTER), trackerFrame(CRYPTOMINER)],
        async list => {
          const fingerprinter = await waitForTrackerCategory(
            list,
            "detected",
            "fingerprinter"
          );
          await checkTrackerDetails(
            fingerprinter,
            "protections-not-blocking-fingerprinters",
            FINGERPRINTER
          );
        }
      );
    } finally {
      await SpecialPowers.popPrefEnv();
    }
  }
);

async function checkTrackingProtection(win, enabled) {
  const icon = win.document.getElementById("trust-icon-container");
  const status = enabled ? "enabled" : "disabled";
  await TestUtils.waitForCondition(
    () =>
      BrowserTestUtils.isVisible(icon) &&
      icon.classList.contains("secure") &&
      icon.classList.contains("inactive") === !enabled,
    `The shield shows tracking protection is ${status}`
  );
  await withOpenTrustPanel(win, doc => {
    Assert.equal(
      doc.getElementById("trustpanel-etp-label").dataset.l10nId,
      `trustpanel-etp-label-${status}`,
      `The panel reports tracking protection is ${status}`
    );
  });
}

async function turnOffTrackingProtection(win, browser) {
  await withOpenTrustPanel(win, async doc => {
    const hidden = BrowserTestUtils.waitForPopupEvent(
      doc.getElementById("trustpanel-popup"),
      "hidden"
    );
    const loaded = BrowserTestUtils.browserLoaded(
      browser,
      false,
      browser.currentURI.spec
    );
    doc.getElementById("trustpanel-toggle").click();
    await Promise.all([hidden, loaded]);
  });
}

// C446434: regular and private windows keep separate exceptions for one site.
add_task(async function test_tp_settings_private_browsing() {
  const url = "https://example.org/document-builder.sjs?html=ETP";
  await BrowserTestUtils.withNewTab(url, async browser => {
    const privateWin = await BrowserTestUtils.openNewBrowserWindow({
      private: true,
    });
    try {
      await BrowserTestUtils.withNewTab(
        { gBrowser: privateWin.gBrowser, url },
        async privateBrowser => {
          try {
            await checkTrackingProtection(window, true);
            await checkTrackingProtection(privateWin, true);

            await turnOffTrackingProtection(window, browser);
            await checkTrackingProtection(window, false);
            await BrowserTestUtils.reloadTab(
              privateWin.gBrowser.getTabForBrowser(privateBrowser)
            );
            await checkTrackingProtection(privateWin, true);

            await turnOffTrackingProtection(privateWin, privateBrowser);
            await checkTrackingProtection(privateWin, false);
            await BrowserTestUtils.reloadTab(
              gBrowser.getTabForBrowser(browser)
            );
            await checkTrackingProtection(window, false);
          } finally {
            ContentBlockingAllowList.remove(privateBrowser);
            ContentBlockingAllowList.remove(browser);
          }
        }
      );
    } finally {
      await BrowserTestUtils.closeWindow(privateWin);
    }
  });
});

// C3054040: the secure connection view opens and its Back button returns.
add_task(async function test_connection_secure_second_level_panel() {
  const url = "https://example.org/document-builder.sjs?html=Secure";
  await BrowserTestUtils.withNewTab(url, async () => {
    await withOpenTrustPanel(window, async doc => {
      const connection = doc.getElementById("trustpanel-popup-connection");
      Assert.equal(
        doc.getElementById("trustpanel-connection-label").dataset.l10nId,
        "trustpanel-connection-label-secure",
        "The main panel identifies the connection as secure"
      );
      const view = await clickAndWaitForView(
        connection,
        "trustpanel-securityInformationView"
      );
      Assert.ok(
        BrowserTestUtils.isVisible(view),
        "The secure connection subview is visible"
      );
      await clickAndWaitForView(
        view.querySelector(".subviewbutton-back"),
        "trustpanel-popup-mainView"
      );
      Assert.ok(
        BrowserTestUtils.isVisible(connection),
        "Back returns to the main panel with the connection button visible"
      );
    });
  });
});

// C3054913: blocking cross-site tracker cookies lists social media trackers.
add_task(async function test_blocking_social_media_trackers() {
  // Reject tracking cookies so the local social tracker raises a cookie-block
  // event. With partition-foreign, this fixture raises a partitioning event.
  await SpecialPowers.pushPrefEnv({
    set: [
      [
        "network.cookie.cookieBehavior",
        Ci.nsICookieService.BEHAVIOR_REJECT_TRACKER,
      ],
      ["privacy.socialtracking.block_cookies.enabled", true],
      ["privacy.trackingprotection.socialtracking.enabled", false],
    ],
  });
  try {
    await withTrackerList(
      window,
      [SOCIAL_TRACKER + COOKIE_SERVER_PATH],
      async (list, browser) => {
        await waitForTrackerCategory(list, "blocked", "social-tracking");
        const log = JSON.parse(browser.getContentBlockingLog());
        const cookieBlocked =
          Ci.nsIWebProgressListener.STATE_COOKIES_BLOCKED_SOCIALTRACKER;
        Assert.ok(
          log[SOCIAL_TRACKER]?.some(
            ([state, blocked]) => state === cookieBlocked && blocked
          ),
          "The social tracker cookie was blocked"
        );
      }
    );
  } finally {
    await SpecialPowers.popPrefEnv();
  }
});
