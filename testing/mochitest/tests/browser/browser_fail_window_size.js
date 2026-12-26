/* Any copyright is dedicated to the Public Domain.
 * http://creativecommons.org/publicdomain/zero/1.0/ */

"use strict";

// The harness fails this test because it doesn't restore the window size.
add_task(async function leaveWindowResized() {
  let resized = BrowserTestUtils.waitForEvent(window, "resize");
  window.resizeTo(600, 500);
  await resized;
  Assert.less(window.outerWidth, 700, "The window is small");
});
