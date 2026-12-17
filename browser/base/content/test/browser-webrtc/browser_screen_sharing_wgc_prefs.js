/* Any copyright is dedicated to the Public Domain.
 * http://creativecommons.org/publicdomain/zero/1.0/ */

"use strict";

ChromeUtils.defineESModuleGetters(this, {
  ExperimentAPI: "resource://nimbus/ExperimentAPI.sys.mjs",
  NimbusTestUtils: "resource://testing-common/NimbusTestUtils.sys.mjs",
});

const WINDOW_PREF = "media.webrtc.capture.window.allow-wgc";
const SCREEN_PREF = "media.webrtc.capture.screen.allow-wgc";
const ALL_WGC = {
  enabled: true,
  windowCaptureWgc: true,
  screenCaptureWgc: true,
};

const defaultBranch = Services.prefs.getDefaultBranch("");
const originalDefaults = {
  window: defaultBranch.getBoolPref(WINDOW_PREF, false),
  screen: defaultBranch.getBoolPref(SCREEN_PREF, false),
};

function resetPrefs() {
  for (const pref of [WINDOW_PREF, SCREEN_PREF]) {
    Services.prefs.clearUserPref(pref);
    defaultBranch.setBoolPref(pref, false);
  }
}

function enroll(value, slug) {
  return NimbusTestUtils.enrollWithFeatureConfig(
    { featureId: "screenSharing", value },
    { slug }
  );
}

add_setup(async function () {
  await ExperimentAPI.ready();

  registerCleanupFunction(() => {
    Services.prefs.clearUserPref(WINDOW_PREF);
    Services.prefs.clearUserPref(SCREEN_PREF);
    defaultBranch.setBoolPref(WINDOW_PREF, originalDefaults.window);
    defaultBranch.setBoolPref(SCREEN_PREF, originalDefaults.screen);
  });
});

add_task(function test_nightly_default() {
  Assert.equal(
    originalDefaults.window,
    AppConstants.NIGHTLY_BUILD,
    "Window WGC is on by default only on Nightly"
  );
  Assert.equal(
    originalDefaults.screen,
    AppConstants.NIGHTLY_BUILD,
    "Screen WGC is on by default only on Nightly"
  );
});

add_task(async function test_enroll_sets_defaults() {
  resetPrefs();
  const doCleanup = await enroll(ALL_WGC);

  Assert.ok(defaultBranch.getBoolPref(WINDOW_PREF), "Window WGC default on");
  Assert.ok(defaultBranch.getBoolPref(SCREEN_PREF), "Screen WGC default on");
  Assert.ok(!Services.prefs.prefHasUserValue(WINDOW_PREF), "No user value");
  Assert.ok(!Services.prefs.prefHasUserValue(SCREEN_PREF), "No user value");

  await doCleanup();
});

add_task(async function test_unenroll_restores_defaults() {
  resetPrefs();
  const doCleanup = await enroll(ALL_WGC);
  await doCleanup();

  Assert.ok(!defaultBranch.getBoolPref(WINDOW_PREF), "Window default restored");
  Assert.ok(!defaultBranch.getBoolPref(SCREEN_PREF), "Screen default restored");
});

add_task(async function test_user_value_wins() {
  resetPrefs();
  Services.prefs.setBoolPref(WINDOW_PREF, true);
  const slug = "screen-sharing-wgc-user-value";
  const doCleanup = await enroll(
    { enabled: true, windowCaptureWgc: false, screenCaptureWgc: true },
    slug
  );

  Assert.ok(
    Services.prefs.getBoolPref(WINDOW_PREF),
    "A user value beats the Nimbus default"
  );
  Assert.ok(
    Services.prefs.getBoolPref(SCREEN_PREF),
    "A pref without a user value follows Nimbus"
  );
  Assert.ok(
    ExperimentAPI.manager.store.get(slug)?.active,
    "A user value set before enrolling doesn't unenroll"
  );

  await doCleanup();
  Services.prefs.clearUserPref(WINDOW_PREF);
});

add_task(async function test_enabled_alone_does_not_flip_wgc() {
  resetPrefs();
  const doCleanup = await enroll({ enabled: true });

  Assert.ok(!defaultBranch.getBoolPref(WINDOW_PREF), "Window WGC stays off");
  Assert.ok(!defaultBranch.getBoolPref(SCREEN_PREF), "Screen WGC stays off");

  await doCleanup();
});
