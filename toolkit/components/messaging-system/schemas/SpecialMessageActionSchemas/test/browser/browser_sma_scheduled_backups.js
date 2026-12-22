/* Any copyright is dedicated to the Public Domain.
   http://creativecommons.org/publicdomain/zero/1.0/ */

"use strict";

const { BackupService } = ChromeUtils.importESModule(
  "moz-src:///browser/components/backup/BackupService.sys.mjs"
);

const SCHEDULED_BACKUPS_ENABLED_PREF = "browser.backup.scheduled.enabled";
const USER_DISABLED_PREF = "browser.backup.scheduled.user-disabled";
const BACKUP_LOCATION_PREF = "browser.backup.location";
const MESSAGE_ID = "TEST_SET_SCHEDULED_BACKUPS";

let gBackupService;
let gDocsDir;

add_setup(async function () {
  gBackupService = BackupService.get();
  gDocsDir = await IOUtils.createUniqueDirectory(
    PathUtils.tempDir,
    "test-sma-backup-docs"
  );

  const docsDirFile = await IOUtils.getDirectory(gDocsDir);
  const sandbox = sinon.createSandbox();
  sandbox.stub(BackupService, "docsDirFolderPath").get(() => docsDirFile);

  registerCleanupFunction(async () => {
    sandbox.restore();
    Services.prefs.clearUserPref(SCHEDULED_BACKUPS_ENABLED_PREF);
    Services.prefs.clearUserPref(USER_DISABLED_PREF);
    Services.prefs.clearUserPref(BACKUP_LOCATION_PREF);
    await IOUtils.remove(gDocsDir, { recursive: true });
  });
});

add_task(async function test_ENABLE_SCHEDULED_BACKUPS() {
  const sandbox = sinon.createSandbox();
  const setScheduledBackupsSpy = sandbox.spy(
    gBackupService,
    "setScheduledBackups"
  );

  await SMATestUtils.executeAndValidateAction({
    type: "ENABLE_SCHEDULED_BACKUPS",
    data: { messageId: MESSAGE_ID },
  });

  Assert.ok(
    setScheduledBackupsSpy.calledOnceWithExactly(true, MESSAGE_ID),
    "BackupService.setScheduledBackups was called with the message ID"
  );
  Assert.ok(
    Services.prefs.getBoolPref(SCHEDULED_BACKUPS_ENABLED_PREF),
    "Scheduled backups were turned on"
  );
  Assert.equal(
    Services.prefs.getStringPref(BACKUP_LOCATION_PREF),
    PathUtils.join(gDocsDir, BackupService.BACKUP_DIR_NAME),
    "The backup location is in the Documents folder"
  );

  sandbox.restore();
});

add_task(async function test_DISABLE_SCHEDULED_BACKUPS() {
  Services.prefs.setBoolPref(SCHEDULED_BACKUPS_ENABLED_PREF, true);
  Services.prefs.setBoolPref(USER_DISABLED_PREF, false);

  const sandbox = sinon.createSandbox();
  const setScheduledBackupsSpy = sandbox.spy(
    gBackupService,
    "setScheduledBackups"
  );
  const cleanupBackupFilesSpy = sandbox.spy(
    gBackupService,
    "cleanupBackupFiles"
  );

  await SMATestUtils.executeAndValidateAction({
    type: "DISABLE_SCHEDULED_BACKUPS",
    data: { messageId: MESSAGE_ID },
  });

  Assert.ok(
    cleanupBackupFilesSpy.calledOnce,
    "BackupService.cleanupBackupFiles was called"
  );
  Assert.ok(
    setScheduledBackupsSpy.calledOnceWithExactly(false, MESSAGE_ID),
    "BackupService.setScheduledBackups was called with the message ID"
  );
  Assert.ok(
    !Services.prefs.getBoolPref(SCHEDULED_BACKUPS_ENABLED_PREF),
    "Scheduled backups were turned off"
  );
  Assert.ok(
    Services.prefs.getBoolPref(USER_DISABLED_PREF),
    "The user-disabled pref was set"
  );
  Assert.ok(
    !Services.prefs.prefHasUserValue(BACKUP_LOCATION_PREF),
    "The backup location was cleared"
  );

  sandbox.restore();
});
