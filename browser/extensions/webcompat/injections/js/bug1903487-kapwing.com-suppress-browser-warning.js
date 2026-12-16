/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

"use strict";

/**
 * Bug 1903487 - kapwing.com - Unsupported browser warning
 *
 * The Kapwing editor shows a "please consider switching to the Google Chrome
 * Browser" toast to every non-Chrome browser, unless the user dismissed it in
 * the last 14 days (tracked by the BROWSER_COOLDOWN_DATE localStorage key).
 * We set that key, just as dismissing the toast would, so it is not shown.
 */

const KEY = "BROWSER_COOLDOWN_DATE";

try {
  const stored = localStorage.getItem(KEY);
  const date = stored ? new Date(JSON.parse(stored)) : null;
  if (!date || isNaN(date) || Date.now() - date > 7 * 24 * 60 * 60 * 1000) {
    localStorage.setItem(KEY, JSON.stringify(new Date().toString()));
    console.info(
      "The Chrome browser warning has been suppressed for compatibility reasons. See https://bugzil.la/1903487 for details."
    );
  }
} catch (_) {}
