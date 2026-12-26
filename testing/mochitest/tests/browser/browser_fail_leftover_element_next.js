/* Any copyright is dedicated to the Public Domain.
 * http://creativecommons.org/publicdomain/zero/1.0/ */

"use strict";

// Runs after browser_fail_leftover_element.js, whose element the harness should
// have removed.
add_task(async function elementIsGone() {
  ok(
    !document.getElementById("leftover-element"),
    "The element is gone when the test starts"
  );
});
