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
  registerCleanupFunction(async () => {
    await EnterprisePolicyTesting.setupPolicyEngineWithJson("");
    Services.prefs.unlockPref(SERVICE_ENABLED_PREF);
    Services.prefs.clearUserPref(SERVICE_ENABLED_PREF);
    Services.prefs.clearUserPref(SERVICE_ERRORS_PREF);
    Services.prefs.clearUserPref(SERVICE_MIGRATED_PREF);
    Services.prefs.clearUserPref("browser.migration.version");
  });
});

function testMigration({
  enabled,
  isNewProfile = false,
  expectReenabled,
  message,
}) {
  Services.fog.testResetFOG();
  if (enabled !== undefined) {
    Services.prefs.setBoolPref(SERVICE_ENABLED_PREF, enabled);
  }
  Services.prefs.setIntPref(SERVICE_ERRORS_PREF, 3);

  ProfileDataUpgrader.reenableMaintenanceService(isNewProfile);

  if (expectReenabled) {
    Assert.ok(!Services.prefs.prefHasUserValue(SERVICE_ENABLED_PREF), message);
  } else if (enabled === undefined) {
    Assert.ok(Services.prefs.prefHasUserValue(SERVICE_ENABLED_PREF), message);
  } else {
    Assert.equal(
      Services.prefs.getBoolPref(SERVICE_ENABLED_PREF),
      enabled,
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
}

add_task(async function test_reenables_disabled_service() {
  testMigration({
    enabled: false,
    expectReenabled: true,
    message: "A disabled service should be enabled again",
  });
});

add_task(async function test_keeps_enabled_service() {
  testMigration({
    enabled: true,
    expectReenabled: false,
    message: "An enabled service should stay as is",
  });
});

add_task(async function test_skips_new_profile() {
  testMigration({
    enabled: false,
    isNewProfile: true,
    expectReenabled: false,
    message: "A new profile should be left alone",
  });
});

add_task(async function test_skips_locked_pref() {
  const defaultBranch = Services.prefs.getDefaultBranch("");
  const originalDefault = defaultBranch.getBoolPref(SERVICE_ENABLED_PREF, true);
  // The count wrote this user value before the policy locked the pref.
  Services.prefs.setBoolPref(SERVICE_ENABLED_PREF, false);
  await EnterprisePolicyTesting.setupPolicyEngineWithJson({
    policies: {
      Preferences: {
        [SERVICE_ENABLED_PREF]: { Value: false, Status: "locked" },
      },
    },
  });
  Assert.ok(
    Services.prefs.prefIsLocked(SERVICE_ENABLED_PREF),
    "The policy should lock the pref"
  );

  testMigration({
    expectReenabled: false,
    message: "A user value under a pref locked by a policy should be kept",
  });

  await EnterprisePolicyTesting.setupPolicyEngineWithJson("");
  Services.prefs.unlockPref(SERVICE_ENABLED_PREF);
  defaultBranch.setBoolPref(SERVICE_ENABLED_PREF, originalDefault);
});

add_task(async function test_skips_pref_set_by_policy() {
  await EnterprisePolicyTesting.setupPolicyEngineWithJson({
    policies: {
      Preferences: {
        [SERVICE_ENABLED_PREF]: { Value: false, Status: "user" },
      },
    },
  });
  Assert.ok(
    Services.prefs.prefHasUserValue(SERVICE_ENABLED_PREF),
    "The policy should set a user value"
  );

  testMigration({
    enabled: false,
    expectReenabled: false,
    message: "A pref set by an enterprise policy should be left alone",
  });
});

add_task(async function test_clears_user_value_over_policy_default() {
  const defaultBranch = Services.prefs.getDefaultBranch("");
  const originalDefault = defaultBranch.getBoolPref(SERVICE_ENABLED_PREF, true);
  // The count wrote this user value before the policy changed the default.
  Services.prefs.setBoolPref(SERVICE_ENABLED_PREF, false);
  await EnterprisePolicyTesting.setupPolicyEngineWithJson({
    policies: {
      Preferences: {
        [SERVICE_ENABLED_PREF]: { Value: false, Status: "default" },
      },
    },
  });
  Assert.ok(
    Services.prefs.prefHasUserValue(SERVICE_ENABLED_PREF),
    "The user value should survive the policy default"
  );

  testMigration({
    expectReenabled: true,
    message: "A user value hiding a policy default should be cleared",
  });

  await EnterprisePolicyTesting.setupPolicyEngineWithJson("");
  defaultBranch.setBoolPref(SERVICE_ENABLED_PREF, originalDefault);
});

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
      !Services.prefs.getBoolPref(SERVICE_ENABLED_PREF),
      "Later startups should keep a service disabled by hand"
    );
  }
);
