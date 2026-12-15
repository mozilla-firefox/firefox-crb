"use strict";

let listService;

/**
 * Asserts a Glean custom distribution holds the expected samples. Every
 * recorded sample is expected to be `expectedSample`, so the distribution's
 * sum is that value repeated `expectedCount` times.
 *
 * @param {"stripOnShareParamsRemoved"|"stripOnShareLengthDecrease"} name
 *   Name of the metric on `Glean.contentblocking`.
 * @param {number} expectedSample
 *   Value each recorded sample is expected to have.
 * @param {number} expectedCount
 *   Number of samples expected in the distribution.
 */
function assertDistribution(name, expectedSample, expectedCount) {
  let distribution = Glean.contentblocking[name].testGetValue();

  Assert.ok(distribution, `${name} should have been recorded`);
  Assert.equal(
    distribution?.count,
    expectedCount,
    `${name} should have ${expectedCount} sample(s)`
  );
  Assert.equal(
    distribution?.sum,
    expectedSample * expectedCount,
    `${name} sample(s) should each be ${expectedSample}`
  );
}

/**
 * Asserts the urlbar labels of the stripOnShareCopyChoice counter.
 *
 * @param {number} expectedStripped
 *   Expected value of the urlbar_stripped label.
 * @param {number} expectedOriginal
 *   Expected value of the urlbar_original label.
 */
function assertCopyChoice(expectedStripped, expectedOriginal) {
  let copyChoice = Glean.contentblocking.stripOnShareCopyChoice;
  Assert.equal(
    copyChoice.urlbar_stripped.testGetValue() ?? 0,
    expectedStripped,
    `stripOnShareCopyChoice.urlbar_stripped should be ${expectedStripped}`
  );
  Assert.equal(
    copyChoice.urlbar_original.testGetValue() ?? 0,
    expectedOriginal,
    `stripOnShareCopyChoice.urlbar_original should be ${expectedOriginal}`
  );
}

add_setup(async function () {
  await SpecialPowers.pushPrefEnv({
    set: [
      ["privacy.query_stripping.strip_on_share.enabled", true],
      ["privacy.query_stripping.enabled", false],
    ],
  });

  // Get the list service so we can wait for it to be fully initialized before running tests.
  listService = Cc["@mozilla.org/query-stripping-list-service;1"].getService(
    Ci.nsIURLQueryStrippingListService
  );

  await listService.testWaitForInit();
});

// Checking telemetry for single query params being stripped
add_task(async function testSingleQueryParam() {
  let originalURI = "https://www.example.com/?utm_source=1";
  let strippedURI = "https://www.example.com/";

  // Calculating length difference between URLs to check correct telemetry sample
  let lengthDiff = originalURI.length - strippedURI.length;

  Services.fog.testResetFOG();

  await testStripOnShare(originalURI, strippedURI);

  // A sample of "1" is being checked as 1 Query Param is being stripped
  assertDistribution("stripOnShareParamsRemoved", 1, 1);
  assertDistribution("stripOnShareLengthDecrease", lengthDiff, 1);

  await testStripOnShare(originalURI, strippedURI);

  assertDistribution("stripOnShareParamsRemoved", 1, 2);
  assertDistribution("stripOnShareLengthDecrease", lengthDiff, 2);

  // Copy choices are only counted when cleaning is the default
  assertCopyChoice(0, 0);
});

// Checking telemetry for mutliple query params being stripped
add_task(async function testMultiQueryParams() {
  let originalURI = "https://www.example.com/?utm_source=1&utm_ad=1&utm_id=1";
  let strippedURI = "https://www.example.com/";

  // Calculating length difference between URLs to check correct telemetry sample
  let lengthDiff = originalURI.length - strippedURI.length;

  Services.fog.testResetFOG();

  await testStripOnShare(originalURI, strippedURI);

  // A sample of "3" is being checked as 3 Query Params are being stripped
  assertDistribution("stripOnShareParamsRemoved", 3, 1);
  assertDistribution("stripOnShareLengthDecrease", lengthDiff, 1);

  await testStripOnShare(originalURI, strippedURI);

  assertDistribution("stripOnShareParamsRemoved", 3, 2);
  assertDistribution("stripOnShareLengthDecrease", lengthDiff, 2);
});

// Bug 2062769 - Tests

// When cleaning is the default, "Copy" is counted as a stripped copy.
add_task(async function testDefaultCleanCopyStripped() {
  let originalURI = "https://www.example.com/?utm_source=1";
  let strippedURI = "https://www.example.com/";

  Services.fog.testResetFOG();

  await testDefaultCleanCopy(originalURI, strippedURI);

  assertCopyChoice(1, 0);
});

// When cleaning is the default, "Copy Original Link" is counted as an
// original copy.
add_task(async function testDefaultCleanCopyOriginal() {
  let originalURI = "https://www.example.com/?utm_source=1";

  Services.fog.testResetFOG();

  await testDefaultCleanCopy(originalURI, originalURI, true);

  assertCopyChoice(0, 1);
});

// When cleaning is the default and there is nothing to strip, "Copy" is not
// counted.
add_task(async function testDefaultCleanCopyWithNothingToStrip() {
  let originalURI = "https://www.example.com/";

  Services.fog.testResetFOG();

  await testDefaultCleanCopy(originalURI, originalURI);

  assertCopyChoice(0, 0);
});

async function testStripOnShare(validUrl, strippedUrl) {
  await BrowserTestUtils.withNewTab(validUrl, async function () {
    gURLBar.focus();
    gURLBar.select();
    // Make sure the clean copy of the link will be copied to the clipboard
    await SimpleTest.promiseClipboardChange(strippedUrl, async () => {
      await UrlbarTestUtils.activateContextMenuItem(window, "strip-on-share");
    });
  });
}

/**
 * Copies the url from the url bar context menu with cleaning as the default.
 *
 * @param {string} validUrl - The url to be loaded.
 * @param {string} copiedUrl - The expected url on the clipboard.
 * @param {boolean} [useCopyOriginal] - If true, activate "Copy Original Link"
 *   instead of "Copy".
 */
async function testDefaultCleanCopy(
  validUrl,
  copiedUrl,
  useCopyOriginal = false
) {
  await SpecialPowers.pushPrefEnv({
    set: [["privacy.query_stripping.strip_on_share.default_clean_copy", true]],
  });

  await BrowserTestUtils.withNewTab(validUrl, async function () {
    gURLBar.focus();
    gURLBar.select();
    await SimpleTest.promiseClipboardChange(copiedUrl, async () => {
      await UrlbarTestUtils.withContextMenu(window, async popup => {
        let menuitem = useCopyOriginal
          ? popup.querySelector('[anonid="copy-original"]:not([hidden])')
          : popup.querySelector("#edit-contextmenu-copy");
        menuitem.closest("menupopup").activateItem(menuitem);
      });
    });
  });

  await SpecialPowers.popPrefEnv();
}
