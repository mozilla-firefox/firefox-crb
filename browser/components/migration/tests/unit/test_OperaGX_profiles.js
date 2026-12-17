/* Any copyright is dedicated to the Public Domain.
http://creativecommons.org/publicdomain/zero/1.0/ */

"use strict";

/**
 * Tests that the Opera GX migrator finds its main profile and its "side
 * profiles", and that each profile reads the "Local State" it belongs to.
 */

const { ChromeMigrationUtils } = ChromeUtils.importESModule(
  "moz-src:///browser/components/migration/ChromeMigrationUtils.sys.mjs"
);

const { ChromeProfileMigrator, OperaGXProfileMigrator } =
  ChromeUtils.importESModule(
    "moz-src:///browser/components/migration/ChromeProfileMigrator.sys.mjs"
  );

const { sinon } = ChromeUtils.importESModule(
  "resource://testing-common/Sinon.sys.mjs"
);

const SEP = AppConstants.platform == "win" ? "\\" : "/";

let gSandbox = sinon.createSandbox();
let gDirCount = 0;

registerCleanupFunction(() => {
  gSandbox.restore();
});

add_task(function setup() {
  gSandbox.restore();
});

/**
 * Creates a fake Opera GX user data directory whose main profile is listed in
 * "Local State".
 *
 * @param {object} [options]
 * @param {boolean} [options.defaultHasData]
 *   Whether the main profile has importable bookmarks.
 * @returns {Promise<string>} The path of the user data directory.
 */
async function createUserDataDir({ defaultHasData = true } = {}) {
  let dir = PathUtils.join(do_get_tempdir().path, `gx${gDirCount++}`);
  await IOUtils.makeDirectory(PathUtils.join(dir, "Default"), {
    createAncestors: true,
  });
  await IOUtils.writeJSON(PathUtils.join(dir, "Local State"), {
    profile: { info_cache: { Default: { name: "Person 1" } } },
  });
  if (defaultHasData) {
    await writeBookmarks(PathUtils.join(dir, "Default"));
  }
  return dir;
}

async function writeBookmarks(profileDir) {
  await IOUtils.writeJSON(
    PathUtils.join(profileDir, "Bookmarks"),
    createChromeBookmarkStructure(1)
  );
}

/**
 * @param {string} userDataDir
 * @param {string} folder The name of the folder in _side_profiles.
 * @param {object} [options]
 * @param {string|null} [options.name]
 *   The name in the *_sideprofile.json file. Pass null to leave it out of the
 *   file, or undefined to not create the file at all.
 * @param {boolean} [options.hasData]
 *   Whether the side profile has importable bookmarks.
 */
async function createSideProfile(
  userDataDir,
  folder,
  { name = undefined, hasData = true } = {}
) {
  let sideDir = PathUtils.join(userDataDir, "_side_profiles", folder);
  await IOUtils.makeDirectory(PathUtils.join(sideDir, "Default"), {
    createAncestors: true,
  });
  if (name !== undefined) {
    await IOUtils.writeJSON(
      PathUtils.join(sideDir, "ABCD1234_sideprofile.json"),
      name === null ? {} : { name }
    );
  }
  if (hasData) {
    await writeBookmarks(PathUtils.join(sideDir, "Default"));
  }
}

function sideProfileId(folder) {
  return ["_side_profiles", folder, "Default"].join(SEP);
}

function createMigrator(userDataDir) {
  gSandbox.restore();
  gSandbox.stub(ChromeMigrationUtils, "getDataPath").resolves(userDataDir);
  return new OperaGXProfileMigrator();
}

add_task(async function test_main_and_side_profiles() {
  let dir = await createUserDataDir();
  await createSideProfile(dir, "373030", { name: "Work" });
  await createSideProfile(dir, "373131", { name: "Gaming" });

  let migrator = createMigrator(dir);
  Assert.deepEqual(
    await migrator.getSourceProfiles(),
    [
      { id: "Default", name: "Person 1" },
      { id: sideProfileId("373030"), name: "Work" },
      { id: sideProfileId("373131"), name: "Gaming" },
    ],
    "Should list the main profile and every side profile in order."
  );
});

add_task(async function test_side_profiles_are_importable() {
  let dir = await createUserDataDir();
  await createSideProfile(dir, "373030", { name: "Work" });

  let migrator = createMigrator(dir);
  let profiles = await migrator.getSourceProfiles();
  let sideProfile = profiles.find(profile => profile.name == "Work");
  let resources = await migrator.getResources(sideProfile);
  Assert.ok(
    resources.length,
    "Should find resources for a profile with a nested id."
  );
});

add_task(async function test_side_profiles_without_data_are_skipped() {
  let dir = await createUserDataDir();
  await createSideProfile(dir, "373030", { name: "Empty", hasData: false });
  await createSideProfile(dir, "373131", { name: "Gaming" });

  let migrator = createMigrator(dir);
  Assert.deepEqual(
    (await migrator.getSourceProfiles()).map(profile => profile.name),
    ["Person 1", "Gaming"],
    "Should skip a side profile with nothing to import."
  );
});

