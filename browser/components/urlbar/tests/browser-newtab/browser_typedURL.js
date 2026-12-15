/* Any copyright is dedicated to the Public Domain.
 * http://creativecommons.org/publicdomain/zero/1.0/ */

// The newtab address bar handles typed URLs like the address bar: it loads one
// directly without fetching a heuristic result first, and a schemeless value
// does not get the http:// the heuristic result added.

"use strict";

const { UrlbarParent } = ChromeUtils.importESModule(
  "moz-src:///browser/components/urlbar/actors/UrlbarParent.sys.mjs"
);

add_setup(useEngineWithoutSuggestions);

add_task(async function typedURLLoadsDirectly() {
  const TEST_URL = "https://example.com/";
  let tab = await NewtabSearchbarTestUtils.openNewTabPage();
  let browser = tab.linkedBrowser;

  // Set the value without querying, so the bar has no result for it.
  await NewtabSearchbarTestUtils.spawn(browser, [TEST_URL], async url => {
    let urlbar = NewtabSearchbarContentTestUtils.getUrlbar(content);
    urlbar.focus();
    urlbar.value = url;
  });

  let sandbox = sinon.createSandbox();
  let receiveMessageSpy = sandbox.spy(UrlbarParent.prototype, "receiveMessage");
  let loaded = BrowserTestUtils.browserLoaded(browser, false, TEST_URL);
  await BrowserTestUtils.synthesizeKey("KEY_Enter", {}, browser);
  await loaded;

  let messageNames = receiveMessageSpy.getCalls().map(c => c.args[0].name);
  Assert.ok(messageNames.includes("LoadURL"), "The URL was loaded");
  Assert.ok(
    !messageNames.includes("ResolveFallbackNavigation"),
    "No heuristic result was fetched first"
  );

  sandbox.restore();
  BrowserTestUtils.removeTab(tab);
});

add_task(async function schemelessHeuristicIsNotGivenHttp() {
  let tab = await NewtabSearchbarTestUtils.openNewTabPage();
  let browser = tab.linkedBrowser;

  await NewtabSearchbarTestUtils.promiseAutocompleteResultPopup({
    browser,
    value: "example.com",
  });
  let { result } = await NewtabSearchbarTestUtils.getDetailsOfResultAt(
    browser,
    0
  );
  Assert.ok(result.heuristic, "The first result is the heuristic");
  Assert.equal(
    result.payload.url,
    // eslint-disable-next-line sdl/no-insecure-url
    "http://example.com/",
    "The heuristic result added http://"
  );

  // Open it in a new tab, so the bar keeps the value the pick set.
  let opened = BrowserTestUtils.waitForNewTab(gBrowser, null, false);
  await BrowserTestUtils.synthesizeKey("KEY_Enter", { altKey: true }, browser);
  let newTab = await opened;

  let { value } = await NewtabSearchbarTestUtils.getState(browser);
  Assert.equal(value, "example.com/", "The bar did not show http://");

  BrowserTestUtils.removeTab(newTab);
  BrowserTestUtils.removeTab(tab);
});
