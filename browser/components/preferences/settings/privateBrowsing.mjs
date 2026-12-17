/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this file,
 * You can obtain one at http://mozilla.org/MPL/2.0/. */

import { Preferences } from "chrome://global/content/preferences/Preferences.mjs";

Preferences.addAll([{ id: "browser.privatebrowsing.autostart", type: "bool" }]);

export const PRIVATE_BROWSING_AUTO_START = "privateBrowsingAutoStartPref";

Preferences.addSetting({
  id: PRIVATE_BROWSING_AUTO_START,
  pref: "browser.privatebrowsing.autostart",
});
