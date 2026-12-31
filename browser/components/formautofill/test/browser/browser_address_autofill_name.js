/* Any copyright is dedicated to the Public Domain.
 * https://creativecommons.org/publicdomain/zero/1.0/ */

"use strict";

// After saving an address from a form, the autocomplete dropdown on the name
// field offers the saved name.
add_task(async function test_name_field_autocomplete() {
  await SpecialPowers.pushPrefEnv({ set: [[ADDRESSES_ENABLED_PREF, true]] });

  await submitFormAndSaveFromDoorhanger(ADDRESS_FORM_URL, TEST_ADDRESS);

  await BrowserTestUtils.withNewTab(
    { gBrowser, url: ADDRESS_FORM_URL },
    async browser => {
      const rows = await openAutocompletePopup(browser, "#name");
      is(
        rows[0].label,
        TEST_ADDRESS["#name"],
        "The first dropdown entry shows the saved name"
      );
      await closeAutocompletePopup(browser);
    }
  );
});
