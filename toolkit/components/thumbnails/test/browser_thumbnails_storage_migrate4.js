/* Any copyright is dedicated to the Public Domain.
   http://creativecommons.org/publicdomain/zero/1.0/ */

const URL = "http://mochi.test:8888/migration4";
const PREF_STORAGE_VERSION = "browser.pagethumbnails.storage_version";

const { PageThumbsStorageMigrator } = ChromeUtils.importESModule(
  "resource://gre/modules/PageThumbs.sys.mjs"
);

/**
 * Migrating to thumbnail storage version 4 removes all existing thumbnails.
 */
add_task(async function thumbnails_migrate_to_version_4() {
  await SpecialPowers.pushPrefEnv({ set: [[PREF_STORAGE_VERSION, 3]] });

  await PageThumbsStorage.writeData(URL, new Uint8Array([1, 2, 3]), false);
  await whenFileExists(URL);

  PageThumbsStorageMigrator.migrate();

  await TestUtils.waitForCondition(
    () => !thumbnailExists(URL),
    "Waiting for the thumbnail to be removed."
  );
  is(
    Services.prefs.getIntPref(PREF_STORAGE_VERSION),
    4,
    "Storage version was updated"
  );

  await SpecialPowers.popPrefEnv();
});

add_task(async function thumbnails_migrate_to_version_4_keeps_new() {
  await SpecialPowers.pushPrefEnv({ set: [[PREF_STORAGE_VERSION, 4]] });

  await PageThumbsStorage.writeData(URL, new Uint8Array([1, 2, 3]), false);
  await whenFileExists(URL);

  PageThumbsStorageMigrator.migrate();

  await TestUtils.ensureConditionHolds(
    () => thumbnailExists(URL),
    "Thumbnail was kept at the latest version",
    500
  );

  await PageThumbsStorage.remove(URL);
  await SpecialPowers.popPrefEnv();
});
