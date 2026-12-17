/* Any copyright is dedicated to the Public Domain.
https://creativecommons.org/publicdomain/zero/1.0/ */

"use strict";

// Tests that duplicate rows for the current profile's directory are removed at
// startup (bug 2092100).

const ACTIVE_THEME_ID = "active-theme@mozilla.org";
const OTHER_THEME_ID = "other-theme@mozilla.org";

async function insertDuplicate(db, path, name, themeId) {
  await db.execute(
    `INSERT INTO Profiles VALUES (NULL, :path, :name, :avatar, :themeId, :themeFg, :themeBg);`,
    { path, name, avatar: "book", themeId, themeFg: "", themeBg: "" }
  );
}

async function getProfileRows(db) {
  let rows = await db.execute("SELECT id, name, path FROM Profiles;");
  return rows.map(row => ({
    id: row.getResultByName("id"),
    name: row.getResultByName("name"),
    path: row.getResultByName("path"),
  }));
}

add_task(async function test_duplicate_profile_rows() {
  startProfileService();
  await initSelectableProfileService();

  const SelectableProfileService = getSelectableProfileService();
  const ProfilesDatastoreService = getProfilesDatastoreService();

  Services.prefs.setStringPref("extensions.activeThemeID", ACTIVE_THEME_ID);

  let original = SelectableProfileService.currentProfile;
  let profileDir = await original.rootDir;
  let canonicalPath =
    SelectableProfileService.getRelativeProfilePath(profileDir);
  let appDataName = Services.dirsvc.get("UAppData", Ci.nsIFile).leafName;
  let separator = AppConstants.platform == "win" ? "\\" : "/";
  // Different paths that resolve to the same profile directory.
  let alternatePath = ["..", appDataName, canonicalPath].join(separator);
  let otherAlternatePath = ["..", appDataName, alternatePath].join(separator);

  let db = await ProfilesDatastoreService.getConnection();

  // The newer row matches the active theme so it should be kept.
  await SelectableProfileService.uninit();
  await db.execute(
    "UPDATE Profiles SET name = :name, themeId = :themeId WHERE id = :id;",
    { id: original.id, name: "Original", themeId: OTHER_THEME_ID }
  );
  await insertDuplicate(db, alternatePath, "Duplicate", ACTIVE_THEME_ID);
  Assert.equal((await getProfileRows(db)).length, 2, "Should have duplicates");

  await SelectableProfileService.init();

  let current = SelectableProfileService.currentProfile;
  Assert.equal(current.name, "Duplicate", "Should keep the matching theme");
  Assert.deepEqual(
    await getProfileRows(db),
    [{ id: current.id, name: "Duplicate", path: canonicalPath }],
    "Should have removed the other row and canonicalized the path"
  );

  // Both rows match the active theme so the oldest should be kept.
  await SelectableProfileService.uninit();
  await insertDuplicate(db, alternatePath, "Second", ACTIVE_THEME_ID);
  await SelectableProfileService.init();

  Assert.equal(
    SelectableProfileService.currentProfile.id,
    current.id,
    "Should keep the oldest row when the themes match"
  );
  Assert.equal((await getProfileRows(db)).length, 1, "Should have one row");

  // Neither row matches the active theme so the oldest should be kept.
  await SelectableProfileService.uninit();
  await db.execute("UPDATE Profiles SET themeId = :themeId;", {
    themeId: OTHER_THEME_ID,
  });
  await insertDuplicate(db, otherAlternatePath, "Third", OTHER_THEME_ID);
  await SelectableProfileService.init();

  Assert.equal(
    SelectableProfileService.currentProfile.id,
    current.id,
    "Should keep the oldest row when no theme matches"
  );
  Assert.equal((await getProfileRows(db)).length, 1, "Should have one row");

  Assert.ok(profileDir.exists(), "Should not have removed the profile files");
});
