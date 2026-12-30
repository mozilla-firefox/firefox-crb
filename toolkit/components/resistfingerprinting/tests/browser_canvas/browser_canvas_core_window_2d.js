/* Any copyright is dedicated to the Public Domain.
   http://creativecommons.org/publicdomain/zero/1.0/ */

/**
 * The collapsed sweep (README.md, "The sweep") for canvases in a window with
 * the 2d context.
 */

"use strict";

requestLongerTimeout(20);

add_task(async function test_core_window_2d() {
  Services.fog.testResetFOG();
  await runCoreSweep({ global: "window", context: "2d" });

  await Services.fog.testFlushAllChildren();
  Assert.greater(
    Glean.fingerprintingProtection.canvasNoiseCalculateTime2.testGetValue().sum,
    0,
    "Adding canvas noise records its time"
  );
});
