/* Any copyright is dedicated to the Public Domain.
   http://creativecommons.org/publicdomain/zero/1.0/ */

"use strict";

const NICKNAME_PREF = "extensions.formautofill.creditCards.nickname.enabled";
const NICKNAME = "Travel card";

function getRows(browser) {
  return getDisplayedPopupItems(browser, "[originaltype='autofill']").map(
    item => {
      const row = item.querySelector("autocomplete-row-item");
      return [row.label, row.description, item.getAttribute("aria-label")];
    }
  );
}

// The rows in a fixed order, whichever card the dropdown lists first.
function getSortedRows(browser) {
  return getRows(browser).sort(([, , a], [, , b]) => a.localeCompare(b));
}

add_setup(async function () {
  await switchCreditCardStore({ rust: true });
  await SpecialPowers.pushPrefEnv({ set: [[NICKNAME_PREF, true]] });
  await removeAllRecords();
  await setStorage(TEST_CREDIT_CARD_2, {
    ...TEST_CREDIT_CARD_1,
    "cc-label": NICKNAME,
  });
  registerCleanupFunction(removeAllRecords);
});

add_task(async function test_nicknameOnTheCardNumberField() {
  await BrowserTestUtils.withNewTab(
    { gBrowser, url: CREDITCARD_FORM_URL },
    async function (browser) {
      await openPopupOn(browser, "#cc-number");
      Assert.deepEqual(
        getSortedRows(browser),
        [
          [NICKNAME, "Visa ••••1111", `${NICKNAME} Visa 1111`],
          ["••••1045", "Timothy Berners-Lee", "Visa 1045 Timothy Berners-Lee"],
        ],
        "The nickname names its card, and the other card is unchanged"
      );
      await closePopup(browser);
    }
  );
});

add_task(async function test_nicknameOnAnotherField() {
  await BrowserTestUtils.withNewTab(
    { gBrowser, url: CREDITCARD_FORM_URL },
    async function (browser) {
      await openPopupOn(browser, "#cc-name");
      Assert.deepEqual(
        getSortedRows(browser),
        [
          [
            "John Doe",
            `${NICKNAME} · ••••1111`,
            `${NICKNAME} Visa John Doe ••••1111`,
          ],
          [
            "Timothy Berners-Lee",
            "••••1045",
            "Visa Timothy Berners-Lee ••••1045",
          ],
        ],
        "The nickname joins the secondary text of its card"
      );
      await closePopup(browser);
    }
  );
});

add_task(async function test_nicknameIsNotFilled() {
  const osKeyStoreLoginShown = OSKeyStore.canReauth()
    ? OSKeyStoreTestUtils.waitForOSKeyStoreLogin(true)
    : null;
  await BrowserTestUtils.withNewTab(
    { gBrowser, url: CREDITCARD_FORM_URL },
    async function (browser) {
      await openPopupOn(browser, "#cc-number");
      const index = getRows(browser).findIndex(([label]) => label == NICKNAME);
      for (let i = 0; i <= index; i++) {
        await BrowserTestUtils.synthesizeKey("VK_DOWN", {}, browser);
      }
      await BrowserTestUtils.synthesizeKey("VK_RETURN", {}, browser);
      await osKeyStoreLoginShown;
      await waitForAutofill(
        browser,
        "#cc-number",
        TEST_CREDIT_CARD_1["cc-number"]
      );
      const values = await SpecialPowers.spawn(browser, [], () =>
        Array.from(
          content.document.querySelectorAll("input, select"),
          field => field.value
        )
      );
      ok(values.includes("John Doe"), "The card is filled");
      ok(!values.includes(NICKNAME), "The nickname is not");
    }
  );
});

add_task(async function test_noNicknameWhilePrefIsOff() {
  await SpecialPowers.pushPrefEnv({ set: [[NICKNAME_PREF, false]] });
  await BrowserTestUtils.withNewTab(
    { gBrowser, url: CREDITCARD_FORM_URL },
    async function (browser) {
      await openPopupOn(browser, "#cc-number");
      Assert.deepEqual(
        getRows(browser).find(([label]) => label.endsWith("1111")),
        ["••••1111", "John Doe", "Visa 1111 John Doe"],
        "The card with a nickname is listed as it is today"
      );
      await closePopup(browser);
    }
  );
  await SpecialPowers.popPrefEnv();
});
