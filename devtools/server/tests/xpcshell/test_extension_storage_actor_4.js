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

const {
  createMissingIndexedDBDirs,
  extensionScriptWithMessageListener,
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

/**
 * Test case: Bg page auto adds item(s). With storage panel open, reload extension.
 * - Load extension with background page that automatically adds a storage item on startup.
 * - Open the add-on storage panel.
 * - With the storage panel still open, reload the extension.
 * - The data in the storage panel should match the item(s) added by the reloaded
 *   extension.
 */
add_task(
  async function test_panel_live_reload_when_extension_auto_adds_items() {
    async function background() {
      await browser.storage.local.set({ a: { b: 123 }, c: { d: 456 } });
      // window is available in background scripts
      // eslint-disable-next-line no-undef
      browser.test.sendMessage("extension-origin", window.location.origin);
    }
    const EXTENSION_ID = "test_local_storage_live_reload@xpcshell.mozilla.org";
    let manifest = {
      version: "1.0",
      browser_specific_settings: {
        gecko: {
          id: EXTENSION_ID,
        },
      },
    };

    info("Loading and starting extension version 1.0");
    const extension = await startupExtension(
      getExtensionConfig({ manifest, background })
    );

    info("Waiting for message from test extension");
    const host = await extension.awaitMessage("extension-origin");

    info("Opening storage panel");
    const { commands, extensionStorage } = await openAddonStoragePanel(
      extension.id
    );

    manifest = {
      ...manifest,
      version: "2.0",
    };
    // "Reload" is most similar to an upgrade, as e.g. storage data is preserved
    info("Update to version 2.0");
    await extension.upgrade(
      getExtensionConfig({
        manifest,
        background,
      })
    );

    await extension.awaitMessage("extension-origin");

    const { data } = await extensionStorage.getStoreObjects(host, null, {
      sessionString,
    });
    Assert.deepEqual(
      data,
      [
        {
          uniqueKey: getExtensionStorageUniqueKey("local", "a"),
          area: "local",
          name: "a",
          value: { str: '{"b":123}' },
          isValueEditable: true,
        },
        {
          uniqueKey: getExtensionStorageUniqueKey("local", "c"),
          area: "local",
          name: "c",
          value: { str: '{"d":456}' },
          isValueEditable: true,
        },
      ],
      "Got the expected results on populated storage.local"
    );

    await shutdown(extension, commands);
  }
);

/**
 * Test case: Bg page adds one storage.local item and one storage.sync item.
 * - Load extension with background page that automatically adds two storage items on startup.
 * - Open the add-on storage panel.
 * - Assert that both items are shown in the panel.
 */
add_task(async function test_panel_data_includes_storage_sync_items() {
  // Using the storage.sync API requires a non-temporary extension ID, see Bug 1323228.
  const EXTENSION_ID =
    "test_panel_data_includes_storage_sync_items@xpcshell.mozilla.org";
  const manifest = {
    browser_specific_settings: {
      gecko: {
        id: EXTENSION_ID,
      },
    },
  };

  info("Loading and starting extension");
  const extension = await startupExtension(
    getExtensionConfig({
      manifest,
      background: extensionScriptWithMessageListener,
    })
  );

  info("Waiting for message from test extension");
  const host = await extension.awaitMessage("extension-origin");

  extension.sendMessage("storage-local-set", { a: { b: 123 } });
  await extension.awaitMessage("storage-local-set:done");
  extension.sendMessage("storage-sync-set", { c: { d: 456 } });
  await extension.awaitMessage("storage-sync-set:done");

  info("Opening storage panel");
  const { commands, extensionStorage } = await openAddonStoragePanel(
    extension.id
  );

  const { data } = await extensionStorage.getStoreObjects(host, null, {
    sessionString,
  });
  Assert.deepEqual(
    data,
    [
      {
        uniqueKey: getExtensionStorageUniqueKey("local", "a"),
        area: "local",
        name: "a",
        value: { str: '{"b":123}' },
        isValueEditable: true,
      },
      {
        uniqueKey: getExtensionStorageUniqueKey("sync", "c"),
        area: "sync",
        name: "c",
        value: { str: '{"d":456}' },
        isValueEditable: true,
      },
    ],
    "Got the expected results on populated extension storage"
  );

  await shutdown(extension, commands);
});

// This test verifies that Bug 1802929 fix doesn't regress.
add_task(async function test_live_update_with_no_extension_listener() {
  const EXTENSION_ID = "test_with_no_listeners@xpcshell.mozilla.org";
  let manifest = {
    version: "1.0",
    browser_specific_settings: {
      gecko: {
        id: EXTENSION_ID,
      },
    },
  };

  function background() {
    browser.test.onMessage.addListener(async (msg, ...args) => {
      if (msg !== "storage-local-api-call") {
        browser.test.fail(`Got unexpected test message: ${msg}`);
        return;
      }

      const [{ method, methodArgs }] = args;
      const res = await browser.storage.local[method](...methodArgs);
      browser.test.sendMessage(`${msg}:done`, res);
    });
  }

  const extension = await startupExtension(
    getExtensionConfig({ manifest, background })
  );

  const { target, extensionStorage } = await openAddonStoragePanel(
    extension.id
  );

  const { baseURI } = extension.extension;
  const host = `${baseURI.scheme}://${baseURI.host}`;

  let { data } = await extensionStorage.getStoreObjects(host);
  Assert.deepEqual(data, [], "Got the expected results on empty storage.local");

  async function testStorageLocalUpdate(storageValue) {
    info("Store extension data");
    await extension.sendMessage("storage-local-api-call", {
      method: "set",
      methodArgs: [{ storageKeyName: storageValue }],
    });
    await extension.awaitMessage("storage-local-api-call:done");

    info("Verify stored extension data");
    await extension.sendMessage("storage-local-api-call", {
      method: "get",
      methodArgs: [],
    });

    Assert.deepEqual(
      await extension.awaitMessage("storage-local-api-call:done"),
      { storageKeyName: storageValue },
      "Got the expected value from browser.storage.local.get"
    );

    await TestUtils.waitForCondition(async () => {
      const res = await extensionStorage.getStoreObjects(host);
      return res.data?.length > 0;
    }, "Wait for the extension storage panel updates");

    data = (await extensionStorage.getStoreObjects(host)).data;
    Assert.deepEqual(
      data,
      [
        {
          uniqueKey: getExtensionStorageUniqueKey("local", "storageKeyName"),
          area: "local",
          name: "storageKeyName",
          value: { str: `${storageValue}` },
          isValueEditable: true,
        },
      ],
      "Expected DevTools Storage panel data to have been updated"
    );
  }

  await testStorageLocalUpdate("aStorageValue 01");

  manifest = {
    ...manifest,
    version: "2.0",
  };
  // "Reload" is most similar to an upgrade, as e.g. storage data is preserved
  info("Update to version 2.0");
  await extension.upgrade(getExtensionConfig({ manifest, background }));

  await testStorageLocalUpdate("aStorageValue 02");

  await shutdown(extension, target);
});

// This test verifies that Bug 1994355 fix doesn't regress.
add_task(
  async function test_extension_onChanged_emitted_with_active_storage_panel() {
    function background() {
      const onChangedCalls = [];

      browser.test.onMessage.addListener(async (msg, ...args) => {
        switch (msg) {
          case "storage-local-add-listener":
            browser.storage.local.onChanged.addListener(changes => {
              browser.test.log(
                `Extension onChanged listener called with changes: ${JSON.stringify(changes)}`
              );
              onChangedCalls.push(changes);
            });
            browser.test.sendMessage("storage-local-add-listener:done");
            break;
          case "storage-local-set":
            await browser.storage.local.set({ testKey: args[0] });
            browser.test.sendMessage("storage-local-set:done");
            break;
          case "get-onChanged-calls":
            browser.test.sendMessage(
              "get-onChanged-calls:done",
              onChangedCalls
            );
            break;
          default:
            browser.test.fail(`Unexpected test message received: ${msg}`);
        }
      });

      browser.test.sendMessage("background-ready");
    }

    const extension = await startupExtension(
      getExtensionConfig({ background })
    );

    await extension.awaitMessage("background-ready");

    // Set the storage.local key to an js object to force the
    // value to be serialize into a StructureCloneHolder.
    const TEST_VALUE_INITIAL = { valueObjKey: "initialTestValue" };
    const TEST_VALUE_UPDATED = { valueObjKey: "newTestValue" };

    extension.sendMessage("storage-local-set", TEST_VALUE_INITIAL);
    await extension.awaitMessage("storage-local-set:done");

    const { commands, extensionStorage } = await openAddonStoragePanel(
      extension.id
    );

    const { baseURI } = extension.extension;
    const host = `${baseURI.scheme}://${baseURI.host}`;

    let { data } = await extensionStorage.getStoreObjects(host);
    Assert.deepEqual(
      data,
      [
        {
          uniqueKey: getExtensionStorageUniqueKey("local", "testKey"),
          area: "local",
          name: "testKey",
          value: { str: JSON.stringify(TEST_VALUE_INITIAL) },
          isValueEditable: true,
        },
      ],
      "Storage actor got the expected initial data"
    );

    extension.sendMessage("storage-local-add-listener");
    await extension.awaitMessage("storage-local-add-listener:done");

    extension.sendMessage("storage-local-set", TEST_VALUE_UPDATED);
    await extension.awaitMessage("storage-local-set:done");

    await TestUtils.waitForCondition(async () => {
      const res = await extensionStorage.getStoreObjects(host);
      return res.data?.length > 0;
    }, "Wait for extension storage panel to update");

    data = (await extensionStorage.getStoreObjects(host)).data;
    Assert.deepEqual(
      data,
      [
        {
          uniqueKey: getExtensionStorageUniqueKey("local", "testKey"),
          area: "local",
          name: "testKey",
          value: { str: JSON.stringify(TEST_VALUE_UPDATED) },
          isValueEditable: true,
        },
      ],
      "Storage actor received the change"
    );

    extension.sendMessage("get-onChanged-calls");
    const onChangedCalls = await extension.awaitMessage(
      "get-onChanged-calls:done"
    );

    Assert.deepEqual(
      onChangedCalls,
      [
        {
          testKey: {
            oldValue: TEST_VALUE_INITIAL,
            newValue: TEST_VALUE_UPDATED,
          },
        },
      ],
      "Extension onChanged listener was called for the expected changes"
    );

    await shutdown(extension, commands);
  }
);

// Regression test for bug 2045866: unloading an extension with an active
// listener on a parent-side (ProxyAPIImplementation) API should not emit a
// "closed conduit" error for the RemoveListener message sent from revoke().
add_task(async function test_no_conduit_error_on_listener_teardown() {
  const closedConduitErrors = [];
  const consoleObserver = {
    observe(msg) {
      if (/RemoveListener.*conduit.*already closed/.test(msg.message)) {
        closedConduitErrors.push(msg.message);
      }
    },
  };
  Services.console.registerListener(consoleObserver);

  const extension = ExtensionTestUtils.loadExtension({
    manifest: { permissions: ["storage"] },
    background() {
      // Register a listener for a parent-side API which goes through
      // ProxyAPIImplementation. We expect no log spam for a RemoveListener
      // message being sent over an already-closed conduit on teardown.
      browser.storage.local.onChanged.addListener(() => {});
      browser.test.sendMessage("ready");
    },
  });

  await extension.startup();
  await extension.awaitMessage("ready");
  await extension.unload();

  Services.console.unregisterListener(consoleObserver);
  Assert.equal(
    closedConduitErrors.length,
    0,
    "No 'closed conduit' error when unloading an extension with active listeners (bug 2045866)"
  );
});
