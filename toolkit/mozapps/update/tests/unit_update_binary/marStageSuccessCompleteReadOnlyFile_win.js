/* Any copyright is dedicated to the Public Domain.
 * http://creativecommons.org/publicdomain/zero/1.0/
 */

/* Complete MAR file staged patch apply test with a read-only file that the
 * update does not touch, which must be flushed when it is copied for staging */

const READ_ONLY_FILE = DIR_RESOURCES + "readonly0text0";

function setReadOnly(aFile, aReadOnly) {
  aFile.QueryInterface(Ci.nsILocalFileWin);
  aFile.readOnly = aReadOnly;
}

async function run_test() {
  if (!setupTestCommon()) {
    return;
  }
  const STATE_AFTER_STAGE = gIsServiceTest ? STATE_APPLIED_SVC : STATE_APPLIED;
  gTestFiles = gTestFilesCompleteSuccess;
  const channelPrefs = getTestFileByName(FILE_CHANNEL_PREFS);
  channelPrefs.originalContents = null;
  channelPrefs.compareContents = "FromComplete\n";
  channelPrefs.comparePerms = 0o644;
  gTestDirs = gTestDirsCompleteSuccess;
  await setupUpdaterTest(FILE_COMPLETE_MAR, false);

  const installFile = getApplyDirFile(READ_ONLY_FILE);
  writeFile(installFile, "ReadOnly\n");
  setReadOnly(installFile, true);
  const stagedFile = getStageDirFile(READ_ONLY_FILE);
  try {
    await stageUpdate(STATE_AFTER_STAGE, true);
    checkPostUpdateRunningFile(false);
    checkNoUpdateTelemetry();
    checkFilesAfterUpdateSuccess(getStageDirFile, true);
    checkUpdateLogContents(LOG_COMPLETE_SUCCESS, true);
    Assert.ok(
      stagedFile.exists(),
      MSG_SHOULD_EXIST + getMsgPath(stagedFile.path)
    );
    Assert.ok(!stagedFile.isWritable(), "the staged copy should be read-only");
    Assert.equal(
      readFile(stagedFile),
      "ReadOnly\n",
      "the staged copy should have the contents of the original"
    );
  } finally {
    setReadOnly(installFile, false);
    if (stagedFile.exists()) {
      setReadOnly(stagedFile, false);
    }
  }

  await waitForUpdateXMLFiles(true, false);
  await checkUpdateManager(STATE_AFTER_STAGE, true, STATE_AFTER_STAGE, 0, 0);
  await waitForFilesInUse();
}
