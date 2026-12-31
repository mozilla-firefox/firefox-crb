/* Any copyright is dedicated to the Public Domain.
 * https://creativecommons.org/publicdomain/zero/1.0/ */

"use strict";

const { FormAutofillParent } = ChromeUtils.importESModule(
  "resource://autofill/FormAutofillParent.sys.mjs"
);
const { formAutofillStorage } = ChromeUtils.importESModule(
  "resource://autofill/FormAutofillStorage.sys.mjs"
);

const TEST_BASE_URL = getRootDirectory(gTestPath).replace(
  "chrome://mochitests/content",
  "https://example.org"
);
const ADDRESS_FORM_URL = TEST_BASE_URL + "address_form.html";
const CREDIT_CARD_FORM_URL = TEST_BASE_URL + "credit_card_form.html";

const PASSWORDS_AUTOFILL_PREFS_URL = "about:preferences#passwordsAutofill";
const MANAGE_ADDRESSES_PREFS_URL = "about:preferences#manageAddresses";
const EDIT_ADDRESS_DIALOG_URL =
  "chrome://formautofill/content/editAddress.xhtml";

const ADDRESSES_ENABLED_PREF = "extensions.formautofill.addresses.enabled";
const CREDIT_CARDS_ENABLED_PREF = "extensions.formautofill.creditCards.enabled";

const TIMEOUT_ENSURE_NOT_SHOWN = 1000;

const TEST_ADDRESS = {
  "#name": "John Smith",
  "#organization": "World Wide Web Consortium",
  "#street-address": "32 Vassar Street",
  "#address-level2": "Cambridge",
  "#address-level1": "MA",
  "#postal-code": "02139",
  "#country": "US",
  "#tel": "617-253-5702",
  "#email": "timbl@example.com",
};

const TEST_CREDIT_CARD = {
  "#cc-name": "John Doe",
  "#cc-number": "4111111111111111",
  "#cc-exp-month": "4",
  "#cc-exp-year": String(new Date().getFullYear() + 2),
};

add_setup(async function () {
  await formAutofillStorage.initialize();
  await removeAllRecords();
  registerCleanupFunction(removeAllRecords);
});

// Gives a popup or doorhanger time to appear before checking that it did not.
function waitToEnsureNothingShown() {
  // eslint-disable-next-line mozilla/no-arbitrary-setTimeout
  return new Promise(resolve => setTimeout(resolve, TIMEOUT_ENSURE_NOT_SHOWN));
}

async function removeAllRecords() {
  await formAutofillStorage.addresses.removeAll();
  await formAutofillStorage.creditCards.removeAll();
}

function waitForStorageChange(type) {
  return TestUtils.topicObserved(
    "formautofill-storage-changed",
    (subject, data) => data == type
  );
}

function waitForFieldsIdentified() {
  return new Promise(resolve => {
    const observer = {
      fieldsIdentified() {
        FormAutofillParent.removeMessageObserver(observer);
        resolve();
      },
    };
    FormAutofillParent.addMessageObserver(observer);
  });
}

/**
 * Focuses the first field of the form, waits for Form Autofill to identify the
 * fields, then fills in the values and submits the form.
 *
 * @param {object} browser
 * @param {object} values Maps a field selector to the value to type into it.
 */
async function fillAndSubmitForm(browser, values) {
  const fieldsIdentified = waitForFieldsIdentified();
  await SpecialPowers.spawn(browser, [Object.keys(values)[0]], selector => {
    content.document.querySelector(selector).focus();
  });
  await fieldsIdentified;

  await SpecialPowers.spawn(browser, [values], fieldValues => {
    for (const [selector, value] of Object.entries(fieldValues)) {
      content.document.querySelector(selector).setUserInput(value);
    }
    content.document.querySelector("input[type=submit]").click();
  });
}

/**
 * Submits a form in a new tab and saves the captured data from the doorhanger.
 *
 * @param {string} url
 * @param {object} values Maps a field selector to the value to type into it.
 */
async function submitFormAndSaveFromDoorhanger(url, values) {
  await BrowserTestUtils.withNewTab({ gBrowser, url }, async browser => {
    const doorhangerShown = BrowserTestUtils.waitForEvent(
      PopupNotifications.panel,
      "popupshown"
    );
    const recordAdded = waitForStorageChange("add");
    await fillAndSubmitForm(browser, values);
    await doorhangerShown;

    const doorhangerHidden = BrowserTestUtils.waitForEvent(
      PopupNotifications.panel,
      "popuphidden"
    );
    PopupNotifications.panel.firstElementChild.button.click();
    await doorhangerHidden;
    await recordAdded;
  });
}

/**
 * Opens the autocomplete dropdown on a field and returns the displayed rows.
 *
 * @param {object} browser
 * @param {string} selector
 * @returns {Promise<Element[]>} The <autocomplete-row-item> elements shown.
 */
async function openAutocompletePopup(browser, selector) {
  const popupShown = BrowserTestUtils.waitForPopupEvent(
    browser.autoCompletePopup,
    "shown"
  );
  const fieldsIdentified = waitForFieldsIdentified();
  await SpecialPowers.spawn(browser, [selector], fieldSelector => {
    content.document.querySelector(fieldSelector).focus();
  });
  await fieldsIdentified;
  if (!browser.autoCompletePopup.popupOpen) {
    await BrowserTestUtils.synthesizeKey("VK_DOWN", {}, browser);
  }
  await popupShown;

  return [
    ...browser.autoCompletePopup.richlistbox.querySelectorAll(
      ".autocomplete-row-item:not([collapsed])"
    ),
  ].map(item => item.querySelector("autocomplete-row-item"));
}

async function closeAutocompletePopup(browser) {
  if (!browser.autoCompletePopup.popupOpen) {
    return;
  }
  const popupHidden = BrowserTestUtils.waitForPopupEvent(
    browser.autoCompletePopup,
    "hidden"
  );
  await SpecialPowers.spawn(browser, [], () => {
    content.document.activeElement.blur();
  });
  await popupHidden;
}

/**
 * Focuses a field, presses the down arrow and checks that no autocomplete
 * dropdown appears.
 *
 * @param {object} browser
 * @param {string} selector
 */
async function ensureNoAutocompletePopup(browser, selector) {
  await SpecialPowers.spawn(browser, [selector], fieldSelector => {
    content.document.querySelector(fieldSelector).focus();
  });
  await BrowserTestUtils.synthesizeKey("VK_DOWN", {}, browser);
  await waitToEnsureNothingShown();
  ok(
    !browser.autoCompletePopup.popupOpen,
    "The autocomplete dropdown is not shown"
  );
}

/**
 * Clicks a checkbox setting in about:preferences#passwordsAutofill and waits
 * for the pref it controls to change.
 *
 * @param {string} settingId The id of the setting, e.g. "saveAndFillAddresses".
 * @param {string} pref The pref the setting controls.
 */
async function toggleAutofillSetting(settingId, pref) {
  await BrowserTestUtils.withNewTab(
    { gBrowser, url: PASSWORDS_AUTOFILL_PREFS_URL },
    async browser => {
      const checkbox = await TestUtils.waitForCondition(
        () =>
          browser.contentDocument.getElementById(
            `setting-control-${settingId}`
          ),
        `The ${settingId} checkbox is shown`
      );
      const prefChanged = TestUtils.waitForPrefChange(pref);
      checkbox.click();
      await prefChanged;
    }
  );
}
