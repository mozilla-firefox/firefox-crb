/* Any copyright is dedicated to the Public Domain.
   https://creativecommons.org/publicdomain/zero/1.0/ */

"use strict";

// Interacting with a setting must record telemetry under the pane it's shown
// in, i.e. the matching Glean.browserUiInteraction.preferencesPane* metric.

async function resetTelemetry() {
  await Services.fog.testFlushAllChildren();
  Services.fog.testResetFOG();
}

registerCleanupFunction(resetTelemetry);

add_task(
  async function test_useSmoothScrolling_records_in_accessibility_bucket() {
    await resetTelemetry();

    let tab = await openPrefsTab("accessibility");
    let doc = tab.linkedBrowser.contentDocument;

    await TestUtils.waitForCondition(
      () => doc.getElementById("useSmoothScrolling"),
      "useSmoothScrolling rendered"
    );
    doc.getElementById("useSmoothScrolling").click();

    await TestUtils.waitForCondition(
      () =>
        Glean.browserUiInteraction.preferencesPaneAccessibility.useSmoothScrolling?.testGetValue() >=
        1,
      "useSmoothScrolling recorded in accessibility bucket"
    );
    Assert.greaterOrEqual(
      Glean.browserUiInteraction.preferencesPaneAccessibility.useSmoothScrolling.testGetValue(),
      1,
      "useSmoothScrolling interaction recorded in preferencesPaneAccessibility"
    );

    BrowserTestUtils.removeTab(gBrowser.selectedTab);
  }
);
