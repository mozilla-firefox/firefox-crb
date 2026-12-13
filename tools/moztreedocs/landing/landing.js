/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

"use strict";

const OS_LABELS = {
  unix: "Show the Linux and macOS instructions",
  windows: "Show the Windows instructions",
};

function showBuildInstructions(os) {
  for (const block of document.querySelectorAll(".build .os")) {
    block.hidden = block.dataset.os !== os;
  }
  const other = os === "windows" ? "unix" : "windows";
  const button = document.querySelector(".os-switch");
  button.textContent = OS_LABELS[other];
  button.onclick = () => showBuildInstructions(other);
  button.hidden = false;
}

const platform = navigator.userAgentData?.platform || navigator.platform;
showBuildInstructions(/^win/i.test(platform) ? "windows" : "unix");
