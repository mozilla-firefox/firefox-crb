"use strict";

const LOCATION =
  "https://example.com/browser/toolkit/components/telemetry/tests/browser/";
const CORS_LOCATION =
  "https://example.org/browser/toolkit/components/telemetry/tests/browser/";

/**
 * 'media.element_in_page_count' is a permanant metric, this test is used to
 * check if that metric can be accumulated correctly under different situations.
 */
add_task(async function start_tests() {
  // Clean all metrics first to prevent being interfered by former test.
  Services.fog.testResetFOG();

  await testMediaInPageScalar({
    description: "load a page with one media element",
    url: "file_media.html",
    expectedCount: 1,
  });
  await testMediaInPageScalar({
    description: "load a page with multiple media elements",
    url: "file_media.html",
    options: {
      createSecondMedia: true,
    },
    expectedCount: 1,
  });
  await testMediaInPageScalar({
    description: "load a page with media element created from iframe",
    url: "file_iframe.html",
    options: {
      iframeUrl: "file_media.html",
    },
    expectedCount: 1,
  });
  await testMediaInPageScalar({
    description: "load a page with media element created from CORS iframe",
    url: "file_iframe.html",
    options: {
      iframeUrl: "file_media.html",
      CORSIframe: true,
    },
    expectedCount: 1,
  });
  await testMediaInPageScalar({
    description: "run multiple tabs, all loading media page",
    url: "file_media.html",
    options: {
      tabNums: 2,
    },
    expectedCount: 2,
  });
});

async function testMediaInPageScalar({
  description,
  url,
  options,
  expectedCount,
} = {}) {
  info(`media metric should be undefined in the start`);
  is(
    Glean.media.elementInPageCount.testGetValue(),
    null,
    "has not recorded media metric yet"
  );

  info(`run test '${description}'`);
  url = LOCATION + url;
  await runMediaPage(url, options);

  info(`media metric should be increased to ${expectedCount}`);
  is(
    Glean.media.elementInPageCount.testGetValue(),
    expectedCount,
    "media metric count is correct"
  );
  Services.fog.testResetFOG();
  info("============= Next Testcase =============");
}

/**
 * The following are helper functions.
 */
async function runMediaPage(url, options = {}) {
  const tabNums = options.tabNums ? options.tabNums : 1;
  for (let idx = 0; idx < tabNums; idx++) {
    info(`open a tab loading media page`);
    const tab = await BrowserTestUtils.openNewForegroundTab(gBrowser, url);
    if (options.iframeUrl) {
      let iframeURL = options.CORSIframe ? CORS_LOCATION : LOCATION;
      iframeURL += options.iframeUrl;
      await loadPageForIframe(tab, iframeURL);
    }

    if (options.createSecondMedia) {
      info(`create second media in the page`);
      await createMedia(tab);
    }

    info(`remove tab`);
    await BrowserTestUtils.removeTab(tab);
    await BrowserUtils.promiseObserved("window-global-destroyed");
  }
}

function createMedia(tab) {
  return SpecialPowers.spawn(tab.linkedBrowser, [], _ => {
    const video = content.document.createElement("VIDEO");
    video.src = "gizmo.mp4";
    video.loop = true;
    content.document.body.appendChild(video);
  });
}

function loadPageForIframe(tab, url) {
  return SpecialPowers.spawn(tab.linkedBrowser, [url], async url => {
    const iframe = content.document.getElementById("iframe");
    iframe.src = url;
    await new Promise(r => (iframe.onload = r));
  });
}
