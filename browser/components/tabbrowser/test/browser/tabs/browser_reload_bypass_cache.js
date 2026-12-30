/* Any copyright is dedicated to the Public Domain.
 * https://creativecommons.org/publicdomain/zero/1.0/ */

const FIXTURE_URL =
  getRootDirectory(gTestPath).replace(
    "chrome://mochitests/content",
    "https://example.com"
  ) + "file_reload_bypass_cache.sjs";

describe("The hard reload keyboard shortcut", () => {
  let tab;
  let url;

  beforeEach(async () => {
    // Each run needs its own cache entry.
    const cacheKey = encodeURIComponent(
      Services.uuid.generateUUID().toString()
    );
    url = `${FIXTURE_URL}?${cacheKey}`;
    tab = await BrowserTestUtils.openNewForegroundTab(gBrowser, url);
  });

  afterEach(async () => {
    if (tab) {
      await BrowserTestUtils.removeTab(tab);
      tab = null;
    }
  });

  function readResponse(browser) {
    return SpecialPowers.spawn(browser, [], () =>
      JSON.parse(content.document.body.textContent)
    );
  }

  it("bypasses the cached response and sends no-cache headers", async () => {
    const browser = tab.linkedBrowser;
    const initial = await readResponse(browser);

    // An ordinary reload proves that the response was stored and has a
    // validator. Otherwise a missing If-None-Match could pass on a cold cache.
    await BrowserTestUtils.reloadTab(tab);
    Assert.equal(
      (await readResponse(browser)).ifNoneMatch,
      initial.etag,
      "An ordinary reload revalidates the cached response"
    );

    const hardReloaded = BrowserTestUtils.browserLoaded(browser, {
      wantLoad: url,
    });
    EventUtils.synthesizeKey("R", { accelKey: true, shiftKey: true });
    await hardReloaded;

    const response = await readResponse(browser);
    Assert.equal(response.ifNoneMatch, null, "Hard reload skips the validator");
    Assert.ok(response.pragma?.includes("no-cache"), "Pragma contains no-cache");
    Assert.ok(
      response.cacheControl?.includes("no-cache"),
      "Cache-Control contains no-cache"
    );
  });
});
