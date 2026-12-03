/* Any copyright is dedicated to the Public Domain.
 * http://creativecommons.org/publicdomain/zero/1.0/ */

"use strict";

ChromeUtils.defineESModuleGetters(this, {
  ExperimentAPI: "resource://nimbus/ExperimentAPI.sys.mjs",
  NimbusFeatures: "resource://nimbus/ExperimentAPI.sys.mjs",
  NimbusTestUtils: "resource://testing-common/NimbusTestUtils.sys.mjs",
});

const DEFAULT_INFOBAR_ENABLED_PREF = "browser.aboutpdf.defaultInfoBar.enabled";
const DEFAULT_INFOBAR_IMPRESSION_LIMIT_PREF =
  "browser.aboutpdf.defaultInfoBar.impressionLimit";
const DEFAULT_INFOBAR_IMPRESSION_COUNT_PREF =
  "browser.aboutpdf.defaultInfoBar.impressionCount";

const feature = () => NimbusFeatures.pdfDefaultInfoBar;

add_setup(async function () {
  await ExperimentAPI.ready();
});

add_task(async function test_prefs_declared_with_defaults() {
  const defaults = Services.prefs.getDefaultBranch("");
  Assert.equal(
    defaults.getPrefType(DEFAULT_INFOBAR_ENABLED_PREF),
    Ci.nsIPrefBranch.PREF_BOOL,
    "The enabled pref is declared as a bool"
  );
  Assert.equal(
    defaults.getBoolPref(DEFAULT_INFOBAR_ENABLED_PREF),
    false,
    "The info bar is disabled by default"
  );
  Assert.equal(
    defaults.getIntPref(DEFAULT_INFOBAR_IMPRESSION_LIMIT_PREF),
    3,
    "The impression limit defaults to 3"
  );
  Assert.equal(
    defaults.getIntPref(DEFAULT_INFOBAR_IMPRESSION_COUNT_PREF),
    0,
    "The impression count defaults to 0"
  );
});

add_task(async function test_unenrolled_variables_use_fallback_prefs() {
  Assert.strictEqual(
    feature().getVariable("enabled"),
    false,
    "enabled falls back to its pref default"
  );
  Assert.strictEqual(
    feature().getVariable("impressionLimit"),
    3,
    "impressionLimit falls back to its pref default"
  );
  Assert.deepEqual(
    Object.keys(feature().getAllVariables()).sort(),
    ["enabled", "impressionLimit"],
    "The impression count is not a Nimbus variable"
  );
});

add_task(async function test_fallback_prefs_drive_variables() {
  await SpecialPowers.pushPrefEnv({
    set: [
      [DEFAULT_INFOBAR_ENABLED_PREF, true],
      [DEFAULT_INFOBAR_IMPRESSION_LIMIT_PREF, 7],
    ],
  });

  Assert.strictEqual(
    feature().getVariable("enabled"),
    true,
    "enabled follows its fallback pref"
  );
  Assert.strictEqual(
    feature().getVariable("impressionLimit"),
    7,
    "impressionLimit follows its fallback pref"
  );

  await SpecialPowers.popPrefEnv();

  Assert.strictEqual(
    feature().getVariable("enabled"),
    false,
    "enabled returns to the default once the pref is reset"
  );
  Assert.strictEqual(
    feature().getVariable("impressionLimit"),
    3,
    "impressionLimit returns to the default once the pref is reset"
  );
});

add_task(async function test_experiment_overrides_fallback_prefs() {
  await SpecialPowers.pushPrefEnv({
    set: [[DEFAULT_INFOBAR_IMPRESSION_LIMIT_PREF, 7]],
  });

  const doCleanup = await NimbusTestUtils.enrollWithFeatureConfig({
    featureId: feature().featureId,
    value: { enabled: true, impressionLimit: 5 },
  });

  Assert.strictEqual(
    feature().getVariable("enabled"),
    true,
    "The experiment enables the info bar"
  );
  Assert.strictEqual(
    feature().getVariable("impressionLimit"),
    5,
    "The experiment value wins over the user-set pref"
  );
  Assert.ok(
    !Services.prefs.prefHasUserValue(DEFAULT_INFOBAR_ENABLED_PREF),
    "Enrollment does not write the fallback pref"
  );
  Assert.equal(
    Services.prefs.getIntPref(DEFAULT_INFOBAR_IMPRESSION_LIMIT_PREF),
    7,
    "Enrollment leaves the user-set limit pref untouched"
  );

  await doCleanup();

  Assert.strictEqual(
    feature().getVariable("enabled"),
    false,
    "enabled falls back to the pref after unenrollment"
  );
  Assert.strictEqual(
    feature().getVariable("impressionLimit"),
    7,
    "impressionLimit falls back to the user-set pref after unenrollment"
  );

  await SpecialPowers.popPrefEnv();
});

add_task(async function test_control_branch_can_disable() {
  await SpecialPowers.pushPrefEnv({
    set: [[DEFAULT_INFOBAR_ENABLED_PREF, true]],
  });

  const doCleanup = await NimbusTestUtils.enrollWithFeatureConfig({
    featureId: feature().featureId,
    value: { enabled: false },
  });

  Assert.strictEqual(
    feature().getVariable("enabled"),
    false,
    "An enrollment setting enabled to false wins over the pref"
  );
  Assert.strictEqual(
    feature().getVariable("impressionLimit"),
    3,
    "Variables missing from the enrollment fall back to their pref"
  );

  await doCleanup();
  await SpecialPowers.popPrefEnv();
});

add_task(async function test_rollout_overrides_fallback_prefs() {
  const doCleanup = await NimbusTestUtils.enrollWithFeatureConfig(
    {
      featureId: feature().featureId,
      value: { enabled: true, impressionLimit: 1 },
    },
    { isRollout: true }
  );

  Assert.strictEqual(
    feature().getVariable("enabled"),
    true,
    "The rollout enables the info bar"
  );
  Assert.strictEqual(
    feature().getVariable("impressionLimit"),
    1,
    "The rollout sets the impression limit"
  );

  await doCleanup();

  Assert.strictEqual(
    feature().getVariable("enabled"),
    false,
    "enabled falls back to the default after the rollout ends"
  );
  Assert.strictEqual(
    feature().getVariable("impressionLimit"),
    3,
    "impressionLimit falls back to the default after the rollout ends"
  );
});
