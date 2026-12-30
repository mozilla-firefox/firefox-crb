/* Any copyright is dedicated to the Public Domain.
   http://creativecommons.org/publicdomain/zero/1.0/ */

"use strict";

const DESTINATION = "https://example.org/document-builder.sjs?html=destination";
const REDIRECT =
  "example.com/browser/dom/performance/tests/redirect_tao.sjs?location=" +
  encodeURIComponent(DESTINATION);

async function getNavigationTiming(url, finalURL) {
  return BrowserTestUtils.withNewTab("about:blank", async browser => {
    const loaded = BrowserTestUtils.browserLoaded(browser, false, finalURL);
    BrowserTestUtils.startLoadingURIString(browser, url);
    await loaded;
    return SpecialPowers.spawn(browser, [], () => {
      const [entry] = content.performance.getEntriesByType("navigation");
      return {
        redirectCount: entry.redirectCount,
        redirectEnd: entry.redirectEnd,
      };
    });
  });
}

add_setup(async function () {
  await SpecialPowers.pushPrefEnv({
    set: [["dom.security.https_first", true]],
  });
});

add_task(async function test_upgraded_redirect_opts_in() {
  // eslint-disable-next-line @microsoft/sdl/no-insecure-url
  const timing = await getNavigationTiming(
    `http://${REDIRECT}&tao=*`,
    DESTINATION
  );
  Assert.greater(timing.redirectCount, 0, "redirectCount is exposed");
  Assert.greater(timing.redirectEnd, 0, "redirectEnd is exposed");
});

add_task(async function test_upgraded_redirect_does_not_opt_in() {
  // eslint-disable-next-line @microsoft/sdl/no-insecure-url
  const timing = await getNavigationTiming(`http://${REDIRECT}`, DESTINATION);
  is(timing.redirectCount, 0, "redirectCount is hidden");
  is(timing.redirectEnd, 0, "redirectEnd is hidden");
});

add_task(async function test_upgrade_only() {
  const timing = await getNavigationTiming(
    // eslint-disable-next-line @microsoft/sdl/no-insecure-url
    DESTINATION.replace("https:", "http:"),
    DESTINATION
  );
  is(timing.redirectCount, 0, "redirectCount is hidden");
  is(timing.redirectEnd, 0, "redirectEnd is hidden");
});
