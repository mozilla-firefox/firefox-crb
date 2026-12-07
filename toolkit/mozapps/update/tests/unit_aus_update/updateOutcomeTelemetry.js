/* Any copyright is dedicated to the Public Domain.
 * http://creativecommons.org/publicdomain/zero/1.0/
 */

let { testResetIsBackgroundTaskMode } = ChromeUtils.importESModule(
  "resource://gre/modules/UpdateService.sys.mjs"
);

add_setup(async function setup() {
  setupTestCommon();
  do_get_profile();
  // Register the background ping before the first reset.
  Services.fog.initializeFOG(undefined, "firefox.desktop.background.update");
  await initUpdateService();
});

async function recordOutcome({
  patchType = "partial",
  status = STATE_SUCCEEDED,
  attempts = null,
  otherPatchAttempts = null,
  legacyAttempts = null,
  otherPatchLegacyAttempts = null,
  hasUpdate = true,
  appId = "firefox.desktop",
} = {}) {
  await reloadUpdateManagerData(true);
  Services.fog.testResetFOG("", appId);

  let patches = getLocalPatchString({
    type: patchType,
    state: STATE_PENDING,
    custom1: attempts === null ? null : `totalInstallAttempts="${attempts}"`,
    custom2:
      legacyAttempts === null
        ? null
        : `numTotalInstallAttempts="${legacyAttempts}"`,
  });
  if (otherPatchAttempts !== null || otherPatchLegacyAttempts !== null) {
    patches += getLocalPatchString({
      type: patchType == "partial" ? "complete" : "partial",
      selected: "false",
      custom1:
        otherPatchAttempts === null
          ? null
          : `totalInstallAttempts="${otherPatchAttempts}"`,
      custom2:
        otherPatchLegacyAttempts === null
          ? null
          : `numTotalInstallAttempts="${otherPatchLegacyAttempts}"`,
    });
  }
  let activeUpdate = hasUpdate
    ? getLocalUpdateString(
        {
          appVersion: "2.0",
          previousAppVersion: "1.0",
          isCompleteUpdate: patchType == "complete" ? "true" : "false",
        },
        patches
      )
    : "";
  writeUpdatesToXMLFile(getLocalUpdatesXMLString(activeUpdate), true);
  let olderUpdate = getLocalUpdateString(
    { appVersion: "0.9", previousAppVersion: "0.8" },
    getLocalPatchString({ type: "complete" })
  );
  writeUpdatesToXMLFile(getLocalUpdatesXMLString(olderUpdate), false);
  writeFile(getUpdateDirFile(FILE_UPDATE_MAR, DIR_PATCH), "test mar contents");
  writeStatusFile(status);

  await reloadUpdateManagerData();
  await testPostUpdateProcessing();
  return Glean.update.updateOutcome.testGetValue("events");
}

add_task(async function testPartialOutcomeUsesActiveUpdate() {
  let events = await recordOutcome();
  Assert.equal(events.length, 1);
  Assert.deepEqual(events[0].extra, {
    is_success: "true",
    can_stage: "false",
    is_background: "false",
    is_patch: "true",
    target_version: "2.0",
    previous_version: "1.0",
    total_retries: "0",
  });

  await testPostUpdateProcessing();
  Assert.equal(Glean.update.updateOutcome.testGetValue("events").length, 1);
});

add_task(async function testCompleteOutcomeCountsRetriesAcrossPatches() {
  let events = await recordOutcome({
    patchType: "complete",
    attempts: "2",
    otherPatchAttempts: "1",
  });
  Assert.equal(events.length, 1);
  Assert.equal(events[0].extra.is_patch, "false");
  Assert.equal(events[0].extra.total_retries, "3");

  let [update] = await gUpdateManager.getHistory();
  Assert.equal(
    Number(
      update.selectedPatch
        .QueryInterface(Ci.nsIPropertyBag)
        .getProperty("totalInstallAttempts")
    ),
    3,
    "The current attempt should increment the saved numeric count"
  );
});

