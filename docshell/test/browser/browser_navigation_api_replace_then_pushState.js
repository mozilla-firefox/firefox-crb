/* Any copyright is dedicated to the Public Domain.
   http://creativecommons.org/publicdomain/zero/1.0/ */

"use strict";

const PATH = getRootDirectory(gTestPath).replace(
  "chrome://mochitests/content",
  "https://example.com"
);

// The old page calls history.pushState() during a replace load that gets a new
// docshell. The parent and content processes have to agree about the entries.
async function runTest(query, expectProcessSwitch) {
  await BrowserTestUtils.withNewTab(PATH + "dummy_page.html", async browser => {
    const oldId = browser.browsingContext.id;
    const oldPid = browser.browsingContext.currentWindowGlobal.osPid;
    const url = PATH + "file_navigation_api_slow_coop.sjs?" + query;
    const loaded = BrowserTestUtils.browserLoaded(browser, false, url);
    const keys = await SpecialPowers.spawn(browser, [url], newURL => {
      const { navigation, location, history } = content;
      const first = navigation.currentEntry.key;
      location.replace(newURL);
      history.pushState(null, "", "#pushed");
      return [first, navigation.currentEntry.key];
    });
    await loaded;

    isnot(browser.browsingContext.id, oldId, "New browsing context");
    is(
      browser.browsingContext.currentWindowGlobal.osPid != oldPid,
      expectProcessSwitch,
      "Process switch"
    );

    const parentKeys = () => {
      const { sessionHistory } = browser.browsingContext;
      return Array.from({ length: sessionHistory.count }, (_, i) =>
        sessionHistory.getEntryAtIndex(i).navigationKey.toString().slice(1, -1)
      );
    };
    Assert.deepEqual(parentKeys(), keys, "Keys in the parent process");

    await SpecialPowers.spawn(browser, [keys], async expectedKeys => {
      const { navigation, history } = content;
      const entryKeys = () => Array.from(navigation.entries(), e => e.key);
      Assert.deepEqual(entryKeys(), expectedKeys, "navigation.entries()");
      is(navigation.currentEntry.key, expectedKeys[1], "currentEntry");
      is(navigation.activation.entry, navigation.currentEntry, "activation");
      is(navigation.activation.from.key, expectedKeys[1], "activation.from");
      ok(navigation.activation.from.url.endsWith("#pushed"), "from.url");

      history.pushState(null, "", "#second");
      const popstate = ContentTaskUtils.waitForEvent(content, "popstate");
      history.back();
      await popstate;
      await ContentTaskUtils.waitForCondition(
        () => navigation.currentEntry.key === expectedKeys[1],
        "Goes back"
      );
      // This must not crash.
      history.replaceState(null, "", "#replaced");
      is(navigation.currentEntry.key, expectedKeys[1], "The key stays");
    });
  });
}

add_task(async function test_same_process() {
  await runTest("", false);
});

add_task(async function test_process_switch() {
  await runTest("coop", true);
});
