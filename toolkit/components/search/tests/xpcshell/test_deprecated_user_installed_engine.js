/* Any copyright is dedicated to the Public Domain.
   http://creativecommons.org/publicdomain/zero/1.0/ */

/**
 * Tests that deprecated config engines that are installed by the user are
 * installed as user search engines.
 */

"use strict";

ChromeUtils.defineESModuleGetters(this, {
  UserInstalledConfigEngine:
    "moz-src:///toolkit/components/search/ConfigSearchEngine.sys.mjs",
  UserSearchEngine:
    "moz-src:///toolkit/components/search/UserSearchEngine.sys.mjs",
});

const ENGINE_NAME = "Additional Engine";

function createConfig(deprecated) {
  return [
    { identifier: "appDefault" },
    {
      identifier: "additional",
      base: {
        name: ENGINE_NAME,
        deprecated,
        urls: {
          search: {
            base: "https://example.net/search",
            params: [{ name: "foo", value: "bar" }],
            searchTermParamName: "q",
          },
        },
      },
      variants: [{ environment: { regions: ["de"] } }],
    },
  ];
}

add_setup(async function () {
  SearchTestUtils.setRemoteSettingsConfig(createConfig(false));
  await SearchService.init();
});

async function restartSearchService(config) {
  await promiseAfterSettings();
  SearchService.reset();
  SearchTestUtils.setRemoteSettingsConfig(config);
  await SearchService.init();
}

add_task(async function test_find_by_host_not_deprecated() {
  let engine =
    await SearchService.findContextualSearchEngineByHost("example.net");
  Assert.ok(
    engine instanceof UserInstalledConfigEngine,
    "Should have returned a user installed config engine"
  );
});

add_task(async function test_find_by_host_deprecated() {
  await SearchTestUtils.updateRemoteSettingsConfig(createConfig(true));

  let engine =
    await SearchService.findContextualSearchEngineByHost("example.net");
  Assert.ok(
    engine instanceof UserSearchEngine,
    "Should have returned a user search engine for a deprecated engine"
  );
  Assert.equal(engine.name, ENGINE_NAME, "Should have the same name");
  Assert.equal(
    engine.getSubmission("test").uri.spec,
    "https://example.net/search?foo=bar&q=test",
    "Should have the same search URL"
  );

  await SearchService.addSearchEngine(engine);
  await restartSearchService(createConfig(true));

  Assert.ok(
    SearchService.getEngineByName(ENGINE_NAME) instanceof UserSearchEngine,
    "Should have kept the user search engine after restart"
  );
});
