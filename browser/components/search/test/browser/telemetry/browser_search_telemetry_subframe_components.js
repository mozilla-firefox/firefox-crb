/* Any copyright is dedicated to the Public Domain.
   https://creativecommons.org/publicdomain/zero/1.0/ */

/**
 * Tests that components within sponsored subframes are categorized, so that
 * their ad impressions are reported and clicks on them are attributed to the
 * right component.
 */

"use strict";

const SERP_PAGE = "searchTelemetryAd_with_sponsored_subframe_components.html";

const SUBFRAME_REGEXP =
  /^https:\/\/test1\.example\.com\/browser\/browser\/components\/search\/test\/browser\/telemetry\/searchTelemetrySubframe_components/;

const TEST_PROVIDER_INFO = [
  {
    telemetryId: "example",
    searchPageRegexp:
      /^https:\/\/example.org\/browser\/browser\/components\/search\/test\/browser\/telemetry\/searchTelemetry/,
    queryParamNames: ["s"],
    codeParamName: "abc",
    taggedCodes: ["ff"],
    adServerAttributes: ["mozAttr"],
    nonAdsLinkRegexps: [],
    extraAdServersRegexps: [/^https:\/\/example\.com\/ad/],
    subframes: [
      {
        regexp: SUBFRAME_REGEXP,
        matches: [
          "https://test1.example.com/browser/browser/components/search/test/browser/telemetry/searchTelemetrySubframe_components*",
        ],
        inspectRegexpInSERP: true,
        inspectRegexpInParent: true,
        components: [
          {
            type: SearchSERPTelemetryUtils.COMPONENTS.AD_LINK,
            included: {
              parent: {
                selector: ".moz_ad",
              },
              children: [
                {
                  selector: ".sitelinks",
                  type: SearchSERPTelemetryUtils.COMPONENTS.AD_SITELINK,
                },
              ],
            },
          },
          {
            type: SearchSERPTelemetryUtils.COMPONENTS.AD_LINK,
            default: true,
          },
        ],
      },
    ],
    components: [
      {
        type: SearchSERPTelemetryUtils.COMPONENTS.AD_LINK,
        default: true,
      },
    ],
  },
  // A provider whose SERP embeds the same sponsored subframe, but only uses it
  // to detect the presence of ads.
  {
    telemetryId: "other",
    searchPageRegexp:
      /^https:\/\/www\.example\.com\/browser\/browser\/components\/search\/test\/browser\/telemetry\/searchTelemetry/,
    queryParamNames: ["s"],
    codeParamName: "abc",
    taggedCodes: ["ff"],
    nonAdsLinkRegexps: [],
    extraAdServersRegexps: [/^https:\/\/example\.com\/ad/],
    subframes: [
      {
        regexp: SUBFRAME_REGEXP,
        inspectRegexpInSERP: true,
        inspectRegexpInParent: true,
      },
    ],
    components: [
      {
        type: SearchSERPTelemetryUtils.COMPONENTS.AD_LINK,
        default: true,
      },
    ],
  },
];

const EXPECTED_AD_IMPRESSIONS = [
  {
    component: SearchSERPTelemetryUtils.COMPONENTS.AD_LINK,
    ads_loaded: "1",
    ads_visible: "1",
    ads_hidden: "0",
  },
  {
    component: SearchSERPTelemetryUtils.COMPONENTS.AD_SITELINK,
    ads_loaded: "1",
    ads_visible: "1",
    ads_hidden: "0",
  },
];

add_setup(async function () {
  SearchSERPTelemetry.overrideSearchTelemetryForTests(TEST_PROVIDER_INFO);
  await waitForIdle();

  registerCleanupFunction(async () => {
    SearchSERPTelemetry.overrideSearchTelemetryForTests();
    resetTelemetry();
  });
});

async function openSERPWithSubframe(page = SERP_PAGE, subframeCount = 1) {
  let subframeReports = 0;
  let adImpressionsReported = Promise.all([
    waitForPageWithAdImpressions(),
    TestUtils.topicObserved(
      "reported-subframe-ad-impressions",
      () => ++subframeReports == subframeCount
    ),
  ]);
  let tab = await BrowserTestUtils.openNewForegroundTab(
    gBrowser,
    getSERPUrl(page)
  );
  await adImpressionsReported;
  return tab;
}

async function clickLinkInSubframe(tab, selector, target, frameIndex = 0) {
  let subframe = tab.linkedBrowser.browsingContext.children[frameIndex];
  await SpecialPowers.spawn(
    subframe,
    [selector, target],
    async (_selector, _target) => {
      let el = content.document.querySelector(_selector);
      el.setAttribute("target", _target);
      EventUtils.synthesizeMouseAtCenter(el, {}, content.window);
    }
  );
}

add_task(async function test_click_ad_link_in_subframe() {
  resetTelemetry();
  let tab = await openSERPWithSubframe();

  let pageLoadPromise = BrowserTestUtils.waitForLocationChange(
    gBrowser,
    "https://example.com/ad/1"
  );
  await clickLinkInSubframe(tab, "#ad_link", "_top");
  await pageLoadPromise;

  assertSERPTelemetry([
    {
      engagements: [
        {
          action: SearchSERPTelemetryUtils.ACTIONS.CLICKED,
          target: SearchSERPTelemetryUtils.COMPONENTS.AD_LINK,
        },
      ],
      adImpressions: EXPECTED_AD_IMPRESSIONS,
    },
  ]);

  BrowserTestUtils.removeTab(tab);
});

