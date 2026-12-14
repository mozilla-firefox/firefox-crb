/* Any copyright is dedicated to the Public Domain.
   http://creativecommons.org/publicdomain/zero/1.0/ */

"use strict";

const { ExtensionTestUtils } = ChromeUtils.importESModule(
  "resource://testing-common/ExtensionXPCShellUtils.sys.mjs"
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

const LEAVE_UUID_PREF = "extensions.webextensions.keepUuidOnUninstall";
const LEAVE_STORAGE_PREF = "extensions.webextensions.keepStorageOnUninstall";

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

add_task(async function test_remove_all_clears_local_and_sync() {
  const extension = await startupExtension(
    getExtensionConfig({
      background: extensionScriptWithMessageListener,
      // storage.sync API requires the Add-on ID.
      manifest: {
        browser_specific_settings: {
          gecko: { id: "extension-storage-remove-all@test" },
        },
      },
    })
  );
  const host = await extension.awaitMessage("extension-origin");

  extension.sendMessage("storage-local-set", { localItem: "localValue" });
  await extension.awaitMessage("storage-local-set:done");
  extension.sendMessage("storage-sync-set", { syncItem: "syncValue" });
  await extension.awaitMessage("storage-sync-set:done");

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
        uniqueKey: getExtensionStorageUniqueKey("local", "localItem"),
        area: "local",
        name: "localItem",
        value: { str: "localValue" },
        isValueEditable: true,
      },
      {
        uniqueKey: getExtensionStorageUniqueKey("sync", "syncItem"),
        area: "sync",
        name: "syncItem",
        value: { str: "syncValue" },
        isValueEditable: true,
      },
    ],
    "Both storage.local and storage.sync items are present before removing all"
  );

  info("Removing all items should clear both storage.local and storage.sync");
  await extensionStorage.removeAll(host);

  extension.sendMessage("storage-local-get", null);
  Assert.deepEqual(
    await extension.awaitMessage("storage-local-get:done"),
    {},
    "The storage.local items were removed from the extension"
  );
  extension.sendMessage("storage-sync-get", null);
  Assert.deepEqual(
    await extension.awaitMessage("storage-sync-get:done"),
    {},
    "The storage.sync items were removed from the extension"
  );

  await shutdown(extension, commands);
});

add_task(async function test_local_and_sync_items_with_same_name() {
  const extension = await startupExtension(
    getExtensionConfig({
      background: extensionScriptWithMessageListener,
      // storage.sync API requires the Add-on ID.
      manifest: {
        browser_specific_settings: {
          gecko: { id: "extension-storage-sync@test" },
        },
      },
    })
  );
  const host = await extension.awaitMessage("extension-origin");

  extension.sendMessage("storage-local-set", { sameName: "localValue" });
  await extension.awaitMessage("storage-local-set:done");
  extension.sendMessage("storage-sync-set", { sameName: "syncValue" });
  await extension.awaitMessage("storage-sync-set:done");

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
        uniqueKey: getExtensionStorageUniqueKey("local", "sameName"),
        area: "local",
        name: "sameName",
        value: { str: "localValue" },
        isValueEditable: true,
      },
      {
        uniqueKey: getExtensionStorageUniqueKey("sync", "sameName"),
        area: "sync",
        name: "sameName",
        value: { str: "syncValue" },
        isValueEditable: true,
      },
    ],
    "Got items with the same name from storage.local and storage.sync"
  );

  info("Editing the storage.local item should not affect the storage.sync one");
  await extensionStorage.editItem({
    host,
    field: "value",
    items: {
      uniqueKey: getExtensionStorageUniqueKey("local", "sameName"),
      name: "sameName",
      value: "editedLocalValue",
    },
  });
  extension.sendMessage("storage-local-get", "sameName");
  Assert.deepEqual(
    await extension.awaitMessage("storage-local-get:done"),
    { sameName: "editedLocalValue" },
    "The storage.local item was edited in the extension"
  );
  extension.sendMessage("storage-sync-get", "sameName");
  Assert.deepEqual(
    await extension.awaitMessage("storage-sync-get:done"),
    { sameName: "syncValue" },
    "The storage.sync item was left untouched in the extension"
  );

  info(
    "Removing the storage.sync item should not affect the storage.local one"
  );
  await extensionStorage.removeItem(
    host,
    getExtensionStorageUniqueKey("sync", "sameName")
  );
  extension.sendMessage("storage-sync-get", "sameName");
  Assert.deepEqual(
    await extension.awaitMessage("storage-sync-get:done"),
    {},
    "The storage.sync item was removed from the extension"
  );
  extension.sendMessage("storage-local-get", "sameName");
  Assert.deepEqual(
    await extension.awaitMessage("storage-local-get:done"),
    { sameName: "editedLocalValue" },
    "The storage.local item was left untouched in the extension"
  );

  await shutdown(extension, commands);
});

