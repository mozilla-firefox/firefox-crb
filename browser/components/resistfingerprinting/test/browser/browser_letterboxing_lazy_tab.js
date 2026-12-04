/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this file,
 * You can obtain one at http://mozilla.org/MPL/2.0/.
 *
 * Bug 2087015 - Letterboxing must react to the find bar in a tab whose browser
 * was still lazy when letterboxing attached to the window, as happens to
 * session-restored tabs because RFPHelper initializes at idle startup.
 */

const DEFAULT_URL = TEST_PATH + "file_dummy.html";

add_setup(async function () {
  await SpecialPowers.pushPrefEnv({
    set: [["privacy.resistFingerprinting.letterboxing.testing", true]],
  });
});

add_task(async function test_findbar_in_tab_lazy_at_attach() {
  let tab = gBrowser.addTab(DEFAULT_URL, {
    createLazyBrowser: true,
    triggeringPrincipal: Services.scriptSecurityManager.getSystemPrincipal(),
  });
  ok(!tab.linkedPanel, "The tab's browser is lazy");

  await SpecialPowers.pushPrefEnv({
    set: [["privacy.resistFingerprinting.letterboxing", true]],
  });
  ok(!tab.linkedPanel, "Enabling letterboxing left the tab lazy");

  let restored = BrowserTestUtils.waitForEvent(tab, "SSTabRestored");
  gBrowser.selectedTab = tab;
  await restored;
  await window.promiseDocumentFlushed(() => {});

  let browser = tab.linkedBrowser;
  let stack = browser.parentElement;
  is(
    stack.style.getPropertyValue("--letterboxing-height"),
    "",
    "No extra UI constrains the browser before the find bar opens"
  );

  let findBarOpen = BrowserTestUtils.waitForEvent(window, "findbaropen");
  EventUtils.synthesizeKey("F", { accelKey: true });
  await findBarOpen;

  let fitsInStack = () => {
    let stackRect = stack.getBoundingClientRect();
    let browserRect = browser.getBoundingClientRect();
    return (
      stack.style.getPropertyValue("--letterboxing-height") != "" &&
      browserRect.bottom <= stackRect.bottom
    );
  };
  await TestUtils.waitForCondition(
    fitsInStack,
    "Waiting for letterboxing to account for the find bar",
    100,
    50
  ).catch(() => {});
  ok(
    fitsInStack(),
    "Letterboxing recomputed the browser size for the find bar"
  );

  let findBarClose = BrowserTestUtils.waitForEvent(window, "findbarclose");
  EventUtils.synthesizeKey("KEY_Escape");
  await findBarClose;

  BrowserTestUtils.removeTab(tab);
  await SpecialPowers.popPrefEnv();
});