add_task(async function test_click_ad_sitelink_in_subframe_in_new_tab() {
  resetTelemetry();
  let tab = await openSERPWithSubframe();

  let newTabPromise = BrowserTestUtils.waitForNewTab(
    gBrowser,
    "https://example.com/ad/3",
    true
  );
  await clickLinkInSubframe(tab, "#ad_sitelink", "_blank");
  let newTab = await newTabPromise;

  assertSERPTelemetry([
    {
      engagements: [
        {
          action: SearchSERPTelemetryUtils.ACTIONS.CLICKED,
          target: SearchSERPTelemetryUtils.COMPONENTS.AD_SITELINK,
        },
      ],
      adImpressions: EXPECTED_AD_IMPRESSIONS,
    },
  ]);

  BrowserTestUtils.removeTab(newTab);
  BrowserTestUtils.removeTab(tab);
});

add_task(async function test_components_split_across_two_subframes() {
  resetTelemetry();
  let tab = await openSERPWithSubframe(
    "searchTelemetryAd_with_two_sponsored_subframes_components.html",
    2
  );

  let impressions = Glean.serp.impression.testGetValue() ?? [];
  Assert.equal(impressions.length, 1, "Should record one SERP impression.");
  let impressionId = impressions[0].extra.impression_id;

  let adImpressions = (Glean.serp.adImpression.testGetValue() ?? [])
    .map(event => event.extra)
    .sort(
      (a, b) =>
        a.component.localeCompare(b.component) ||
        a.ads_loaded.localeCompare(b.ads_loaded)
    );
  Assert.deepEqual(
    adImpressions,
    [
      {
        impression_id: impressionId,
        component: SearchSERPTelemetryUtils.COMPONENTS.AD_LINK,
        ads_loaded: "1",
        ads_visible: "1",
        ads_hidden: "0",
      },
      {
        impression_id: impressionId,
        component: SearchSERPTelemetryUtils.COMPONENTS.AD_SITELINK,
        ads_loaded: "1",
        ads_visible: "1",
        ads_hidden: "0",
      },
      {
        impression_id: impressionId,
        component: SearchSERPTelemetryUtils.COMPONENTS.AD_SITELINK,
        ads_loaded: "1",
        ads_visible: "1",
        ads_hidden: "0",
      },
    ],
    "Each subframe should record its own ad impressions for the same SERP."
  );

  let pageLoadPromise = BrowserTestUtils.waitForLocationChange(
    gBrowser,
    "https://example.com/ad/5"
  );
  await clickLinkInSubframe(tab, "#ad_sitelink", "_top", 1);
  await pageLoadPromise;

  Assert.deepEqual(
    (Glean.serp.engagement.testGetValue() ?? []).map(event => event.extra),
    [
      {
        impression_id: impressionId,
        action: SearchSERPTelemetryUtils.ACTIONS.CLICKED,
        target: SearchSERPTelemetryUtils.COMPONENTS.AD_SITELINK,
      },
    ],
    "A click in the second subframe should be attributed to its component."
  );

  BrowserTestUtils.removeTab(tab);
});

function getUrlOnOrigin(origin, query = "") {
  return (
    getRootDirectory(gTestPath).replace("chrome://mochitests/content", origin) +
    SERP_PAGE +
    query
  );
}

/**
 * Loads a page embedding the sponsored subframe, waits for the subframe to ask
 * the parent which provider it belongs to, and checks that it wasn't
 * categorized.
 *
 * @param {string} url
 *   The url of the page embedding the sponsored subframe.
 * @returns {Promise<MozTabbrowserTab>}
 */
async function openPageAndAssertSubframeNotCategorized(url) {
  let spy = sinon.spy(SearchSERPTelemetry, "getProviderForSubframe");
  let tab = await BrowserTestUtils.openNewForegroundTab(gBrowser, url);
  await TestUtils.waitForCondition(
    () => spy.called,
    "Wait for the subframe to ask for its provider."
  );
  await waitForIdle();

  Assert.equal(
    spy.firstCall.returnValue,
    null,
    "Should not find a provider for the subframe."
  );
  Assert.equal(
    Glean.serp.adImpression.testGetValue(),
    null,
    "Should not record ad impressions for the subframe."
  );

  spy.restore();
  return tab;
}

add_task(async function test_subframe_on_unrelated_site() {
  resetTelemetry();
  let tab = await openPageAndAssertSubframeNotCategorized(
    getUrlOnOrigin("https://example.net")
  );

  Assert.equal(
    Glean.serp.impression.testGetValue(),
    null,
    "Should not record an impression for a site that isn't a SERP."
  );

  BrowserTestUtils.removeTab(tab);
});

add_task(async function test_subframe_on_serp_url_without_search_query() {
  resetTelemetry();
  let tab = await openPageAndAssertSubframeNotCategorized(
    getUrlOnOrigin("https://example.org")
  );
  BrowserTestUtils.removeTab(tab);
});

add_task(
  async function test_subframe_on_serp_of_provider_without_subframe_components() {
    resetTelemetry();
    let impressionPromise = waitForPageWithImpression();
    let tab = await openPageAndAssertSubframeNotCategorized(
      getUrlOnOrigin("https://www.example.com", "?s=test&abc=ff")
    );
    await impressionPromise;

    let impressions = Glean.serp.impression.testGetValue() ?? [];
    Assert.deepEqual(
      impressions.map(impression => impression.extra.provider),
      ["other"],
      "Should record an impression for the other provider's SERP."
    );

    BrowserTestUtils.removeTab(tab);
  }
);
