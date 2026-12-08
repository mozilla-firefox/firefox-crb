/* Any copyright is dedicated to the Public Domain.
   http://creativecommons.org/publicdomain/zero/1.0/ */

"use strict";

const { OnDeviceModelManager } = ChromeUtils.importESModule(
  "moz-src:///browser/components/preferences/OnDeviceModelManager.sys.mjs"
);

const features = Object.values(OnDeviceModelManager.features);

registerCleanupFunction(() => {
  Services.prefs.clearUserPref("browser.ai.control.default");
  Services.prefs.clearUserPref("extensions.ml.enabled");
  for (let feature of features) {
    Services.prefs.clearUserPref(OnDeviceModelManager.getFeaturePref(feature));
    for (let pref of OnDeviceModelManager.prefsByFeature.get(feature)) {
      Services.prefs.clearUserPref(pref);
    }
  }
});

add_task(async function test_SET_AI_CONTROL_DEFAULT_blocked() {
  Services.fog.testResetFOG();

  await SMATestUtils.executeAndValidateAction({
    type: "SET_AI_CONTROL_DEFAULT",
    data: { state: "blocked" },
  });

  Assert.equal(
    Services.prefs.getStringPref("browser.ai.control.default"),
    "blocked",
    "Global AI control default is blocked"
  );
  Assert.ok(
    !Services.prefs.getBoolPref("extensions.ml.enabled"),
    "Extensions ML is disabled"
  );
  for (let feature of features) {
    Assert.equal(
      Services.prefs.getStringPref(
        OnDeviceModelManager.getFeaturePref(feature)
      ),
      "blocked",
      `${feature} is blocked`
    );
  }

  let events = Glean.browser.globalAiControlToggled.testGetValue();
  Assert.equal(events?.length, 1, "One toggle event recorded");
  Assert.equal(events[0].extra.blocked, "true", "Event records blocked");
});

add_task(async function test_SET_AI_CONTROL_DEFAULT_available() {
  Services.fog.testResetFOG();

  await SMATestUtils.executeAndValidateAction({
    type: "SET_AI_CONTROL_DEFAULT",
    data: { state: "available" },
  });

  Assert.equal(
    Services.prefs.getStringPref("browser.ai.control.default"),
    "available",
    "Global AI control default is available"
  );
  Assert.ok(
    Services.prefs.getBoolPref("extensions.ml.enabled"),
    "Extensions ML is enabled"
  );
  for (let feature of features) {
    Assert.notEqual(
      Services.prefs.getStringPref(
        OnDeviceModelManager.getFeaturePref(feature),
        ""
      ),
      "blocked",
      `${feature} is no longer blocked`
    );
  }

  let events = Glean.browser.globalAiControlToggled.testGetValue();
  Assert.equal(events?.length, 1, "One toggle event recorded");
  Assert.equal(events[0].extra.blocked, "false", "Event records available");
});

add_task(async function test_SET_AI_CONTROL_DEFAULT_invalid_state() {
  await Assert.rejects(
    SpecialMessageActions.handleAction(
      { type: "SET_AI_CONTROL_DEFAULT", data: { state: "invalidOption" } },
      gBrowser
    ),
    /Invalid AI control state: invalidOption/,
    "Rejects an unknown state"
  );
});
