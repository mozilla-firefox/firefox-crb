/* Any copyright is dedicated to the Public Domain.
 * http://creativecommons.org/publicdomain/zero/1.0/
 */

/* Complete MAR file apply failure test when flushing the update status file to
 * disk fails */

async function run_test() {
  if (!setupTestCommon()) {
    return;
  }
  gTestFiles = gTestFilesCompleteSuccess;
  gTestDirs = gTestDirsCompleteSuccess;
  setTestFilesAndDirsForFailure();
  await setupUpdaterTest(FILE_COMPLETE_MAR, false);

  Services.env.set("MOZ_TEST_FLUSH_FAIL", "update.status");
  try {
    runUpdate(STATE_APPLYING, false, 1, true);
  } finally {
    Services.env.set("MOZ_TEST_FLUSH_FAIL", "");
  }
  checkPostUpdateRunningFile(false);

  // Post update processing would wait for the updater to stop applying, so
  // read the update log where the updater left it.
  let updateLog = readFile(getUpdateDirFile(FILE_UPDATE_LOG));
  Assert.ok(
    updateLog.includes(
      "flush_file: TEST fault injection, pretending the flush failed: "
    ),
    "the update log should contain the flush failure"
  );
  Assert.ok(
    updateLog.includes("failed setting status to 'applying'"),
    "the update log should contain the status failure"
  );
  checkFilesAfterUpdateFailure(getApplyDirFile);

  await waitForFilesInUse();
}
