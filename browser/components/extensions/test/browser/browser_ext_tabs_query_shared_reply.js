/* Any copyright is dedicated to the Public Domain.
 * https://creativecommons.org/publicdomain/zero/1.0/ */

"use strict";

async function testIdenticalTabsQueryCalls() {
  let extension = ExtensionTestUtils.loadExtension({
    manifest: {
      permissions: ["tabs"],
    },

    async background() {
      let initial = await browser.tabs.query({});

      let results = await Promise.all([
        browser.tabs.query({}),
        browser.tabs.query({}),
        browser.tabs.query({}),
      ]);
      for (let result of results) {
        browser.test.assertEq(
          initial.length,
          result.length,
          "Identical calls return the same tabs"
        );
      }

      results[0][0].marker = "changed";
      browser.test.assertEq(
        undefined,
        results[1][0].marker,
        "Each call gets its own copy of the result"
      );

      let tab = await browser.tabs.create({ url: "about:blank" });
      let afterCreate = await browser.tabs.query({});
      browser.test.assertEq(
        initial.length + 1,
        afterCreate.length,
        "A query after tabs.create sees the new tab"
      );

      let active = await browser.tabs.query({
        active: true,
        lastFocusedWindow: true,
      });
      browser.test.assertEq(
        1,
        active.length,
        "A call with different arguments isn't answered with a shared reply"
      );

      await browser.tabs.remove(tab.id);
      let afterRemove = await browser.tabs.query({});
      browser.test.assertEq(
        initial.length,
        afterRemove.length,
        "A query after tabs.remove doesn't see the removed tab"
      );

      browser.test.notifyPass("tabs-query-shared-reply");
    },
  });

  await extension.startup();
  await extension.awaitFinish("tabs-query-shared-reply");
  await extension.unload();
}

add_task(async function test_identical_tabs_query_calls_shared() {
  await testIdenticalTabsQueryCalls();
});

add_task(async function test_identical_tabs_query_calls_not_shared() {
  await SpecialPowers.pushPrefEnv({
    set: [["extensions.webextensions.sharedReplyMaxAgeMs", 0]],
  });
  await testIdenticalTabsQueryCalls();
  await SpecialPowers.popPrefEnv();
});
