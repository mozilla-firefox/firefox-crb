/* Any copyright is dedicated to the Public Domain.
 * http://creativecommons.org/publicdomain/zero/1.0/ */

"use strict";

const { ChromeMigrationUtils } = ChromeUtils.importESModule(
  "moz-src:///browser/components/migration/ChromeMigrationUtils.sys.mjs"
);

const { ChromeProfileMigrator } = ChromeUtils.importESModule(
  "moz-src:///browser/components/migration/ChromeProfileMigrator.sys.mjs"
);

const PROFILE = { id: "Default", name: "Person 1" };

let profileFolder;
let migrator;

function searchPrefs(name, prepopulateId = 0) {
  return {
    default_search_provider_data: {
      template_url_data: { short_name: name, prepopulate_id: prepopulateId },
    },
  };
}

add_setup(async function () {
  do_get_profile();
  Services.fog.initializeFOG();

  let userDataPath = await IOUtils.createUniqueDirectory(
    PathUtils.tempDir,
    "chrome-search"
  );
  registerCleanupFunction(() =>
    IOUtils.remove(userDataPath, { recursive: true })
  );
  profileFolder = PathUtils.join(userDataPath, PROFILE.id);
  await IOUtils.makeDirectory(profileFolder);
  await IOUtils.writeJSON(PathUtils.join(userDataPath, "Local State"), {});
  await IOUtils.writeJSON(PathUtils.join(profileFolder, "Bookmarks"), {
    roots: {
      other: {
        children: [
          { type: "url", name: "Example", url: "https://example.com/" },
        ],
      },
    },
  });

  ChromeMigrationUtils.getDataPath = () => Promise.resolve(userDataPath);
  migrator = new ChromeProfileMigrator();
});

async function writePrefs({ securePrefs, prefs }) {
  for (let [leafName, contents] of [
    ["Secure Preferences", securePrefs],
    ["Preferences", prefs],
  ]) {
    let path = PathUtils.join(profileFolder, leafName);
    await IOUtils.remove(path, { ignoreAbsent: true });
    if (typeof contents == "string") {
      await IOUtils.writeUTF8(path, contents);
    } else if (contents) {
      await IOUtils.writeJSON(path, contents);
    }
  }
}

async function checkName({ expected, ...files }) {
  await writePrefs(files);
  Assert.equal(await migrator.getDefaultSearchEngineName(PROFILE), expected);
}

async function checkTelemetry({ expected, ...files }) {
  await writePrefs(files);
  Services.fog.testResetFOG();
  await promiseMigration(
    migrator,
    MigrationUtils.resourceTypes.BOOKMARKS,
    PROFILE
  );
  let events = Glean.browserMigration.defaultSearchEngine.testGetValue();
  Assert.deepEqual(
    events.map(event => event.extra),
    [{ migrator_key: "chrome", name: expected }]
  );
}

add_task(async function test_secure_preferences() {
  await checkName({
    securePrefs: searchPrefs("DuckDuckGo"),
    prefs: {},
    expected: "DuckDuckGo",
  });
});

add_task(async function test_preferences() {
  await checkName({
    securePrefs: {},
    prefs: searchPrefs("Bing"),
    expected: "Bing",
  });
  await checkName({ prefs: searchPrefs("Bing"), expected: "Bing" });
});

add_task(async function test_corrupt_secure_preferences() {
  await checkName({
    securePrefs: "not JSON",
    prefs: searchPrefs("Bing"),
    expected: "Bing",
  });
});

add_task(async function test_no_stored_engine() {
  await checkName({ securePrefs: {}, prefs: {}, expected: null });
  await checkName({ expected: null });
});

add_task(async function test_telemetry_built_in_engine() {
  await checkTelemetry({
    securePrefs: searchPrefs("DuckDuckGo", 92),
    expected: "DuckDuckGo",
  });
});

add_task(async function test_telemetry_custom_engine() {
  await checkTelemetry({
    securePrefs: searchPrefs("intranet.example.com"),
    expected: "other",
  });
});

add_task(async function test_telemetry_no_stored_engine() {
  await checkTelemetry({ prefs: {}, expected: "unknown" });
});
