/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

"use strict";

const { GeneratedWidgetsFeature } = ChromeUtils.importESModule(
  "moz-src:///browser/components/widgets/GeneratedWidgetsFeature.sys.mjs"
);
const { NimbusTestUtils } = ChromeUtils.importESModule(
  "resource://testing-common/NimbusTestUtils.sys.mjs"
);
const { WidgetManager } = ChromeUtils.importESModule(
  "moz-src:///toolkit/components/widgets/WidgetManager.sys.mjs"
);

const LABS_PREF = "browser.widgets.generated.enabled";
const PROVIDER_PREF = "extensions.widgets.generated.enabled";
const NEWTAB_PREF =
  "browser.newtabpage.activity-stream.widgets.generated.enabled";

add_setup(mockAuthentication);

registerCleanupFunction(() => {
  Services.prefs.clearUserPref("browser.widgets.studio.order");
});

add_task(async function test_opt_in_out_in_keeps_both_prefs() {
  await SpecialPowers.pushPrefEnv({
    clear: [[LABS_PREF], [PROVIDER_PREF], [NEWTAB_PREF]],
  });
  Services.prefs.clearUserPref(BADGE_PREF);
  let cleanupEnrollment;
  try {
    GeneratedWidgetsFeature.init();
    ok(
      !Services.prefs.getBoolPref(PROVIDER_PREF, false),
      "Initialization leaves the provider off without Labs"
    );
    ok(
      !Services.prefs.getBoolPref(NEWTAB_PREF, false),
      "Initialization leaves widgets off on New Tab without Labs"
    );

    cleanupEnrollment = await NimbusTestUtils.enrollWithFeatureConfig(
      { featureId: "generatedWidgets", value: { enabled: true } },
      { slug: "custom-widgets-labs-prefs" }
    );
    await TestUtils.waitForCondition(
      () => Services.prefs.getBoolPref(PROVIDER_PREF, false),
      "Opting in enables the provider"
    );
    ok(
      Services.prefs.getBoolPref(NEWTAB_PREF, false),
      "Opting in enables widgets on New Tab"
    );
    await TestUtils.waitForCondition(
      () => Services.prefs.getBoolPref(BADGE_PREF, false),
      "Opting in badges the Custom Widgets sidebar"
    );

    let id = await installGeneratedWidget({ name: "Widget A" });
    await cleanupEnrollment();
    cleanupEnrollment = null;
    await TestUtils.waitForCondition(
      () => !Services.prefs.prefHasUserValue(BADGE_PREF),
      "Opting out clears the badge"
    );
    ok(
      !Services.prefs.getBoolPref(LABS_PREF, false),
      "Opting out clears the Labs pref"
    );
    ok(
      Services.prefs.getBoolPref(PROVIDER_PREF, false),
      "Opting out keeps the provider enabled"
    );
    ok(
      Services.prefs.getBoolPref(NEWTAB_PREF, false),
      "Opting out keeps widgets enabled on New Tab"
    );
    ok(WidgetManager.getWidgetByID(id), "The widget remains registered");

    cleanupEnrollment = await NimbusTestUtils.enrollWithFeatureConfig(
      { featureId: "generatedWidgets", value: { enabled: true } },
      { slug: "custom-widgets-labs-prefs" }
    );
    ok(
      Services.prefs.getBoolPref(PROVIDER_PREF, false),
      "Opting in again keeps the provider enabled"
    );
    ok(
      Services.prefs.getBoolPref(NEWTAB_PREF, false),
      "Opting in again keeps widgets enabled on New Tab"
    );
    await TestUtils.waitForCondition(
      () => Services.prefs.getBoolPref(BADGE_PREF, false),
      "Opting in again badges it again"
    );
    let panel = await openWidgetsSidebar();
    await TestUtils.waitForCondition(
      () => panel.querySelector(`moz-widget[widget-id="${id}"]`),
      "Widget Studio shows the same widget after opting in again"
    );
    await TestUtils.waitForCondition(
      () => !Services.prefs.getBoolPref(BADGE_PREF, false),
      "Opening the panel clears the badge"
    );
  } finally {
    SidebarController.hide();
    await cleanupEnrollment?.();
    await SpecialPowers.popPrefEnv();
    await clearBadgePref();
  }
});

