/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

"use strict";

/**
 * Make scripts on the page ignore async (including the implicit async of
 * script-inserted scripts), for sites which depend on their scripts running
 * in order.
 *
 * This must be registered with "isolated": true, since document.ignoreScriptAsync
 * is only exposed to the webcompat addon, not to the page.
 */

if ("ignoreScriptAsync" in document && !document.ignoreScriptAsync) {
  document.ignoreScriptAsync = true;
  window.__webcompat = (window.__webcompat ?? new Set()).add("script async");
}
