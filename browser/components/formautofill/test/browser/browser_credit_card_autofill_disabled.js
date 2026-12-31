/* Any copyright is dedicated to the Public Domain.
 * https://creativecommons.org/publicdomain/zero/1.0/ */

"use strict";

// Unchecking "Save and fill payment info" in settings stops the credit card
// autocomplete dropdown from appearing, even with a saved card.
add_task(async function test_disable_credit_card_autofill() {
  await SpecialPowers.pushPrefEnv({
    set: [
      [CREDIT_CARDS_ENABLED_PREF, true],
      ["extensions.formautofill.creditCards.reauth.optout", false],
    ],
  });

  await submitFormAndSaveFromDoorhanger(CREDIT_CARD_FORM_URL, TEST_CREDIT_CARD);
  is(
    (await formAutofillStorage.creditCards.getAll()).length,
    1,
    "The credit card is saved"
  );

  await toggleAutofillSetting("saveAndFillPayments", CREDIT_CARDS_ENABLED_PREF);
  ok(
    !Services.prefs.getBoolPref(CREDIT_CARDS_ENABLED_PREF),
    "Credit card autofill is disabled"
  );

  await BrowserTestUtils.withNewTab(
    { gBrowser, url: CREDIT_CARD_FORM_URL },
    async browser => {
      await ensureNoAutocompletePopup(browser, "#cc-name");
    }
  );
});
