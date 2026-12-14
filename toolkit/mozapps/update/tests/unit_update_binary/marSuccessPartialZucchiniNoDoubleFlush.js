/* Any copyright is dedicated to the Public Domain.
 * http://creativecommons.org/publicdomain/zero/1.0/
 */

/* Zucchini partial MAR file patch apply test checking that the updater leaves
 * flushing zucchini's output to zucchini */

async function run_test() {
  if (!setupTestCommon()) {
    return;
  }
  gTestFiles = gTestFilesPartialSuccess;
  const channelPrefs = getTestFileByName(FILE_CHANNEL_PREFS);
  channelPrefs.originalContents = null;
  channelPrefs.compareContents = "FromPartial\n";
  channelPrefs.comparePerms = 0o644;
  gTestDirs = gTestDirsPartialSuccess;
  await setupUpdaterTest(FILE_PARTIAL_ZUCCHINI_MAR, false);

  Services.env.set("MOZ_TEST_FLUSH_FAIL", "00png0.png.moz-draft");
  try {
    runUpdate(STATE_SUCCEEDED, false, 0, true);
  } finally {
    Services.env.set("MOZ_TEST_FLUSH_FAIL", "");
  }
  checkAppBundleModTime();
  checkUpdateTelemetry();
  await testPostUpdateProcessing();
  checkPostUpdateRunningFile(true);
  checkFilesAfterUpdateSuccess(getApplyDirFile);
  checkUpdateLogContents(LOG_PARTIAL_SUCCESS);
  await waitForUpdateXMLFiles();
  await checkUpdateManager(STATE_NONE, false, STATE_SUCCEEDED, 0, 1);
  checkCallbackLog();
}
