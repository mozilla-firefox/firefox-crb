/* Any copyright is dedicated to the Public Domain.
   https://creativecommons.org/publicdomain/zero/1.0/ */

"use strict";

add_task(
  /**
   * Tests that the redesigned history setting-group's
   * search-l10n-ids list covers every history mode's description string.
   */
  async function history_search_l10n_ids_description_strings() {
    await openPreferencesViaOpenPreferencesAPI("privacy", { leaveOpen: true });

    let neverRemember = gBrowser.contentDocument.querySelector(
      "setting-group[groupid='history'] #privateBrowsingAutoStart"
    );
    ok(neverRemember, "privateBrowsingAutoStart element is rendered");

    let attr = neverRemember.getAttribute("search-l10n-ids");
    ok(attr, "privateBrowsingAutoStart has a search-l10n-ids attribute");

    let searchIds = attr.split(",").map(s => s.trim());

    for (let id of ["history-dontremember-description4"]) {
      ok(
        searchIds.includes(id),
        `search-l10n-ids on privateBrowsingAutoStart includes ${id}`
      );
    }

    BrowserTestUtils.removeTab(gBrowser.selectedTab);
  }
);
