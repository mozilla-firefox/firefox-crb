"use strict";

ChromeUtils.defineESModuleGetters(this, {
  ExtensionActivityLog: "resource://gre/modules/ExtensionActivityLog.sys.mjs",
  ExtensionStorageIDB: "resource://gre/modules/ExtensionStorageIDB.sys.mjs",
});

AddonTestUtils.init(this);

add_task(async function setup() {
  await ExtensionTestUtils.startAddonManager();
});

add_task(async function test_local_cache_invalidation() {
  function background(checkGet) {
    browser.test.onMessage.addListener(async msg => {
      if (msg === "set-initial") {
        await browser.storage.local.set({
          "test-prop1": "value1",
          "test-prop2": "value2",
        });
        browser.test.sendMessage("set-initial-done");
      } else if (msg === "check") {
        await checkGet("local", "test-prop1", "value1");
        await checkGet("local", "test-prop2", "value2");
        browser.test.sendMessage("check-done");
      }
    });

    browser.test.sendMessage("ready");
  }

  let extension = ExtensionTestUtils.loadExtension({
    manifest: {
      permissions: ["storage"],
    },
    background: `(${background})(${checkGetImpl})`,
  });

  await extension.startup();
  await extension.awaitMessage("ready");

  extension.sendMessage("set-initial");
  await extension.awaitMessage("set-initial-done");

  Services.obs.notifyObservers(null, "extension-invalidate-storage-cache");

  extension.sendMessage("check");
  await extension.awaitMessage("check-done");

  await extension.unload();
});

add_task(function test_storage_local_file_backend() {
  return runWithPrefs([[ExtensionStorageIDB.BACKEND_ENABLED_PREF, false]], () =>
    test_background_page_storage("local")
  );
});

add_task(function test_storage_local_idb_backend() {
  return runWithPrefs([[ExtensionStorageIDB.BACKEND_ENABLED_PREF, true]], () =>
    test_background_page_storage("local")
  );
});

add_task(function test_storage_local_onChanged_event_page() {
  return runWithPrefs([[ExtensionStorageIDB.BACKEND_ENABLED_PREF, true]], () =>
    test_storage_change_event_page("local")
  );
});

add_task(async function test_storage_local_empty_events() {
  return runWithPrefs([[ExtensionStorageIDB.BACKEND_ENABLED_PREF, true]], () =>
    test_storage_empty_events("local")
  );
});

add_task(async function test_storage_local_idb_get_bytes_in_use() {
  return runWithPrefs([[ExtensionStorageIDB.BACKEND_ENABLED_PREF, true]], () =>
    test_get_bytes_in_use("local", true)
  );
});

add_task(async function test_storage_local_file_get_bytes_in_use() {
  return runWithPrefs([[ExtensionStorageIDB.BACKEND_ENABLED_PREF, false]], () =>
    test_get_bytes_in_use("local", false)
  );
});

add_task(
  {
    pref_set: [
      [ExtensionStorageIDB.BACKEND_ENABLED_PREF, true],
      ["extensions.eventPages.enabled", true],
    ],
  },
  async function test_storage_local_idb_onChanged_right_after_addListener() {
    const id = "idb-onchanged@tests.mozilla.org";
    const extension = ExtensionTestUtils.loadExtension({
      manifest: {
        browser_specific_settings: { gecko: { id } },
        permissions: ["storage"],
        background: { persistent: false },
      },
      background() {
        browser.test.onMessage.addListener(async () => {
          const onChanged = new Promise(resolve =>
            browser.storage.onChanged.addListener(resolve)
          );
          await browser.storage.local.set({ key: "value" });
          const changes = await onChanged;
          browser.test.sendMessage("newValue", changes.key.newValue);
        });
        browser.test.sendMessage("ready");
      },
    });

    const loggedCalls = [];
    const logListener = details => loggedCalls.push(details);
    ExtensionActivityLog.addListener(id, logListener);

    await extension.startup();
    await extension.awaitMessage("ready");

    const idleResetPaths = [];
    const onIdleReset = (event, { path }) => idleResetPaths.push(path);
    extension.extension.on("background-script-reset-idle", onIdleReset);

    extension.sendMessage("set");
    equal(
      await extension.awaitMessage("newValue"),
      "value",
      "The context gets its own change"
    );

    extension.extension.off("background-script-reset-idle", onIdleReset);
    ExtensionActivityLog.removeListener(id, logListener);

    const internalPath = "storage.local.IDBBackend.fireOnChanged";
    ok(
      !idleResetPaths.includes(internalPath),
      "The change notification does not reset the event page's idle timer"
    );
    ok(
      !loggedCalls.some(({ name }) => name == internalPath),
      "The change notification is not in the activity log"
    );
    ok(
      loggedCalls.some(({ name }) => name == "storage.local.set"),
      "The extension's own storage.local.set call is in the activity log"
    );

    await extension.unload();
  }
);
