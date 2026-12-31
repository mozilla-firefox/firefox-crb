/* Any copyright is dedicated to the Public Domain.
 * https://creativecommons.org/publicdomain/zero/1.0/ */

"use strict";

const NEW_ADDRESS = {
  name: "Jane Doe",
  "street-address": "163 W Hastings Street",
  "address-level2": "Springfield",
  "address-level1": "IL",
  "postal-code": "62704",
};

function waitForEditAddressDialog(prefsWin) {
  return new Promise(resolve => {
    prefsWin.gSubDialog._dialogStack.addEventListener(
      "dialogopen",
      function onOpen(event) {
        const dialogWin = event.detail.dialog._frame.contentWindow;
        if (dialogWin.location.href != EDIT_ADDRESS_DIALOG_URL) {
          return;
        }
        prefsWin.gSubDialog._dialogStack.removeEventListener(
          "dialogopen",
          onOpen
        );
        resolve(dialogWin);
      }
    );
  });
}

// An address added from the saved addresses settings page is stored and
// listed on that page.
add_task(async function test_create_address_profile() {
  await SpecialPowers.pushPrefEnv({ set: [[ADDRESSES_ENABLED_PREF, true]] });

  await BrowserTestUtils.withNewTab(
    { gBrowser, url: MANAGE_ADDRESSES_PREFS_URL },
    async browser => {
      const doc = browser.contentDocument;
      const addButton = await TestUtils.waitForCondition(() => {
        const button = doc.getElementById("add-address-button");
        return button && !button.disabled && button;
      }, "The add address button is enabled");

      const dialogOpened = waitForEditAddressDialog(browser.contentWindow);
      addButton.click();
      const dialogWin = await dialogOpened;
      const dialogDoc = dialogWin.document;

      await TestUtils.waitForCondition(
        () =>
          dialogDoc.getElementById("save") &&
          dialogDoc.getElementById("address-level1")?.options?.length > 1,
        "The edit address dialog is ready"
      );

      for (const [id, value] of Object.entries(NEW_ADDRESS)) {
        const field = dialogDoc.getElementById(id);
        field.value = value;
        field.dispatchEvent(new dialogWin.Event("input", { bubbles: true }));
        await field.updateComplete;
      }

      const addressAdded = waitForStorageChange("add");
      dialogDoc.getElementById("save").click();
      await addressAdded;

      const item = await TestUtils.waitForCondition(
        () => doc.getElementById("address-item"),
        "The new address is listed"
      );
      is(item.label, NEW_ADDRESS.name, "The listed address shows the name");
      const description = item.description;
      for (const field of [
        "street-address",
        "address-level2",
        "address-level1",
        "postal-code",
      ]) {
        ok(
          description.includes(NEW_ADDRESS[field]),
          `The listed address shows ${field}`
        );
      }
    }
  );

  const [address] = await formAutofillStorage.addresses.getAll();
  for (const [field, value] of Object.entries(NEW_ADDRESS)) {
    is(address[field], value, `The saved address has the expected ${field}`);
  }
});
