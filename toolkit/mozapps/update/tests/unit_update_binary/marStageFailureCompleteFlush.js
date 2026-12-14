/* Any copyright is dedicated to the Public Domain.
 * http://creativecommons.org/publicdomain/zero/1.0/
 */

/* Complete MAR file staged patch apply failure test when flushing a staged
 * file to disk fails */

async function run_test() {
  if (!setupTestCommon()) {
    return;
  }
  const STATE_AFTER_STAGE = gIsServiceTest ? STATE_PENDING_SVC : STATE_PENDING;
  gTestFiles = gTestFilesCompleteSuccess;
  gTestDirs = gTestDirsCompleteSuccess;
  setTestFilesAndDirsForFailure();
  await setupUpdaterTest(FILE_COMPLETE_MAR, false);

  Services.env.set("MOZ_TEST_FLUSH_FAIL", "00png0.png");
  try {
    await stageUpdate(STATE_AFTER_STAGE, true);
  } finally {
    Services.env.set("MOZ_TEST_FLUSH_FAIL", "");
  }
  checkPostUpdateRunningFile(false);
  checkNoUpdateTelemetry();
  checkFilesAfterUpdateFailure(getApplyDirFile);
  checkUpdateLogContains(
    "flush_file: TEST fault injection, pretending the flush failed: "
  );
  checkUpdateLogContains(
    [DIR_RESOURCES + "0/00/00png0.png", "### execution failed"].join("\n")
  );

  await waitForUpdateXMLFiles(true, false);
  await checkUpdateManager(STATE_AFTER_STAGE, true, STATE_AFTER_STAGE, 0, 0);
  await waitForFilesInUse();
}
