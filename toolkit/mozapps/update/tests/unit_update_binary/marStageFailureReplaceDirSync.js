/* Any copyright is dedicated to the Public Domain.
 * http://creativecommons.org/publicdomain/zero/1.0/
 */

/* Complete MAR file staged patch apply test where syncing the directory in
 * which the staged installation replaces the installation fails, so the
 * replacement is reverted. */

async function run_test() {
  if (!setupTestCommon()) {
    return;
  }
  const STATE_AFTER_STAGE = gIsServiceTest ? STATE_APPLIED_SVC : STATE_APPLIED;
  const STATE_AFTER_REPLACE = gIsServiceTest
    ? STATE_PENDING_SVC
    : STATE_PENDING;
  gTestFiles = gTestFilesCompleteSuccess;
  gTestDirs = gTestDirsCompleteSuccess;
  await setupUpdaterTest(FILE_COMPLETE_MAR, false);
  await stageUpdate(STATE_AFTER_STAGE, true);
  checkPostUpdateRunningFile(false);
  checkFilesAfterUpdateSuccess(getStageDirFile, true);

  // The replacement renames the installation directory on Linux and Windows,
  // and its Contents directory on macOS.
  let renamedDir = getApplyDirFile(DIR_CONTENTS);
  Services.env.set("MOZ_TEST_DIR_SYNC_FAIL", renamedDir.parent.leafName);
  try {
    runUpdate(STATE_AFTER_REPLACE, true, USE_EXECV ? 0 : 1, true);
  } finally {
    Services.env.set("MOZ_TEST_DIR_SYNC_FAIL", "");
  }
  checkPostUpdateRunningFile(false);
  // Without post update processing, the update log stays where the updater
  // left it.
  let updateLog = readFile(getUpdateDirFile(FILE_UPDATE_LOG));
  Assert.ok(
    updateLog.includes(
      "sync_dir: TEST fault injection, pretending the sync failed: "
    ),
    "the update log should contain the sync failure"
  );
  Assert.ok(
    updateLog.includes("Now, try to move tmpDir back to destDir"),
    "the update log should show that the replacement was reverted"
  );
  setTestFilesAndDirsForFailure();
  checkFilesAfterUpdateFailure(getApplyDirFile);

  await waitForUpdateXMLFiles(true, false);
  await checkUpdateManager(
    STATE_AFTER_REPLACE,
    true,
    STATE_AFTER_REPLACE,
    0,
    0
  );
  await waitForFilesInUse();
}
