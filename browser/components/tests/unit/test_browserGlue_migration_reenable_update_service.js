/* Any copyright is dedicated to the Public Domain.
   http://creativecommons.org/publicdomain/zero/1.0/ */

"use strict";

const { AppConstants } = ChromeUtils.importESModule(
  "resource://gre/modules/AppConstants.sys.mjs"
);
const { BrowserGlue } = ChromeUtils.importESModule(
  "moz-src:///browser/components/BrowserGlue.sys.mjs"
);
const { ProfileDataUpgrader } = ChromeUtils.importESModule(
  "moz-src:///browser/components/ProfileDataUpgrader.sys.mjs"
);
const { EnterprisePolicyTesting } = ChromeUtils.importESModule(
  "resource://testing-common/EnterprisePolicyTesting.sys.mjs"
);
const { updateAppInfo } = ChromeUtils.importESModule(
  "resource://testing-common/AppInfo.sys.mjs"
);

const SERVICE_ENABLED_PREF = "app.update.service.enabled";
const SERVICE_ERRORS_PREF = "app.update.service.errors";
const SERVICE_MIGRATED_PREF = "app.update.service.errorsMigrated";

let originalDefault;

add_setup(async () => {
  Services.fog.initializeFOG();
  updateAppInfo({
    name: "XPCShell",
    ID: "xpcshell@tests.mozilla.org",
    version: "48",
    platformVersion: "48",
  });
  Cc["@mozilla.org/enterprisepolicies;1"]
    .getService(Ci.nsIObserver)
    .observe(null, "policies-startup", null);
  originalDefault = Services.prefs
    .getDefaultBranch("")
    .getBoolPref(SERVICE_ENABLED_PREF, true);
});

// The count wrote its user value before the policy was deployed, while a
// user enables the service by hand after.
const CASES = [
  {
    message: "A disabled service should be enabled again",
    userValue: false,
    expectReenabled: true,
  },
  {
    message: "An enabled service should stay as is",
    userValue: true,
    expectReenabled: false,
  },
  {
    message: "A new profile should be left alone",
    userValue: false,
    isNewProfile: true,
    expectReenabled: false,
  },
  {
    message: "A user value under a pref locked by a policy should be kept",
    userValue: false,
    policyStatus: "locked",
    expectReenabled: false,
  },
  {
    message: "A pref set by an enterprise policy should be left alone",
    userValue: false,
    policyStatus: "user",
    expectReenabled: false,
  },
  {
    message: "A user value hiding a policy default should be cleared",
    userValue: false,
    policyStatus: "default",
    expectCleared: true,
  },
  {
    message:
      "A user value enabling the service over a policy default should be kept",
    userValue: true,
    policyStatus: "default",
    userValueAfterPolicy: true,
    expectReenabled: false,
  },
  {
    message: "A policy default without a user value should be left alone",
    policyStatus: "default",
    expectReenabled: false,
  },
];

for (const {
  message,
  userValue,
  isNewProfile = false,
  policyStatus,
  userValueAfterPolicy = false,
  expectReenabled = false,
  expectCleared = expectReenabled,
} of CASES) {
  add_task(async function test_reenableMaintenanceService() {
    Services.fog.testResetFOG();
    const setUserValue = () => {
      if (userValue !== undefined) {
        Services.prefs.setBoolPref(SERVICE_ENABLED_PREF, userValue);
      }
    };
    if (!userValueAfterPolicy) {
      setUserValue();
    }
    if (policyStatus) {
      await EnterprisePolicyTesting.setupPolicyEngineWithJson({
        policies: {
          Preferences: {
            [SERVICE_ENABLED_PREF]: { Value: false, Status: policyStatus },
          },
        },
      });
    }
    if (userValueAfterPolicy) {
      setUserValue();
    }
    Services.prefs.setIntPref(SERVICE_ERRORS_PREF, 3);
    const hadUserValue = Services.prefs.prefHasUserValue(SERVICE_ENABLED_PREF);
    const value = Services.prefs.getBoolPref(SERVICE_ENABLED_PREF, true);

    ProfileDataUpgrader.reenableMaintenanceService(isNewProfile);

    if (expectCleared) {
      Assert.ok(hadUserValue, "The test should start with a user value");
      Assert.deepEqual(
        [
          Services.prefs.prefHasUserValue(SERVICE_ENABLED_PREF),
          Services.prefs.getBoolPref(SERVICE_ENABLED_PREF, true),
        ],
        [false, expectReenabled],
        message
      );
    } else {
      Assert.deepEqual(
        [
          Services.prefs.prefHasUserValue(SERVICE_ENABLED_PREF),
          Services.prefs.getBoolPref(SERVICE_ENABLED_PREF, true),
        ],
        [hadUserValue, value],
        message
      );
    }
    Assert.ok(
      !Services.prefs.prefHasUserValue(SERVICE_ERRORS_PREF),
      "The retired service error count should be cleared"
    );
    Assert.equal(
      Glean.update.autoReenableStagedUpdates.testGetValue()?.length ?? 0,
      expectReenabled ? 1 : 0,
      "Only re-enabling the service should be recorded"
    );

    await EnterprisePolicyTesting.setupPolicyEngineWithJson("");
    Services.prefs.unlockPref(SERVICE_ENABLED_PREF);
    Services.prefs.clearUserPref(SERVICE_ENABLED_PREF);
    Services.prefs
      .getDefaultBranch("")
      .setBoolPref(SERVICE_ENABLED_PREF, originalDefault);
  });
}

add_task(
  { skip_if: () => !AppConstants.MOZ_MAINTENANCE_SERVICE },
  async function test_migrateUI_runs_once() {
    // A version above any migration, so that only the one-time step runs.
    Services.prefs.setIntPref("browser.migration.version", 999999);
    Services.prefs.clearUserPref(SERVICE_MIGRATED_PREF);
    Services.prefs.setBoolPref(SERVICE_ENABLED_PREF, false);

    BrowserGlue.prototype._migrateUI.call({});
    Assert.ok(
      !Services.prefs.prefHasUserValue(SERVICE_ENABLED_PREF),
      "The first startup should enable the service again"
    );
    Assert.ok(
      Services.prefs.getBoolPref(SERVICE_MIGRATED_PREF, false),
      "The migration should be marked as done"
    );

    Services.prefs.setBoolPref(SERVICE_ENABLED_PREF, false);
    BrowserGlue.prototype._migrateUI.call({});
    Assert.ok(
      !Services.prefs.getBoolPref(SERVICE_ENABLED_PREF, true),
      "Later startups should keep a service disabled by hand"
    );
  }
);
