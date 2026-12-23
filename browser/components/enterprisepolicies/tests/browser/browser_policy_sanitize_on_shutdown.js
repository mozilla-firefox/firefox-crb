/* Any copyright is dedicated to the Public Domain.
 * http://creativecommons.org/publicdomain/zero/1.0/ */

"use strict";

ChromeUtils.defineESModuleGetters(this, {
  Sanitizer: "resource:///modules/Sanitizer.sys.mjs",
  SiteDataTestUtils: "resource://testing-common/SiteDataTestUtils.sys.mjs",
});

const SITEDATA_ADVANCED_IDS = ["rememberHistory", "rememberForms"];

async function checkPrivacyPreferences(expectedDisabled) {
  await BrowserTestUtils.withNewTab(
    "about:preferences#privacy",
    async browser => {
      await SpecialPowers.spawn(
        browser,
        [{ expectedDisabled, sitedataAdvancedIds: SITEDATA_ADVANCED_IDS }],
        async ({ expectedDisabled: expected, sitedataAdvancedIds }) => {
          let checkGroup = (groupId, ids) => {
            for (let id of ids) {
              let el = content.document.querySelector(
                `setting-group[groupid='${groupId}'] #${id}`
              );
              is(el.disabled, expected[id], `#${id} disabled state`);
            }
          };

          checkGroup(
            "history",
            Object.keys(expected).filter(
              id => !sitedataAdvancedIds.includes(id)
            )
          );

          let advancedIds = sitedataAdvancedIds.filter(id => id in expected);
          if (advancedIds.length) {
            await content.gotoPref("paneSitedataAdvanced");
            await new Promise(r => content.requestAnimationFrame(r));
            checkGroup("cookiesAndSiteDataAdvanced", advancedIds);
          }
        }
      );
    }
  );
}

const EXPECTED_DISABLED = {
  privateBrowsingAutoStart: false,
  rememberHistory: false,
  rememberForms: false,
};

add_task(async function test_sanitizeOnShutdown_boolean_true() {
  await setupPolicyEngineWithJson({
    policies: { SanitizeOnShutdown: true },
  });
  await checkPrivacyPreferences(EXPECTED_DISABLED);
});

add_task(async function test_sanitizeOnShutdown_object_locked_true() {
  await setupPolicyEngineWithJson({
    policies: {
      SanitizeOnShutdown: { History: true, Locked: true },
    },
  });
  await checkPrivacyPreferences(EXPECTED_DISABLED);
});

add_task(async function test_sanitizeOnShutdown_object_locked_false() {
  await setupPolicyEngineWithJson({
    policies: {
      SanitizeOnShutdown: { History: true, Locked: false },
    },
  });
  await checkPrivacyPreferences(EXPECTED_DISABLED);
});

// A locked policy leaves permanent private browsing, per-site clearing and
// "Choose what to clear" usable, but Custom follows the locked pref.
add_task(async function test_locked_policy_still_allows_sub_settings() {
  await setupPolicyEngineWithJson({
    policies: {
      SanitizeOnShutdown: { Cookies: true, Locked: true },
    },
  });
  await checkPrivacyPreferences({
    privateBrowsingAutoStart: false,
    shutdownClearingExceptions: false,
    alwaysClear: true,
    clearDataSettings: false,
  });
});

async function checkDeleteOnClose(expected) {
  await BrowserTestUtils.withNewTab(
    "about:preferences#privacy",
    async browser => {
      await SpecialPowers.spawn(browser, [expected], async exp => {
        let el = content.document.querySelector(
          "setting-group[groupid='history'] #deleteOnClose"
        );
        if ("checked" in exp) {
          is(el.checked, exp.checked, "#deleteOnClose checked state");
        }
        is(el.disabled, exp.disabled, "#deleteOnClose disabled state");
      });
    }
  );
}

add_task(async function test_clearOnShutdown_cookies_locks_deleteOnClose() {
  await setupPolicyEngineWithJson({
    policies: {
      ClearOnShutdown: { CookiesAndStorage: true, Cache: true },
    },
  });
  await checkDeleteOnClose({ checked: true, disabled: true });
});

add_task(async function test_clearOnShutdown_other_leaves_deleteOnClose() {
  await setupPolicyEngineWithJson({
    policies: {
      ClearOnShutdown: { BrowsingHistoryAndDownloads: true },
    },
  });
  await checkDeleteOnClose({ disabled: false });
});

// Bug 2049937: end-to-end check that a SanitizeOnShutdown.Exceptions entry set
// via enterprise policy causes the Sanitizer to preserve that site's data on
// shutdown, while a non-excepted site is cleared.
add_task(async function test_sanitizeOnShutdown_exceptions_honored() {
  const exceptedOrigin = "https://exception.example.com";
  const clearedOrigin = "https://cleared.example.com";

  await SiteDataTestUtils.clear();

  await setupPolicyEngineWithJson({
    policies: {
      SanitizeOnShutdown: {
        Cookies: true,
        Exceptions: [exceptedOrigin],
      },
    },
  });

  SiteDataTestUtils.addToCookies({ origin: exceptedOrigin });
  SiteDataTestUtils.addToCookies({ origin: clearedOrigin });
  ok(
    SiteDataTestUtils.hasCookies(exceptedOrigin),
    "Excepted origin has cookies before shutdown"
  );
  ok(
    SiteDataTestUtils.hasCookies(clearedOrigin),
    "Non-excepted origin has cookies before shutdown"
  );

  await Sanitizer.runSanitizeOnShutdown();

  ok(
    SiteDataTestUtils.hasCookies(exceptedOrigin),
    "Policy exception preserves cookies for the excepted origin on shutdown"
  );
  ok(
    !SiteDataTestUtils.hasCookies(clearedOrigin),
    "Non-excepted origin cookies are cleared on shutdown"
  );

  await SiteDataTestUtils.clear();
});
