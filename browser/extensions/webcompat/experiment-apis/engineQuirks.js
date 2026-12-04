/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

"use strict";

/* global ExtensionAPI, Services */

this.engineQuirks = class EngineQuirksAPI extends ExtensionAPI {
  static QUIRK_PREFS = Object.freeze({
    coalesce_async_script_loads: "dom.script_loader.coalesce_async_loads.sites",
  });

  getAPI() {
    return {
      engineQuirks: {
        async setSites(quirk, sites) {
          // The default branch keeps the list out of the user's profile, so
          // it only lasts as long as the interventions which set it.
          Services.prefs
            .getDefaultBranch("")
            .setStringPref(EngineQuirksAPI.QUIRK_PREFS[quirk], sites.join(","));
        },
      },
    };
  }
};
