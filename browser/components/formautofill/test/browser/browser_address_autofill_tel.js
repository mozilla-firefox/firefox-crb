/* Any copyright is dedicated to the Public Domain.
 * https://creativecommons.org/publicdomain/zero/1.0/ */

"use strict";

// After saving an address from a form, the autocomplete dropdown on the phone
// field offers the saved phone number.
add_task(async function test_tel_field_autocomplete() {
  await SpecialPowers.pushPrefEnv({ set: [[ADDRESSES_ENABLED_PREF, true]] });

  await submitFormAndSaveFromDoorhanger(ADDRESS_FORM_URL, TEST_ADDRESS);

  await BrowserTestUtils.withNewTab(
    { gBrowser, url: ADDRESS_FORM_URL },
    async browser => {
      const rows = await openAutocompletePopup(browser, "#tel");
      const digitsOnly = value => value.replace(/\D/g, "");
      // The number is stored in E.164 form, so it gains the country code.
      is(
        digitsOnly(rows[0].label),
        "1" + digitsOnly(TEST_ADDRESS["#tel"]),
        "The first dropdown entry shows the saved phone number"
      );
      await closeAutocompletePopup(browser);
    }
  );
});