add_task(async function testLegacyAttemptCountsMigrate() {
  let events = await recordOutcome({
    legacyAttempts: "11",
    otherPatchLegacyAttempts: "111",
  });
  Assert.equal(events[0].extra.total_retries, "5");

  await waitForUpdateXMLFiles();
  await reloadUpdateManagerData();
  let [update] = await gUpdateManager.getHistory();
  for (let i = 0; i < update.patchCount; ++i) {
    let patch = update.getPatchAt(i).QueryInterface(Ci.nsIPropertyBag);
    Assert.equal(patch.getProperty("numTotalInstallAttempts"), null);
    Assert.equal(
      patch.getProperty("totalInstallAttempts"),
      "3",
      "Migrated counts should survive saving and reloading"
    );
  }
});

add_task(async function testNewAttemptCountTakesPrecedence() {
  let events = await recordOutcome({ attempts: "11", legacyAttempts: "111" });
  Assert.equal(events[0].extra.total_retries, "11");

  await waitForUpdateXMLFiles();
  await reloadUpdateManagerData();
  let [update] = await gUpdateManager.getHistory();
  let patch = update.selectedPatch.QueryInterface(Ci.nsIPropertyBag);
  Assert.equal(patch.getProperty("totalInstallAttempts"), "12");
  Assert.equal(patch.getProperty("numTotalInstallAttempts"), null);
});

add_task(async function testInvalidLegacyAttemptCountIsDiscarded() {
  let events = await recordOutcome({ legacyAttempts: "12" });
  Assert.equal(events[0].extra.total_retries, "0");

  let [update] = await gUpdateManager.getHistory();
  let patch = update.selectedPatch.QueryInterface(Ci.nsIPropertyBag);
  Assert.equal(Number(patch.getProperty("totalInstallAttempts")), 1);
  Assert.equal(patch.getProperty("numTotalInstallAttempts"), null);
});

add_task(async function testFailedOutcome() {
  let events = await recordOutcome({
    patchType: "complete",
    status: STATE_FAILED_READ_ERROR,
    attempts: "1",
  });
  Assert.equal(events.length, 1);
  Assert.equal(events[0].extra.is_success, "false");
  Assert.equal(events[0].extra.is_patch, "false");
  Assert.equal(events[0].extra.target_version, "2.0");
  Assert.equal(events[0].extra.previous_version, "1.0");
  Assert.equal(events[0].extra.total_retries, "1");
});

add_task(async function testMissingActiveUpdateDoesNotUseHistory() {
  let events = await recordOutcome({ hasUpdate: false });
  Assert.equal(events.length, 1);
  Assert.deepEqual(events[0].extra, {
    is_success: "true",
    can_stage: "false",
    is_background: "false",
    total_retries: "0",
  });
});

add_task(async function testPendingUpdateHasNoOutcome() {
  let events = await recordOutcome({ status: STATE_PENDING });
  Assert.ok(!events?.length);
});

add_task(async function testBackgroundOutcomeStoredInBackgroundPing() {
  let backgroundTasks = Cc["@mozilla.org/backgroundtasks;1"].getService(
    Ci.nsIBackgroundTasks
  );
  backgroundTasks.overrideBackgroundTaskNameForTesting("backgroundupdate");
  testResetIsBackgroundTaskMode();
  try {
    await recordOutcome({ appId: "firefox.desktop.background.update" });
    let events = Glean.update.updateOutcome.testGetValue("background-update");
    Assert.equal(events.length, 1);
    Assert.equal(events[0].extra.is_background, "true");
    Assert.equal(events[0].extra.target_version, "2.0");
    Assert.equal(events[0].extra.is_patch, "true");
  } finally {
    backgroundTasks.overrideBackgroundTaskNameForTesting(null);
    testResetIsBackgroundTaskMode();
  }
});

add_task(async function finish() {
  await doTestFinish();
});
