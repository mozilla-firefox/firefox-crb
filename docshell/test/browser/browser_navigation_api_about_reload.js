/* Any copyright is dedicated to the Public Domain.
   http://creativecommons.org/publicdomain/zero/1.0/ */

"use strict";

// Same-document entries of an about: page must stay in the Navigation API
// entry list after the document is re-created.
async function testEntriesSurviveReload(url) {
  await BrowserTestUtils.withNewTab(url, async browser => {
    await SpecialPowers.spawn(browser, [], () => {
      content.location.hash = "a";
    });

    let loaded = BrowserTestUtils.browserLoaded(browser);
    browser.reload();
    await loaded;

    await SpecialPowers.spawn(browser, [url], async aboutURL => {
      is(content.history.length, 2, "history.length after reload");
      is(content.navigation.entries().length, 2, "entries after reload");
      is(content.navigation.currentEntry.index, 1, "index after reload");

      let popped = new Promise(resolve =>
        content.addEventListener("popstate", resolve, { once: true })
      );
      content.history.back();
      await popped;

      is(content.location.href, aboutURL, "location after back");
      is(content.navigation.currentEntry.index, 0, "index after back");
      is(
        content.navigation.currentEntry.url,
        aboutURL,
        "currentEntry.url after back"
      );
    });
  });
}

// System principal.
add_task(async function test_system_about_page_entries_survive_reload() {
  await testEntriesSurviveReload("about:support");
});

// Content principal.
add_task(async function test_content_about_page_entries_survive_reload() {
  await testEntriesSurviveReload("about:robots");
});

// Reader View loads in the process of the page it shows, so entries for
// another site's page must not be exposed.
add_task(async function test_reader_entries_for_other_site_not_exposed() {
  const path = getRootDirectory(gTestPath).replace(
    "chrome://mochitests/content",
    ""
  );
  const readerURL = origin =>
    "about:reader?url=" + encodeURIComponent(origin + path + "dummy_page.html");

  await BrowserTestUtils.withNewTab(
    readerURL("https://example.com"),
    async browser => {
      let loaded = BrowserTestUtils.browserLoaded(browser);
      BrowserTestUtils.startLoadingURIString(
        browser,
        readerURL("https://example.org")
      );
      await loaded;

      await SpecialPowers.spawn(browser, [], () => {
        is(content.history.length, 2, "history.length");
        is(content.navigation.entries().length, 1, "entries");
      });
    }
  );
});
