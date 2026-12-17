"use strict";

add_task(async function test_storage_quota_constants_available() {
  const { extensionStorageSession } = ChromeUtils.importESModule(
    "resource://gre/modules/ExtensionStorage.sys.mjs"
  );

  const expected = {
    local: { QUOTA_BYTES: 5242880 },
    managed: { QUOTA_BYTES: 5242880 },
    session: { QUOTA_BYTES: extensionStorageSession.QUOTA_BYTES },
    sync: {
      QUOTA_BYTES: 102400,
      QUOTA_BYTES_PER_ITEM: 8192,
      MAX_ITEMS: 512,
      MAX_WRITE_OPERATIONS_PER_HOUR: 1800,
      MAX_WRITE_OPERATIONS_PER_MINUTE: 120,
    },
  };

  for (const manifest_version of [2, 3]) {
    const extension = ExtensionTestUtils.loadExtension({
      manifest: {
        manifest_version,
        permissions: ["storage"],
        browser_specific_settings: { gecko: { id: "storage@constants" } },
      },
      async background() {
        const { manifest_version } = browser.runtime.getManifest();

        browser.test.onMessage.addListener(({ expected }) => {
          if (expected) {
            for (const api in expected) {
              for (const [key, expectedValue] of Object.entries(
                expected[api]
              )) {
                browser.test.assertEq(
                  expectedValue,
                  browser.storage[api][key],
                  `[MV${manifest_version}] browser.storage.${api}.${key} == ${expectedValue}`
                );
              }
            }

            browser.test.sendMessage("done");
          }
        });
      },
    });

    await extension.startup();
    extension.sendMessage({ expected });
    await extension.awaitMessage("done");
    await extension.unload();
  }
});
