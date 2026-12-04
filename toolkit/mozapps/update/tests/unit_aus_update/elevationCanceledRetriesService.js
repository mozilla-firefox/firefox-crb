/* Any copyright is dedicated to the Public Domain.
 * http://creativecommons.org/publicdomain/zero/1.0/
 */

/**
 * Tests that declining elevation retries the same update with the Maintenance
 * Service.
 */

const ELEVATION_CANCELED = 9;

add_setup(
  { skip_if: () => !AppConstants.MOZ_MAINTENANCE_SERVICE },
  async function setup() {
    setupTestCommon();
    Services.prefs.setBoolPref(PREF_APP_UPDATE_SERVICE_ENABLED, true);
    registerCleanupFunction(() => {
      Services.prefs.clearUserPref(PREF_APP_UPDATE_SERVICE_ENABLED);
      Services.prefs.clearUserPref("app.update.elevate.attempts");
    });
  }
);

add_task(
  { skip_if: () => !AppConstants.MOZ_MAINTENANCE_SERVICE },
  async function testElevationCanceledRetriesService() {
    const patches = getLocalPatchString({
      type: "complete",
      state: STATE_PENDING_SVC,
    });
    writeUpdatesToXMLFile(
      getLocalUpdatesXMLString(getLocalUpdateString({}, patches)),
      true
    );
    writeFile(
      getUpdateDirFile(FILE_UPDATE_MAR, DIR_PATCH),
      "test mar contents"
    );

    // More than app.update.elevate.maxAttempts, to also cover the case where
    // the user is asked to update manually.
    for (let i = 1; i <= 4; i++) {
      writeStatusFile(
        STATE_FAILED + STATE_FAILED_DELIMETER + ELEVATION_CANCELED
      );

      await reloadUpdateManagerData();
      await testPostUpdateProcessing();

      const update = await gUpdateManager.getReadyUpdate();
      Assert.ok(update, `Declined elevation ${i} should keep the update ready`);
      Assert.equal(
        update.state,
        STATE_PENDING_SVC,
        `Declined elevation ${i} should retry the update with the service`
      );
      Assert.equal(
        readStatusFile(),
        STATE_PENDING_SVC,
        `Declined elevation ${i} should write the pending-service state to the status file`
      );
    }

    await doTestFinish();
  }
);
