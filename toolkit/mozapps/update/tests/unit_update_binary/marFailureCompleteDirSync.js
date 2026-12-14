/* Any copyright is dedicated to the Public Domain.
 * http://creativecommons.org/publicdomain/zero/1.0/
 */

/* Complete MAR file apply failure test when syncing the directories of the
 * installation to disk fails after the drafts were committed */

async function run_test() {
  if (!setupTestCommon()) {
    return;
  }
  gTestFiles = gTestFilesCompleteSuccess;
  gTestDirs = gTestDirsCompleteSuccess;
  setTestFilesAndDirsForFailure();
  await setupUpdaterTest(FILE_COMPLETE_MAR, false);

  Services.env.set("MOZ_TEST_DIR_SYNC_FAIL", "00");
  try {
    // If execv is used the updater process will turn into the callback process
    // and the updater's return code will be that of the callback process.
    runUpdate(STATE_FAILED_WRITE_ERROR, false, USE_EXECV ? 0 : 1, true);
  } finally {
    Services.env.set("MOZ_TEST_DIR_SYNC_FAIL", "");
  }
  checkAppBundleModTime();
  await testPostUpdateProcessing();
  checkPostUpdateRunningFile(false);

  checkUpdateLogContains(
    "sync_dir: TEST fault injection, pretending the sync failed: "
  );
  checkUpdateLogContains("failed: " + WRITE_ERROR);
  checkFilesAfterUpdateFailure(getApplyDirFile);

  await waitForUpdateXMLFiles(true, false);
  await checkUpdateManager(STATE_PENDING, true, STATE_PENDING, WRITE_ERROR, 0);
  checkCallbackLog();
}
