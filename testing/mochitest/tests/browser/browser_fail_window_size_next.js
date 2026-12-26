/* Any copyright is dedicated to the Public Domain.
 * http://creativecommons.org/publicdomain/zero/1.0/ */

"use strict";

// Runs after browser_fail_window_size.js, whose resize the harness should have
// undone.
add_task(async function windowSizeIsRestored() {
  Assert.greater(window.outerWidth, 700, "The window has its initial size");
});
