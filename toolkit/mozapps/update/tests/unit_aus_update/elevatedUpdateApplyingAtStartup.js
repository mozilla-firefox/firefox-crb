/* Any copyright is dedicated to the Public Domain.
 * https://creativecommons.org/publicdomain/zero/1.0/ */

/**
 * Tests that an update that the macOS privileged helper is still applying at
 * startup is left in place for the helper, and that it is cleaned up as before
 * when the helper isn't applying an update.
 */

let gIsElevatedUpdateInProgress = false;

add_setup(async function setup() {
  setupTestCommon();

  let cid = MockRegistrar.register("@mozilla.org/updates/update-processor;1", {
    isElevatedUpdateInProgress: () => gIsElevatedUpdateInProgress,
    QueryInterface: ChromeUtils.generateQI(["nsIUpdateProcessor"]),
  });
  registerCleanupFunction(() => MockRegistrar.unregister(cid));
});

async function startWithApplyingStatus() {
  let patches = getLocalPatchString({ state: STATE_PENDING_ELEVATE });
  writeUpdatesToXMLFile(
    getLocalUpdatesXMLString(
      getLocalUpdateString({ appVersion: "2" }, patches)
    ),
    true
  );
  writeFile(getUpdateDirFile(FILE_UPDATE_MAR, DIR_PATCH), "test mar contents");
  writeStatusFile(STATE_APPLYING);

  await reloadUpdateManagerData();
  await testPostUpdateProcessing();
}

add_task(async function testUpdateIsKeptWhileHelperApplies() {
  gIsElevatedUpdateInProgress = true;
  await startWithApplyingStatus();

  Assert.ok(
    await gUpdateManager.getReadyUpdate(),
    "the update should still be ready"
  );
  Assert.ok(
    getUpdateDirFile(FILE_UPDATE_MAR, DIR_PATCH).exists(),
    "the update's files should be left in place"
  );
  Assert.equal(
    readStatusFile(),
    STATE_APPLYING,
    "the status file should be left to the helper"
  );
  Assert.equal(
    gAUS.currentState,
    Ci.nsIApplicationUpdateService.STATE_PENDING,
    "a restart should be pending"
  );
});

add_task(async function testUpdateIsCleanedUpWithoutHelper() {
  gIsElevatedUpdateInProgress = false;
  await startWithApplyingStatus();

  Assert.ok(
    !(await gUpdateManager.getReadyUpdate()),
    "the update should be cleaned up"
  );
  Assert.ok(
    !getUpdateDirFile(FILE_UPDATE_MAR, DIR_PATCH).exists(),
    "the update's files should be removed"
  );
  Assert.equal(
    gAUS.currentState,
    Ci.nsIApplicationUpdateService.STATE_IDLE,
    "no update should be pending"
  );

  await doTestFinish();
});
