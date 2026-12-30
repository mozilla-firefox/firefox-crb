/* Any copyright is dedicated to the Public Domain.
   http://creativecommons.org/publicdomain/zero/1.0/ */

/**
 * The collapsed sweep (README.md, "The sweep") for canvases in a dedicated worker.
 */

"use strict";

requestLongerTimeout(20);

add_task(async function test_core_dedicated_worker() {
  await runCoreSweep({ global: "dedicated-worker" });
});
