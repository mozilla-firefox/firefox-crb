/* Any copyright is dedicated to the Public Domain.
 * http://creativecommons.org/publicdomain/zero/1.0/ */

"use strict";

// The harness fails this test because it leaves an element in the window.
add_task(async function leaveElement() {
  let div = document.createElement("div");
  div.id = "leftover-element";
  div.style.height = "100px";
  document.body.append(div);
  ok(div.getBoundingClientRect().height, "The element takes up space");
});
