/* Any copyright is dedicated to the Public Domain.
 * https://creativecommons.org/publicdomain/zero/1.0/ */

"use strict";

// Unchecking "Save and fill addresses" in settings stops the address
// autocomplete dropdown from appearing, even with a saved address.
add_task(async function test_disable_address_autofill() {
  await SpecialPowers.pushPrefEnv({ set: [[ADDRESSES_ENABLED_PREF, true]] });

  await submitFormAndSaveFromDoorhanger(ADDRESS_FORM_URL, TEST_ADDRESS);

  await BrowserTestUtils.withNewTab(
    { gBrowser, url: ADDRESS_FORM_URL },
    async browser => {
      const rows = await openAutocompletePopup(browser, "#name");
      Assert.greater(rows.length, 0, "The saved address is offered");
      await closeAutocompletePopup(browser);
    }
  );

  await toggleAutofillSetting("saveAndFillAddresses", ADDRESSES_ENABLED_PREF);
  ok(
    !Services.prefs.getBoolPref(ADDRESSES_ENABLED_PREF),
    "Address autofill is disabled"
  );

  await BrowserTestUtils.withNewTab(
    { gBrowser, url: ADDRESS_FORM_URL },
    async browser => {
      await ensureNoAutocompletePopup(browser, "#name");
    }
  );
});