/**
 * Test case: Storage panel shows extension storage data added prior to extension startup
 * - Load extension that adds a storage item
 * - Uninstall the extension
 * - Reinstall the extension
 * - Open the add-on storage panel.
 * - The data in the storage panel should match the data added the first time the extension
 *   was installed
 * Related test case: Storage panel shows extension storage data when an extension that has
 * already migrated to the IndexedDB storage backend prior to extension startup adds
 * another storage item.
 * - (Building from previous steps)
 * - The reinstalled extension adds a storage item
 * - The data in the storage panel should live update with both items: the item added from
 *   the first and the item added from the reinstall.
 */
add_task(
  async function test_panel_data_matches_data_added_prior_to_ext_startup() {
    // The pref to leave the addonid->uuid mapping around after uninstall so that we can
    // re-attach to the same storage
    Services.prefs.setBoolPref(LEAVE_UUID_PREF, true);

    // The pref to prevent cleaning up storage on uninstall
    Services.prefs.setBoolPref(LEAVE_STORAGE_PREF, true);

    let extension = await startupExtension(
      getExtensionConfig({ background: extensionScriptWithMessageListener })
    );

    const host = await extension.awaitMessage("extension-origin");

    extension.sendMessage("storage-local-set", { a: 123 });
    await extension.awaitMessage("storage-local-set:done");

    await shutdown(extension);

    // Reinstall the same extension
    extension = await startupExtension(
      getExtensionConfig({ background: extensionScriptWithMessageListener })
    );

    await extension.awaitMessage("extension-origin");

    const { commands, extensionStorage } = await openAddonStoragePanel(
      extension.id
    );

    let { data } = await extensionStorage.getStoreObjects(host);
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

    // Related test case
    extension.sendMessage("storage-local-fireOnChanged");
    extension.sendMessage("storage-local-set", { b: 456 });
    await extension.awaitMessage("storage-local-set:done");
    await extension.awaitMessage("storage-local-onChanged");

    data = (
      await extensionStorage.getStoreObjects(host, null, { sessionString })
    ).data;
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
        {
          uniqueKey: getExtensionStorageUniqueKey("local", "b"),
          area: "local",
          name: "b",
          value: { str: "456" },
          isValueEditable: true,
        },
      ],
      "Got the expected results on populated storage.local"
    );

    Services.prefs.setBoolPref(LEAVE_STORAGE_PREF, false);
    Services.prefs.setBoolPref(LEAVE_UUID_PREF, false);

    await shutdown(extension, commands);
  }
);

add_task(
  function cleanup_for_test_panel_data_matches_data_added_prior_to_ext_startup() {
    Services.prefs.clearUserPref(LEAVE_UUID_PREF);
    Services.prefs.clearUserPref(LEAVE_STORAGE_PREF);
  }
);

/**
 * Test case: Transient page adds an item to storage. With storage panel open,
 * reload extension.
 * - Load extension with no background page.
 * - Open transient page that adds a storage item on message.
 * - Open the add-on storage panel.
 * - With the storage panel still open, reload the extension.
 * - The data in the storage panel should match the item added prior to reloading.
 */
add_task(async function test_panel_live_reload_for_extension_without_bg_page() {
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
    getExtensionConfig({
      manifest,
      files: ext_no_bg.files,
    })
  );

  info("Opening extension page in a tab");
  const url = extension.extension.baseURI.resolve("extension_page_in_tab.html");
  const contentPage = await ExtensionTestUtils.loadContentPage(url, {
    extension,
  });

  const host = await extension.awaitMessage("extension-origin");

  info("Waiting for extension page in a tab to add storage item");
  extension.sendMessage("storage-local-fireOnChanged");
  extension.sendMessage("storage-local-set", { a: 123 });
  await extension.awaitMessage("storage-local-set:done");
  await extension.awaitMessage("storage-local-onChanged");
  await contentPage.close();

  info("Opening storage panel");
  const { commands, extensionStorage } = await openAddonStoragePanel(
    extension.id
  );

  manifest = {
    ...manifest,
    version: "2.0",
  };
  // "Reload" is most similar to an upgrade, as e.g. storage data is preserved
  info("Updating extension to version 2.0");
  await extension.upgrade(
    getExtensionConfig({
      manifest,
      files: ext_no_bg.files,
    })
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

  await shutdown(extension, commands);
});
