/* Any copyright is dedicated to the Public Domain.
   http://creativecommons.org/publicdomain/zero/1.0/ */

/* globals browser */

"use strict";

const { ExtensionTestUtils } = ChromeUtils.importESModule(
  "resource://testing-common/ExtensionXPCShellUtils.sys.mjs"
);

const { TestUtils } = ChromeUtils.importESModule(
  "resource://testing-common/TestUtils.sys.mjs"
);

const { ObjectUtils } = ChromeUtils.importESModule(
  "resource://gre/modules/ObjectUtils.sys.mjs"
);

const {
  createMissingIndexedDBDirs,
  extensionScriptWithMessageListener,
  ext_no_bg,
  getExtensionConfig,
  openAddonStoragePanel,
  shutdown,
  startupExtension,
} = require("resource://test/webextension-helpers.js");
const {
  SEPARATOR_GUID,
} = require("resource://devtools/server/actors/resources/storage/index.js");

const l10n = new Localization(["devtools/client/storage.ftl"], true);
const sessionString = l10n.formatValueSync("storage-expires-session");
const getExtensionStorageUniqueKey = (area, name) =>
  name + SEPARATOR_GUID + area;

// Ignore rejection related to the storage.onChanged listener being removed while the extension context is being closed.
const { PromiseTestUtils } = ChromeUtils.importESModule(
  "resource://testing-common/PromiseTestUtils.sys.mjs"
);
PromiseTestUtils.allowMatchingRejectionsGlobally(
  /Message manager disconnected/
);

const { createAppInfo, promiseStartupManager } = AddonTestUtils;

AddonTestUtils.init(this);
createAppInfo("xpcshell@tests.mozilla.org", "XPCShell", "1", "42");

ExtensionTestUtils.init(this);

add_setup(async function setup() {
  await promiseStartupManager();
  const dir = createMissingIndexedDBDirs();

  Assert.ok(
    dir.exists(),
    "Should have a 'storage/permanent' dir in the profile dir"
  );
});

add_task(async function test_extension_store_exists() {
  const extension = await startupExtension(getExtensionConfig());

  const { commands, extensionStorage } = await openAddonStoragePanel(
    extension.id
  );

  ok(extensionStorage, "Should have an extensionStorage store");

  await shutdown(extension, commands);
});

add_task(
  {
    // This test currently fails if the extension runs in the main process
    // like in Thunderbird (see bug 1575183 comment #15 for details).
    skip_if: () => !WebExtensionPolicy.useRemoteWebExtensions,
  },
  async function test_extension_origin_matches_debugger_target() {
    async function background() {
      // window is available in background scripts
      // eslint-disable-next-line no-undef
      browser.test.sendMessage("extension-origin", window.location.origin);
    }

    const extension = await startupExtension(
      getExtensionConfig({ background })
    );

    const { commands, extensionStorage } = await openAddonStoragePanel(
      extension.id
    );

    const { hosts } = extensionStorage;
    const expectedHost = await extension.awaitMessage("extension-origin");
    ok(
      expectedHost in hosts,
      "Should have the expected extension host in the extensionStorage store"
    );

    await shutdown(extension, commands);
  }
);

/**
 * Test case: Background page modifies items while storage panel is open.
 * - Load extension with background page.
 * - Open the add-on debugger storage panel.
 * - With the panel still open, from the extension background page:
 *   - Bulk add storage items
 *   - Edit the values of some of the storage items
 *   - Remove some storage items
 *   - Clear all storage items
 * - For each modification, the storage data in the panel should match the
 *   changes made by the extension.
 */