add_task(async function test_opt_in_shows_toolbar_dot_in_new_window() {
  await SpecialPowers.pushPrefEnv({
    clear: [[LABS_PREF], [PROVIDER_PREF], [NEWTAB_PREF]],
    set: [["sidebar.verticalTabs", false]],
  });
  Services.prefs.clearUserPref(BADGE_PREF);
  let win;
  let cleanupEnrollment;
  try {
    GeneratedWidgetsFeature.init();
    win = await BrowserTestUtils.openNewBrowserWindow();
    await SidebarTestUtils.waitForTabstripOrientation(win, "horizontal");
    await SidebarTestUtils.ensureLauncherHidden(win);
    let hasDot = () =>
      win.document
        .getElementById("sidebar-button")
        .querySelector(".toolbarbutton-badge")
        .classList.contains("feature-callout");
    cleanupEnrollment = await NimbusTestUtils.enrollWithFeatureConfig(
      { featureId: "generatedWidgets", value: { enabled: true } },
      { slug: "custom-widgets-labs-prefs" }
    );
    await TestUtils.waitForCondition(
      hasDot,
      "Opting in shows the toolbar dot in a window opened after startup"
    );
    await cleanupEnrollment();
    cleanupEnrollment = null;
    await TestUtils.waitForCondition(
      () => !hasDot(),
      "Opting out removes the toolbar dot"
    );
    cleanupEnrollment = await NimbusTestUtils.enrollWithFeatureConfig(
      { featureId: "generatedWidgets", value: { enabled: true } },
      { slug: "custom-widgets-labs-prefs" }
    );
    await TestUtils.waitForCondition(
      hasDot,
      "Opting in again shows the toolbar dot in a window opened after startup"
    );
  } finally {
    if (win) {
      await BrowserTestUtils.closeWindow(win);
    }
    await cleanupEnrollment?.();
    await SpecialPowers.popPrefEnv();
    await clearBadgePref();
  }
});

add_task(async function test_opt_in_shows_toolbar_dot_in_open_window() {
  SidebarTestUtils.restoreStateAtCleanup(window);
  await SpecialPowers.pushPrefEnv({
    clear: [[LABS_PREF], [PROVIDER_PREF], [NEWTAB_PREF]],
    set: [["sidebar.verticalTabs", false]],
  });
  Services.prefs.clearUserPref(BADGE_PREF);
  let cleanupEnrollment;
  try {
    GeneratedWidgetsFeature.init();
    await SidebarTestUtils.waitForTabstripOrientation(window, "horizontal");
    await SidebarTestUtils.ensureLauncherHidden(window);
    cleanupEnrollment = await NimbusTestUtils.enrollWithFeatureConfig(
      { featureId: "generatedWidgets", value: { enabled: true } },
      { slug: "custom-widgets-labs-prefs" }
    );
    await TestUtils.waitForCondition(
      () =>
        document
          .getElementById("sidebar-button")
          .querySelector(".toolbarbutton-badge")
          .classList.contains("feature-callout"),
      "Opting in shows the toolbar dot in a window that was open at startup"
    );
  } finally {
    await cleanupEnrollment?.();
    await SpecialPowers.popPrefEnv();
    await SidebarTestUtils.restoreToInitialState(window);
    await clearBadgePref();
  }
});

add_task(async function test_init_acts_on_current_value() {
  await SpecialPowers.pushPrefEnv({
    clear: [[LABS_PREF], [PROVIDER_PREF], [NEWTAB_PREF]],
  });
  try {
    Services.prefs.setBoolPref(LABS_PREF, true);
    await clearBadgePref();
    Services.prefs.clearUserPref(PROVIDER_PREF);
    Services.prefs.clearUserPref(NEWTAB_PREF);
    GeneratedWidgetsFeature.init();
    await TestUtils.waitForTick();
    ok(
      !Services.prefs.prefHasUserValue(BADGE_PREF),
      "Initialization doesn't badge an existing opt-in"
    );
    ok(
      Services.prefs.getBoolPref(PROVIDER_PREF, false),
      "Initialization enables the provider for an existing opt-in"
    );
    ok(
      Services.prefs.getBoolPref(NEWTAB_PREF, false),
      "Initialization enables widgets on New Tab for an existing opt-in"
    );

    Services.prefs.clearUserPref(PROVIDER_PREF);
    Services.prefs.clearUserPref(NEWTAB_PREF);
    GeneratedWidgetsFeature.init();
    await TestUtils.waitForTick();
    ok(
      !Services.prefs.prefHasUserValue(BADGE_PREF),
      "Initialization doesn't badge an existing opt-in"
    );
    ok(
      Services.prefs.getBoolPref(PROVIDER_PREF, false),
      "Repeated initialization enables the provider again"
    );
    ok(
      Services.prefs.getBoolPref(NEWTAB_PREF, false),
      "Repeated initialization enables widgets on New Tab again"
    );
  } finally {
    await SpecialPowers.popPrefEnv();
    await clearBadgePref();
  }
});

add_task(function test_startup_category_registered() {
  is(
    Services.catMan.getCategoryEntry(
      "browser-idle-startup",
      "moz-src:///browser/components/widgets/GeneratedWidgetsFeature.sys.mjs"
    ),
    "GeneratedWidgetsFeature.init",
    "The feature initializes at idle startup"
  );
});
