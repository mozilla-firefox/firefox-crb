/* Any copyright is dedicated to the Public Domain.
   https://creativecommons.org/publicdomain/zero/1.0/ */

"use strict";

const { HistoryDateRegistry } = ChromeUtils.importESModule(
  "moz-src:///browser/components/places/history/HistoryDateRegistry.sys.mjs"
);
const { HistorySiteRegistry } = ChromeUtils.importESModule(
  "moz-src:///browser/components/places/history/HistorySiteRegistry.sys.mjs"
);

const TEST_URL = "http://mochi.test:8888/";

registerCleanupFunction(() => PlacesUtils.history.clear());

add_task(async function test_title_change_updates_containers() {
  for (const RegistryType of [HistoryDateRegistry, HistorySiteRegistry]) {
    await PlacesUtils.history.clear();
    await BrowserTestUtils.withNewTab(TEST_URL, async browser => {
      await TestUtils.waitForCondition(
        () => PlacesUtils.history.fetch(TEST_URL),
        "Visit is present in history."
      );
      let registryUpdated;
      const registry = await RegistryType.create({
        onUpdate: () => registryUpdated?.resolve(),
      });

      try {
        const [container] = registry.containers;
        Assert.ok(
          container,
          "Registry has the container to hold the new visit."
        );
        await container.load();
        Assert.equal(
          container.children.length,
          1,
          "Container holds the new visit."
        );

        const title = `Updated title: ${RegistryType.name}`;
        registryUpdated = Promise.withResolvers();
        await SpecialPowers.spawn(browser, [title], newTitle => {
          content.document.title = newTitle;
        });
        await registryUpdated.promise;
        Assert.equal(
          container.children[0].title,
          title,
          "Title is updated in the container."
        );
      } finally {
        registry.destroy();
      }
    });
  }
});
