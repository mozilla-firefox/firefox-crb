/* Any copyright is dedicated to the Public Domain.
 * http://creativecommons.org/publicdomain/zero/1.0/
 */

/* Complete MAR file apply failure test when flushing a draft to disk fails */

async function run_test() {
  if (!setupTestCommon()) {
    return;
  }
  gTestFiles = gTestFilesCompleteSuccess;
  gTestDirs = gTestDirsCompleteSuccess;
  setTestFilesAndDirsForFailure();
  await setupUpdaterTest(FILE_COMPLETE_MAR, false);

  Services.env.set("MOZ_TEST_FLUSH_FAIL", "00png0.png.moz-draft");
  try {
    // If execv is used the updater process will turn into the callback process
    // and the updater's return code will be that of the callback process.
    runUpdate(STATE_FAILED_WRITE_ERROR_EXTRACT, false, USE_EXECV ? 0 : 1, true);
  } finally {
    Services.env.set("MOZ_TEST_FLUSH_FAIL", "");
  }
  checkAppBundleModTime();
  await testPostUpdateProcessing();
  checkPostUpdateRunningFile(false);

  checkUpdateLogContains(
    "flush_file: TEST fault injection, pretending the flush failed: "
  );
  checkUpdateLogContains(
    [DIR_RESOURCES + "0/00/00png0.png.moz-draft", "### draft failed"].join("\n")
  );
  checkFilesAfterUpdateFailure(getApplyDirFile);

  await waitForUpdateXMLFiles(true, false);
  await checkUpdateManager(
    STATE_PENDING,
    true,
    STATE_PENDING,
    WRITE_ERROR_EXTRACT,
    0
  );
  checkCallbackLog();
}
