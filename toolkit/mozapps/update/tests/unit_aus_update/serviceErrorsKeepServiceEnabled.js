/* Any copyright is dedicated to the Public Domain.
 * http://creativecommons.org/publicdomain/zero/1.0/
 */

/**
 * Tests that Maintenance Service errors, however many of them happen over
 * successive updates, make the update fall back to installing without the
 * service, but never disable the service for future updates.
 */

add_setup(
  { skip_if: () => !AppConstants.MOZ_MAINTENANCE_SERVICE },
  async function setup() {
    setupTestCommon();
    Services.prefs.setBoolPref(PREF_APP_UPDATE_SERVICE_ENABLED, true);
    registerCleanupFunction(() => {
      Services.prefs.clearUserPref(PREF_APP_UPDATE_SERVICE_ENABLED);
    });
  }
);

add_task(
  { skip_if: () => !AppConstants.MOZ_MAINTENANCE_SERVICE },
  async function testServiceErrorsKeepServiceEnabled() {
    // More than the 10 errors after which the service used to be disabled.
    for (let i = 1; i <= 15; i++) {
      const patches = getLocalPatchString({
        type: "complete",
        state: STATE_PENDING_SVC,
      });
      writeUpdatesToXMLFile(
        getLocalUpdatesXMLString(
          getLocalUpdateString({ appVersion: `${i + 1}.0` }, patches)
        ),
        true
      );
      writeFile(
        getUpdateDirFile(FILE_UPDATE_MAR, DIR_PATCH),
        "test mar contents"
      );
      writeStatusFile(STATE_FAILED_SERVICE_COULD_NOT_COPY_UPDATER);

      await reloadUpdateManagerData();
      await testPostUpdateProcessing();

      const update = await gUpdateManager.getReadyUpdate();
      Assert.ok(update, `Service error ${i} should keep the update ready`);
      Assert.equal(
        update.state,
        STATE_PENDING,
        `Service error ${i} should retry the update without the service`
      );
      Assert.equal(
        readStatusFile(),
        STATE_PENDING,
        `Service error ${i} should write the pending state to the status file`
      );
      Assert.ok(
        Services.prefs.getBoolPref(PREF_APP_UPDATE_SERVICE_ENABLED),
        `Service error ${i} should not disable the service`
      );
    }

    await doTestFinish();
  }
);