add_task(async function test_panel_live_updates_for_storage_local_changes() {
  const extension = await startupExtension(
    getExtensionConfig({ background: extensionScriptWithMessageListener })
  );

  const { commands, extensionStorage } = await openAddonStoragePanel(
    extension.id
  );

  const host = await extension.awaitMessage("extension-origin");

  let { data } = await extensionStorage.getStoreObjects(host);
  Assert.deepEqual(data, [], "Got the expected results on empty storage.local");

  info("Waiting for extension to bulk add 50 items to storage local");
  const bulkStorageItems = {};
  // limited by MAX_STORE_OBJECT_COUNT in devtools/server/actors/resources/storage/index.js
  const numItems = 2;
  for (let i = 1; i <= numItems; i++) {
    bulkStorageItems[i] = i;
  }

  // fireOnChanged avoids the race condition where the extension
  // modifies storage then immediately tries to access storage before
  // the storage actor has finished updating.
  extension.sendMessage("storage-local-fireOnChanged");
  extension.sendMessage("storage-local-set", {
    ...bulkStorageItems,
    a: 123,
    b: [4, 5],
    c: { d: 678 },
    d: true,
    e: "hi",
    f: null,
  });
  await extension.awaitMessage("storage-local-set:done");
  await extension.awaitMessage("storage-local-onChanged");

  info(
    "Confirming items added by extension match items in extensionStorage store"
  );
  const bulkStorageObjects = [];
  for (const [name, value] of Object.entries(bulkStorageItems)) {
    bulkStorageObjects.push({
      uniqueKey: getExtensionStorageUniqueKey("local", name),
      area: "local",
      name,
      value: { str: String(value) },
      isValueEditable: true,
    });
  }
  data = (await extensionStorage.getStoreObjects(host, null, { sessionString }))
    .data;
  Assert.deepEqual(
    data,
    [
      ...bulkStorageObjects,
      {
        uniqueKey: getExtensionStorageUniqueKey("local", "a"),
        area: "local",
        name: "a",
        value: { str: "123" },
        isValueEditable: true,
      },
      {
        uniqueKey: getExtensionStorageUniqueKey("local", "b"),
        area: "local",
        name: "b",
        value: { str: "[4,5]" },
        isValueEditable: true,
      },
      {
        uniqueKey: getExtensionStorageUniqueKey("local", "c"),
        area: "local",
        name: "c",
        value: { str: '{"d":678}' },
        isValueEditable: true,
      },
      {
        uniqueKey: getExtensionStorageUniqueKey("local", "d"),
        area: "local",
        name: "d",
        value: { str: "true" },
        isValueEditable: true,
      },
      {
        uniqueKey: getExtensionStorageUniqueKey("local", "e"),
        area: "local",
        name: "e",
        value: { str: "hi" },
        isValueEditable: true,
      },
      {
        uniqueKey: getExtensionStorageUniqueKey("local", "f"),
        area: "local",
        name: "f",
        value: { str: "null" },
        isValueEditable: true,
      },
    ],
    "Got the expected results on populated storage.local"
  );

  info("Waiting for extension to edit a few storage item values");
  extension.sendMessage("storage-local-fireOnChanged");
  extension.sendMessage("storage-local-set", {
    a: ["c", "d"],
    b: 456,
    c: false,
  });
  await extension.awaitMessage("storage-local-set:done");
  await extension.awaitMessage("storage-local-onChanged");

  info(
    "Confirming items edited by extension match items in extensionStorage store"
  );
  data = (await extensionStorage.getStoreObjects(host, null, { sessionString }))
    .data;
  Assert.deepEqual(
    data,
    [
      ...bulkStorageObjects,
      {
        uniqueKey: getExtensionStorageUniqueKey("local", "a"),
        area: "local",
        name: "a",
        value: { str: '["c","d"]' },
        isValueEditable: true,
      },
      {
        uniqueKey: getExtensionStorageUniqueKey("local", "b"),
        area: "local",
        name: "b",
        value: { str: "456" },
        isValueEditable: true,
      },
      {
        uniqueKey: getExtensionStorageUniqueKey("local", "c"),
        area: "local",
        name: "c",
        value: { str: "false" },
        isValueEditable: true,
      },
      {
        uniqueKey: getExtensionStorageUniqueKey("local", "d"),
        area: "local",
        name: "d",
        value: { str: "true" },
        isValueEditable: true,
      },
      {
        uniqueKey: getExtensionStorageUniqueKey("local", "e"),
        area: "local",
        name: "e",
        value: { str: "hi" },
        isValueEditable: true,
      },
      {
        uniqueKey: getExtensionStorageUniqueKey("local", "f"),
        area: "local",
        name: "f",
        value: { str: "null" },
        isValueEditable: true,
      },
    ],
    "Got the expected results on populated storage.local"
  );

  info("Waiting for extension to remove a few storage item values");
  extension.sendMessage("storage-local-fireOnChanged");
  extension.sendMessage("storage-local-remove", ["d", "e", "f"]);
  await extension.awaitMessage("storage-local-remove:done");
  await extension.awaitMessage("storage-local-onChanged");

  info(
    "Confirming items removed by extension were removed in extensionStorage store"
  );
  data = (await extensionStorage.getStoreObjects(host, null, { sessionString }))
    .data;
  Assert.deepEqual(
    data,
    [
      ...bulkStorageObjects,
      {
        uniqueKey: getExtensionStorageUniqueKey("local", "a"),
        area: "local",
        name: "a",
        value: { str: '["c","d"]' },
        isValueEditable: true,
      },
      {
        uniqueKey: getExtensionStorageUniqueKey("local", "b"),
        area: "local",
        name: "b",
        value: { str: "456" },
        isValueEditable: true,
      },
      {
        uniqueKey: getExtensionStorageUniqueKey("local", "c"),
        area: "local",
        name: "c",
        value: { str: "false" },
        isValueEditable: true,
      },
    ],
    "Got the expected results on populated storage.local"
  );

  info("Waiting for extension to remove all remaining storage items");
  extension.sendMessage("storage-local-fireOnChanged");
  extension.sendMessage("storage-local-clear");
  await extension.awaitMessage("storage-local-clear:done");
  await extension.awaitMessage("storage-local-onChanged");

  info("Confirming extensionStorage store was cleared");
  data = (await extensionStorage.getStoreObjects(host)).data;
  Assert.deepEqual(
    data,
    [],
    "Got the expected results on populated storage.local"
  );

  await shutdown(extension, commands);
});

