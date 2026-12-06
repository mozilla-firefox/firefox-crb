/* Any copyright is dedicated to the Public Domain.
 * https://creativecommons.org/publicdomain/zero/1.0/ */

"use strict";

const PAGE_1 = "https://example.com/";
const SERP_URL = "https://example.org/";
const PAGE_3 = "https://example.net/";

describe("Back after an assistant search", () => {
  let tab;

  beforeEach(async () => {
    // Wait for the page's network stop as well as its load: runSearch waits
    // for the next stop of the selected tab, and a late one from this load
    // would let it read the results page before it has loaded (bug 2044240).
    tab = await BrowserTestUtils.openNewForegroundTab({
      gBrowser,
      url: PAGE_1,
      waitForStateStop: true,
    });
  });

  afterEach(() => {
    if (tab) {
      BrowserTestUtils.removeTab(tab, { skipSessionStore: true });
    }
    tab = null;
  });

  it("marks the results entry as interacted", async () => {
    const browser = tab.linkedBrowser;

    await driveRunSearch(browser);

    const sh = browser.browsingContext.sessionHistory;
    const serp = sh.getEntryAtIndex(sh.index);
    Assert.equal(serp.URI.spec, SERP_URL, "Current entry should be the SERP");
    Assert.ok(
      serp.hasUserInteraction,
      "Assistant-initiated SERP entry should have hasUserInteraction set"
    );
  });

  it("lands on the results page instead of skipping past it", async () => {
    const browser = tab.linkedBrowser;
    await driveRunSearch(browser);
    const onPage3 = BrowserTestUtils.browserLoaded(browser, false, PAGE_3);
    BrowserTestUtils.startLoadingURIString(browser, PAGE_3);
    await onPage3;

    const onSerp = BrowserTestUtils.waitForLocationChange(gBrowser, SERP_URL);
    gBrowser.goBack(true);
    await onSerp;

    Assert.equal(
      browser.currentURI.spec,
      SERP_URL,
      "Back from PAGE_3 should land on the SERP rather than skip past it"
    );
  });
});

/**
 * @returns {object} The parts of a ChatConversation that runSearch uses
 */
function makeFakeConversation() {
  return {
    securityProperties: {
      setPrivateData() {},
      setUntrustedInput() {},
    },
    addSeenUrls() {},
  };
}

/**
 * Runs the search tool in the browser's tab, with the search itself replaced
 * by a load of SERP_URL.
 *
 * @param {MozBrowser} browser
 */
async function driveRunSearch(browser) {
  const sb = sinon.createSandbox();
  sb.stub(AIWindow, "performSearch").callsFake(async (_query, win) => {
    BrowserTestUtils.startLoadingURIString(
      win.gBrowser.selectedBrowser,
      SERP_URL
    );
  });
  try {
    await RunSearch.runSearch(
      { query: "test query" },
      browser.browsingContext,
      makeFakeConversation()
    );
  } finally {
    sb.restore();
  }
}
