/* Any copyright is dedicated to the Public Domain.
https://creativecommons.org/publicdomain/zero/1.0/ */

"use strict";

// Tests that profile lookups are not confused by symlinks in either the
// application data directory or the profile directory path (bug 2092100).

const { Subprocess } = ChromeUtils.importESModule(
  "resource://gre/modules/Subprocess.sys.mjs"
);

async function symlink(target, link) {
  let ln = await Subprocess.pathSearch("ln");
  let proc = await Subprocess.call({
    command: ln,
    arguments: ["-s", target.path, link.path],
  });
  let { exitCode } = await proc.wait();
  Assert.equal(exitCode, 0, "Should have created the symlink");
}

add_task(async function test_symlinked_paths() {
  startProfileService();
  await initSelectableProfileService();

  const SelectableProfileService = getSelectableProfileService();
  const ProfilesDatastoreService = getProfilesDatastoreService();

  let currentProfile = SelectableProfileService.currentProfile;
  Assert.ok(currentProfile, "Should have a current profile");
  let realProfileDir = await currentProfile.rootDir;
  let realAppData = Services.dirsvc.get("UAppData", Ci.nsIFile);

  let linksDir = do_get_tempdir();
  linksDir.append("symlinks");
  linksDir.createUnique(Ci.nsIFile.DIRECTORY_TYPE, 0o755);

  let appDataLink = linksDir.clone();
  appDataLink.append("appDataLink");
  await symlink(realAppData, appDataLink);

  let relativePath =
    SelectableProfileService.getRelativeProfilePath(realProfileDir);

  // The profile directory is reached through a symlinked app data directory.
  let linkedProfileDir = appDataLink.clone();
  for (let part of PathUtils.splitRelative(relativePath, {
    allowParentDir: true,
  })) {
    linkedProfileDir.append(part);
  }
  if (!linkedProfileDir.exists()) {
    // The profile is outside of the app data directory, link to it directly.
    linkedProfileDir = linksDir.clone();
    linkedProfileDir.append("profileLink");
    await symlink(realProfileDir, linkedProfileDir);
  }

  Assert.equal(
    SelectableProfileService.getRelativeProfilePath(linkedProfileDir),
    relativePath,
    "Symlinked profile path should give the same relative path"
  );
  Assert.equal(
    (await SelectableProfileService.getProfileByPath(linkedProfileDir))?.id,
    currentProfile.id,
    "Should find the profile through a symlinked profile path"
  );

  // Now make the app data directory itself a symlink, as when ~/.mozilla is
  // a symlink, while the profile directory is the resolved path.
  ProfilesDatastoreService.overrideDirectoryService({
    ProfD: realProfileDir,
    UAppData: appDataLink,
  });

  Assert.equal(
    SelectableProfileService.getRelativeProfilePath(realProfileDir),
    relativePath,
    "Resolved profile path should give the same relative path"
  );
  Assert.equal(
    (await SelectableProfileService.getProfileByPath(realProfileDir))?.id,
    currentProfile.id,
    "Should find the profile when the app data directory is a symlink"
  );
  Assert.equal(
    (await SelectableProfileService.getProfileByPath(linkedProfileDir))?.id,
    currentProfile.id,
    "Should find the profile through symlinks on both sides"
  );

  // Older versions stored the resolved profile path relative to the
  // unresolved app data directory, e.g. "../../Private/.mozilla/<profile>".
  let legacyPath = realProfileDir.getRelativePath(appDataLink);
  Assert.notEqual(legacyPath, relativePath, "Legacy path should differ");
  let db = await ProfilesDatastoreService.getConnection();
  await db.execute("UPDATE Profiles SET path = :path WHERE id = :id;", {
    path: legacyPath,
    id: currentProfile.id,
  });

  Assert.equal(
    (await SelectableProfileService.getProfileByPath(realProfileDir))?.id,
    currentProfile.id,
    "Should find a profile stored with a legacy relative path"
  );
  Assert.equal(
    (await SelectableProfileService.getProfileByPath(linkedProfileDir))?.id,
    currentProfile.id,
    "Should find a legacy profile through a symlinked profile path"
  );
});
