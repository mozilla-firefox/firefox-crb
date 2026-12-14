/* Any copyright is dedicated to the Public Domain.
 * http://creativecommons.org/publicdomain/zero/1.0/
 */

/* Complete MAR file staged patch apply failure test when syncing the
 * directories of the staged installation to disk fails */

async function run_test() {
  if (!setupTestCommon()) {
    return;
  }
  const STATE_AFTER_STAGE = gIsServiceTest ? STATE_PENDING_SVC : STATE_PENDING;
  gTestFiles = gTestFilesCompleteSuccess;
  gTestDirs = gTestDirsCompleteSuccess;
  setTestFilesAndDirsForFailure();
  await setupUpdaterTest(FILE_COMPLETE_MAR, false);

  Services.env.set("MOZ_TEST_DIR_SYNC_FAIL", "00");
  try {
    await stageUpdate(STATE_AFTER_STAGE, true);
  } finally {
    Services.env.set("MOZ_TEST_DIR_SYNC_FAIL", "");
  }
  checkPostUpdateRunningFile(false);
  checkNoUpdateTelemetry();
  checkFilesAfterUpdateFailure(getApplyDirFile);
  checkUpdateLogContains(
    "sync_dir: TEST fault injection, pretending the sync failed: "
  );
  checkUpdateLogContains("failed: " + WRITE_ERROR);

  await waitForUpdateXMLFiles(true, false);
  await checkUpdateManager(STATE_AFTER_STAGE, true, STATE_AFTER_STAGE, 0, 0);
  await waitForFilesInUse();
}
