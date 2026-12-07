const BASE = "https://example.com/browser/dom/tests/browser/";
const HINTED_URL = BASE + "page_scriptCache_early_hints.html";
const NOHINT_URL = BASE + "page_scriptCache_early_hints_nohint.html";
const SCRIPT_URL = BASE + "file_scriptCache_early_hints.js";

const { SpecialPowersForProcess } = ChromeUtils.importESModule(
  "resource://testing-common/SpecialPowersProcessActor.sys.mjs"
);

const scope = this;

function collectScriptEvents(browser) {
  const proc = browser.browsingContext.currentWindowGlobal.domProcess;
  const sp = new SpecialPowersForProcess(scope, proc);
  const events = sp.spawn([SCRIPT_URL], async scriptURL => {
    const events = [];
    const { promise, resolve } = Promise.withResolvers();
    const observer = function (subject, topic, data) {
      if (topic == "test-script-events-done") {
        resolve();
        return;
      }
      const [event, url] = data.split("\n");
      if (event.startsWith("event:load:") && url == "url:" + scriptURL) {
        events.push(event);
      }
    };
    Services.obs.addObserver(observer, "ScriptLoaderTest");
    Services.obs.addObserver(observer, "test-script-events-done");
    await promise;
    Services.obs.removeObserver(observer, "ScriptLoaderTest");
    Services.obs.removeObserver(observer, "test-script-events-done");
    return events;
  });
  return {
    ready: sp.spawn([], () => {}),
    async done() {
      await sp.spawn([], () => {
        Services.obs.notifyObservers(null, "test-script-events-done");
      });
      return events;
    },
  };
}

async function loadAndGetScriptEvents(browser, url) {
  const collector = collectScriptEvents(browser);
  await collector.ready;
  BrowserTestUtils.startLoadingURIString(browser, url);
  await BrowserTestUtils.browserLoaded(browser, false, url);
  await SpecialPowers.spawn(browser, [], () =>
    is(
      content.document.documentElement.getAttribute("data-loaded"),
      "1",
      "Script ran"
    )
  );
  return collector.done();
}

add_task(async function test_early_hint_script_cached_with_element_policy() {
  await SpecialPowers.pushPrefEnv({
    set: [
      ["dom.expose_test_interfaces", true],
      ["dom.script_loader.experimental.navigation_cache", true],
      ["network.early-hints.enabled", true],
      ["network.early-hints.from-document.enabled", false],
    ],
  });

  ChromeUtils.clearResourceCache();
  Services.cache2.clear();

  const tab = await BrowserTestUtils.openNewForegroundTab({
    gBrowser,
    url: BASE + "dummy.html",
  });
  const browser = tab.linkedBrowser;

  let events = await loadAndGetScriptEvents(browser, HINTED_URL);
  ok(
    !events.includes("event:load:memorycache"),
    "First load with an Early Hint fetches the script: " + events
  );

  events = await loadAndGetScriptEvents(browser, NOHINT_URL);
  ok(
    events.includes("event:load:memorycache"),
    "A page without the hint uses the script cached by the hinted page: " +
      events
  );

  events = await loadAndGetScriptEvents(browser, HINTED_URL);
  ok(
    events.includes("event:load:memorycache"),
    "A page with the hint uses the cached script: " + events
  );

  BrowserTestUtils.removeTab(tab);
  ChromeUtils.clearResourceCache();
  Services.cache2.clear();
});
