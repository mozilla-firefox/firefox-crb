"use strict";

const TEST_PAGE_URL = `${TEST_ROOT}ignore_script_async_test.html`;

add_setup(async function () {
  await SpecialPowers.pushPrefEnv({
    set: [["extensions.background.idle.timeout", 300_000]],
  });
});

let gNextKey = 0;

async function loadAndCheck(config, expected) {
  if (config) {
    await WebCompatExtension.updateInterventions([config]);
  }

  const tab = await BrowserTestUtils.openNewForegroundTab({
    gBrowser,
    opening: `${TEST_PAGE_URL}?key=${gNextKey++}`,
    waitForLoad: true,
  });

  let result;
  try {
    result = await SpecialPowers.spawn(
      tab.linkedBrowser,
      [expected.logged],
      async logged => {
        await ContentTaskUtils.waitForCondition(
          () => content.wrappedJSObject.order.length == 2,
          "Both scripts ran"
        );
        if (logged) {
          const storage = Cc["@mozilla.org/consoleAPI-storage;1"].getService(
            Ci.nsIConsoleAPIStorage
          );
          const { innerWindowID } = content.windowGlobalChild;
          await ContentTaskUtils.waitForCondition(
            () =>
              storage
                .getEvents(innerWindowID)
                .some(e => e.arguments?.[0]?.includes?.(logged)),
            "Console message was logged"
          );
        }
        return {
          order: Array.from(content.wrappedJSObject.order),
          flag: content.document.ignoreScriptAsync,
          pageSeesFlag: "ignoreScriptAsync" in content.wrappedJSObject.document,
        };
      }
    );
  } finally {
    await BrowserTestUtils.removeTab(tab);
    if (config) {
      await WebCompatExtension.disableInterventions([config.id]);
    }
  }

  Assert.deepEqual(result.order, expected.order, "Scripts ran in order");
  is(result.flag, expected.flag, "ignoreScriptAsync has the expected value");
  ok(!result.pageSeesFlag, "Page does not see ignoreScriptAsync");
}

function makeConfig(id, script, isolated) {
  return {
    id,
    label: id,
    bugs: { [id]: { matches: ["*://example.com/*"] } },
    interventions: [
      {
        platforms: ["all"],
        content_scripts: { isolated, js: [script] },
      },
    ],
  };
}

add_task(async function test_no_intervention() {
  await loadAndCheck(null, { order: ["fast", "held"], flag: false });
});

add_task(async function test_isolated() {
  await loadAndCheck(makeConfig("test1", "ignore_script_async.js", true), {
    order: ["held", "fast"],
    flag: true,
    logged: "script async is being altered",
  });
});

add_task(async function test_isolated_until_load() {
  await loadAndCheck(
    makeConfig("test2", "ignore_script_async_until_load.js", true),
    {
      order: ["held", "fast"],
      flag: false,
      logged: "script async during load is being altered",
    }
  );
});

add_task(async function test_main_world() {
  await loadAndCheck(makeConfig("test3", "ignore_script_async.js", false), {
    order: ["fast", "held"],
    flag: false,
  });
});
