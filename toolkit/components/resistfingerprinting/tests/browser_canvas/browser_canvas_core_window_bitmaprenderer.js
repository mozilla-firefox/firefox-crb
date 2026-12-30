/* Any copyright is dedicated to the Public Domain.
   http://creativecommons.org/publicdomain/zero/1.0/ */

/**
 * The collapsed sweep (README.md, "The sweep") for canvases in a window with
 * the bitmaprenderer context.
 */

"use strict";

requestLongerTimeout(20);

add_task(async function test_core_window_bitmaprenderer() {
  await runCoreSweep({ global: "window", context: "bitmaprenderer" });
});