add_task(async function test_panel_live_updates_for_storage_sync_changes() {
  const extension = await startupExtension(
    getExtensionConfig({
      background: extensionScriptWithMessageListener,
      // storage.sync API requires the Add-on ID.
      manifest: {
        browser_specific_settings: {
          gecko: { id: "panel-live-updates-for-storage-sync@xpcshell" },
        },
      },
    })
  );

  const host = await extension.awaitMessage("extension-origin");
  const { commands, extensionStorage } = await openAddonStoragePanel(
    extension.id
  );

  const getExpectedItem = (name, value) => ({
    uniqueKey: getExtensionStorageUniqueKey("sync", name),
    area: "sync",
    name,
    value: { str: value },
    isValueEditable: true,
  });
  const getData = async () =>
    (await extensionStorage.getStoreObjects(host, null, { sessionString }))
      .data;
  const waitForData = expected =>
    TestUtils.waitForCondition(
      async () => ObjectUtils.deepEqual(await getData(), expected),
      "Wait for the extension storage panel to update"
    );

  let expected = [];
  Assert.deepEqual(await getData(), expected, "Got empty storage.sync");

  extension.sendMessage("storage-sync-set", { a: "valueA", b: "valueB" });
  await extension.awaitMessage("storage-sync-set:done");
  expected = [getExpectedItem("a", "valueA"), getExpectedItem("b", "valueB")];
  await waitForData(expected);

  extension.sendMessage("storage-sync-set", { a: "updatedValueA" });
  await extension.awaitMessage("storage-sync-set:done");
  expected = [
    getExpectedItem("a", "updatedValueA"),
    getExpectedItem("b", "valueB"),
  ];
  await waitForData(expected);

  extension.sendMessage("storage-sync-remove", "b");
  await extension.awaitMessage("storage-sync-remove:done");
  expected = [getExpectedItem("a", "updatedValueA")];
  await waitForData(expected);

  extension.sendMessage("storage-sync-clear");
  await extension.awaitMessage("storage-sync-clear:done");
  expected = [];
  await waitForData(expected);

  await shutdown(extension, commands);
});

/**
 * Test case: No bg page. Transient page adds item before storage panel opened.
 * - Load extension with no background page.
 * - Open an extension page in a tab that adds a local storage item.
 * - With the extension page still open, open the add-on storage panel.
 * - The data in the storage panel should match the items added by the extension.
 */
add_task(
  async function test_panel_data_matches_extension_with_transient_page_open() {
    const extension = await startupExtension(
      getExtensionConfig({ files: ext_no_bg.files })
    );

    const url = extension.extension.baseURI.resolve(
      "extension_page_in_tab.html"
    );
    const contentPage = await ExtensionTestUtils.loadContentPage(url, {
      extension,
    });

    const host = await extension.awaitMessage("extension-origin");

    extension.sendMessage("storage-local-set", { a: 123 });
    await extension.awaitMessage("storage-local-set:done");

    const { commands, extensionStorage } = await openAddonStoragePanel(
      extension.id
    );

    const { data } = await extensionStorage.getStoreObjects(host);
    Assert.deepEqual(
      data,
      [
        {
          uniqueKey: getExtensionStorageUniqueKey("local", "a"),
          area: "local",
          name: "a",
          value: { str: "123" },
          isValueEditable: true,
        },
      ],
      "Got the expected results on populated storage.local"
    );

    await contentPage.close();
    await shutdown(extension, commands);
  }
);
