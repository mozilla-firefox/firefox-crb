"use strict";

// Bug 2056310: with privacy.trackingprotection.defer_annotation.enabled on, the
// ContentClassifier must only be consulted before connect when one of its
// protection engines could cancel the request. The
// urlclassifier.check_channel_helper_time probe records one sample per
// blocking-phase lookup, so it tells us whether that lookup happened.

const SKIP_PREF =
  "privacy.trackingprotection.urlclassifier.disable_for_channel_classifier";

function blockingLookupCount() {
  let value = Glean.urlclassifier.checkChannelHelperTime.testGetValue();
  return value ? value.count : 0;
}

async function setupEngines({ protection }) {
  let listsLoaded = TestUtils.topicObserved(LISTS_LOADED_TOPIC);
  await SpecialPowers.pushPrefEnv({
    set: [
      [SKIP_PREF, true],
      ["privacy.trackingprotection.defer_annotation.enabled", true],
      ["privacy.trackingprotection.content.testing", true],
      ["privacy.trackingprotection.content.protection.enabled", protection],
      [
        "privacy.trackingprotection.content.protection.test_list_urls",
        protection ? BLOCK_LIST_URL : "",
      ],
      [
        "privacy.trackingprotection.content.protection.engines",
        protection ? "test_block" : "",
      ],
      ["privacy.trackingprotection.content.annotation.enabled", true],
      [
        "privacy.trackingprotection.content.annotation.test_list_urls",
        ANNOTATE_LIST_URL,
      ],
      [
        "privacy.trackingprotection.content.annotation.engines",
        "test_annotate",
      ],
    ],
  });

  let tab = await openTestTab();
  let browser = tab.linkedBrowser;
  await listsLoaded;
  BrowserTestUtils.startLoadingURIString(browser, TEST_TOP_PAGE);
  await BrowserTestUtils.browserLoaded(browser);
  return tab;
}

async function teardown(tab) {
  BrowserTestUtils.removeTab(tab);
  await SpecialPowers.popPrefEnv();
}

add_task(async function test_annotation_only_skips_blocking_lookup() {
  let tab = await setupEngines({ protection: false });
  let browser = tab.linkedBrowser;

  let before = blockingLookupCount();
  await assertImageLoaded(
    browser,
    TEST_ANNOTATED_3RD_PARTY_DOMAIN,
    "Annotated third-party image loads"
  );
  is(
    blockingLookupCount(),
    before,
    "No blocking-phase lookup without protection engines"
  );
  await assertHasBlockingState(
    browser,
    TEST_ANNOTATED_3RD_PARTY_DOMAIN,
    Ci.nsIWebProgressListener.STATE_LOADED_LEVEL_1_TRACKING_CONTENT,
    "Deferred annotation is still applied"
  );

  await teardown(tab);
});

add_task(async function test_protection_engine_performs_blocking_lookup() {
  let tab = await setupEngines({ protection: true });
  let browser = tab.linkedBrowser;

  let before = blockingLookupCount();
  await assertImageLoaded(
    browser,
    TEST_ANNOTATED_3RD_PARTY_DOMAIN,
    "Annotated, non-blocked third-party image loads"
  );
  is(
    blockingLookupCount(),
    before + 1,
    "One blocking-phase lookup for a third-party request"
  );
  await assertHasBlockingState(
    browser,
    TEST_ANNOTATED_3RD_PARTY_DOMAIN,
    Ci.nsIWebProgressListener.STATE_LOADED_LEVEL_1_TRACKING_CONTENT,
    "Deferred annotation is still applied"
  );

  before = blockingLookupCount();
  await assertImageBlocked(
    browser,
    TEST_BLOCKED_3RD_PARTY_DOMAIN,
    "Blocked third-party image is cancelled before connect"
  );
  is(
    blockingLookupCount(),
    before + 1,
    "One blocking-phase lookup for a blocked request"
  );

  before = blockingLookupCount();
  await assertImageLoaded(browser, TEST_DOMAIN, "First-party image loads");
  is(
    blockingLookupCount(),
    before,
    "No blocking-phase lookup for a first-party request"
  );

  await teardown(tab);
});
