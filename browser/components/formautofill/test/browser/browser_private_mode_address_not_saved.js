/* Any copyright is dedicated to the Public Domain.
 * https://creativecommons.org/publicdomain/zero/1.0/ */

"use strict";

// Submitting an address form in a private window neither offers to save the
// address nor saves it.
add_task(async function test_private_mode_address_not_saved() {
  await SpecialPowers.pushPrefEnv({ set: [[ADDRESSES_ENABLED_PREF, true]] });

  const privateWin = await BrowserTestUtils.openNewBrowserWindow({
    private: true,
  });

  await BrowserTestUtils.withNewTab(
    { gBrowser: privateWin.gBrowser, url: ADDRESS_FORM_URL },
    async browser => {
      await fillAndSubmitForm(browser, TEST_ADDRESS);
      await waitToEnsureNothingShown();
      is(
        privateWin.PopupNotifications.panel.childNodes.length,
        0,
        "No save address doorhanger is shown"
      );
    }
  );

  await BrowserTestUtils.closeWindow(privateWin);

  is(
    (await formAutofillStorage.addresses.getAll()).length,
    0,
    "No address is saved"
  );

  await BrowserTestUtils.withNewTab(
    { gBrowser, url: MANAGE_ADDRESSES_PREFS_URL },
    async browser => {
      await TestUtils.waitForCondition(
        () => browser.contentDocument.getElementById("no-addresses-stored"),
        "The saved addresses page says there are no addresses"
      );
      is(
        browser.contentDocument.querySelectorAll("#address-item").length,
        0,
        "No saved address is listed"
      );
    }
  );
});
