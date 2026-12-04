/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

"use strict";

const TEST_PAGE =
  getRootDirectory(gTestPath).replace(
    "chrome://mochitests/content",
    "https://example.com"
  ) + "untagged.html";

function getFontSize(browser) {
  return SpecialPowers.spawn(
    browser,
    [],
    () =>
      content.getComputedStyle(content.document.getElementById("text")).fontSize
  );
}

add_setup(async function () {
  const osPrefs = Cc["@mozilla.org/intl/ospreferences;1"].getService(
    Ci.mozIOSPreferences
  );
  Assert.ok(
    osPrefs.regionalPrefsLocales[0].startsWith("zh"),
    `The OS locale is Chinese (${osPrefs.regionalPrefsLocales[0]})`
  );

  await SpecialPowers.pushPrefEnv({
    set: [
      ["privacy.resistFingerprinting", false],
      ["font.size.variable.zh-CN", 40],
      ["font.size.variable.x-western", 16],
    ],
  });
});

add_task(async function untagged_page_ignores_os_locale_under_rfp() {
  await BrowserTestUtils.withNewTab(TEST_PAGE, async browser => {
    is(
      await getFontSize(browser),
      "40px",
      "Without RFP, the OS locale is used"
    );

    await SpecialPowers.pushPrefEnv({
      set: [["privacy.resistFingerprinting", true]],
    });
    is(
      await getFontSize(browser),
      "16px",
      "Enabling RFP restyles the page without the OS locale"
    );
  });

  await BrowserTestUtils.withNewTab(TEST_PAGE, async browser => {
    is(
      await getFontSize(browser),
      "16px",
      "A page loaded under RFP ignores the OS locale"
    );
  });

  await SpecialPowers.popPrefEnv();
});