add_task(async function test_side_profile_without_json_is_skipped() {
  let dir = await createUserDataDir();
  await createSideProfile(dir, "373030");

  let migrator = createMigrator(dir);
  Assert.deepEqual(
    (await migrator.getSourceProfiles()).map(profile => profile.name),
    ["Person 1"],
    "Should only list side profiles that have a *_sideprofile.json file."
  );
});

add_task(async function test_side_profile_name_fallback() {
  let dir = await createUserDataDir();
  await createSideProfile(dir, "373030", { name: null });

  let migrator = createMigrator(dir);
  Assert.deepEqual(
    (await migrator.getSourceProfiles()).map(profile => profile.name),
    ["Person 1", "Profile 1"],
    "Should use a generated name when the file has no name."
  );

  dir = await createUserDataDir();
  await createSideProfile(dir, "373030", { name: "" });

  migrator = createMigrator(dir);
  Assert.deepEqual(
    (await migrator.getSourceProfiles()).map(profile => profile.name),
    ["Person 1", "Profile 1"],
    "Should use a generated name when the name is empty."
  );
});

add_task(async function test_main_profile_without_data() {
  let dir = await createUserDataDir({ defaultHasData: false });
  await createSideProfile(dir, "373030", { name: "Work" });

  let migrator = createMigrator(dir);
  Assert.deepEqual(
    await migrator.getSourceProfiles(),
    [{ id: sideProfileId("373030"), name: "Work" }],
    "Should still list side profiles when the main profile has no data."
  );
});

add_task(async function test_no_profiles_returns_null() {
  let dir = await createUserDataDir({ defaultHasData: false });
  await createSideProfile(dir, "373030", { name: "Empty", hasData: false });

  let migrator = createMigrator(dir);
  Assert.strictEqual(
    await migrator.getSourceProfiles(),
    null,
    "Should return null when no profile has data to import."
  );
  Assert.strictEqual(
    await migrator.getSourceProfiles(),
    null,
    "Should keep returning null from the cache."
  );
});

add_task(async function test_no_side_profiles_directory() {
  let dir = await createUserDataDir();

  let migrator = createMigrator(dir);
  Assert.deepEqual(
    await migrator.getSourceProfiles(),
    [{ id: "Default", name: "Person 1" }],
    "Should list only the main profile when there are no side profiles."
  );
});

add_task(async function test_cached_and_parent_cache_untouched() {
  let dir = await createUserDataDir();
  await createSideProfile(dir, "373030", { name: "Work" });

  let migrator = createMigrator(dir);
  let profiles = await migrator.getSourceProfiles();
  Assert.strictEqual(
    await migrator.getSourceProfiles(),
    profiles,
    "Should return the cached profiles."
  );
  Assert.deepEqual(
    migrator.__sourceProfiles,
    [{ id: "Default", name: "Person 1" }],
    "Should not add side profiles to the parent class's cache."
  );
});

add_task(async function test_no_data_path_or_permission() {
  let migrator = createMigrator(null);
  Assert.deepEqual(
    await migrator.getSourceProfiles(),
    [],
    "Should return nothing without a user data directory."
  );

  let dir = await createUserDataDir();
  await createSideProfile(dir, "373030", { name: "Work" });
  migrator = createMigrator(dir);
  gSandbox.stub(migrator, "hasPermissions").resolves(false);
  Assert.deepEqual(
    await migrator.getSourceProfiles(),
    [],
    "Should return nothing without permission to read the directory."
  );
});

add_task(async function test_getLocalStateDirectory() {
  let dir = await createUserDataDir();
  let defaultFolder = PathUtils.join(dir, "Default");
  let sideFolder = PathUtils.join(dir, "_side_profiles", "373030");
  let sideProfileFolder = PathUtils.join(sideFolder, "Default");

  createMigrator(dir);
  let chromeMigrator = new ChromeProfileMigrator();
  Assert.equal(
    await chromeMigrator._getLocalStateDirectory(defaultFolder),
    dir,
    "Chrome should use the user data directory."
  );

  let gxMigrator = new OperaGXProfileMigrator();
  Assert.equal(
    await gxMigrator._getLocalStateDirectory(defaultFolder),
    dir,
    "Opera GX should use the user data directory for the main profile."
  );
  Assert.equal(
    await gxMigrator._getLocalStateDirectory(sideProfileFolder),
    sideFolder,
    "Opera GX should use the side profile's own directory."
  );
});

add_task(
  { skip_if: () => AppConstants.platform != "win" },
  async function test_login_crypto_local_state_directory() {
    let { ChromeWindowsLoginCrypto } = ChromeUtils.importESModule(
      "moz-src:///browser/components/migration/ChromeWindowsLoginCrypto.sys.mjs"
    );

    gSandbox.restore();
    let getLocalState = gSandbox
      .stub(ChromeMigrationUtils, "getLocalState")
      .rejects(new Error("no key"));

    await new ChromeWindowsLoginCrypto("Opera GX", "C:\\side")._keyPromise;
    Assert.ok(
      getLocalState.calledOnceWithExactly("Opera GX", "C:\\side"),
      "Should read Local State from the given directory."
    );

    getLocalState.resetHistory();
    await new ChromeWindowsLoginCrypto("Chrome")._keyPromise;
    Assert.ok(
      getLocalState.calledOnceWithExactly("Chrome", undefined),
      "Should use the default location when no directory is given."
    );
  }
);
