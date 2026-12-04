/* Any copyright is dedicated to the Public Domain.
   http://creativecommons.org/publicdomain/zero/1.0/ */

"use strict";

ChromeUtils.defineESModuleGetters(this, {
  NimbusFeatures: "resource://nimbus/ExperimentAPI.sys.mjs",
  NimbusTestUtils: "resource://testing-common/NimbusTestUtils.sys.mjs",
});

const PREF = "places.pageLanguage.featureGate";
const TELEMETRY_PREF = "places.pageLanguage.telemetry.enabled";

NimbusTestUtils.init(this);

add_setup(async function () {
  const { cleanup } = await NimbusTestUtils.setupTest();
  registerCleanupFunction(cleanup);
});

add_task(async function test_nimbus_sets_prefs() {
  const defaults = Services.prefs.getDefaultBranch("");
  defaults.setBoolPref(PREF, true);
  defaults.setBoolPref(TELEMETRY_PREF, false);

  const doCleanup = await NimbusTestUtils.enrollWithFeatureConfig({
    featureId: NimbusFeatures.placesPageLanguage.featureId,
    value: { enabled: false, telemetryEnabled: true },
  });
  Assert.ok(!Services.prefs.getBoolPref(PREF), "Nimbus disabled the feature");
  Assert.ok(
    Services.prefs.getBoolPref(TELEMETRY_PREF),
    "Nimbus enabled telemetry"
  );

  await doCleanup();
  Assert.ok(Services.prefs.getBoolPref(PREF), "The feature pref is restored");
  Assert.ok(
    !Services.prefs.getBoolPref(TELEMETRY_PREF),
    "The telemetry pref is restored"
  );
});
