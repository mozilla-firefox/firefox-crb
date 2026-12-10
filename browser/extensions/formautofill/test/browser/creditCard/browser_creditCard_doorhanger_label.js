/* Any copyright is dedicated to the Public Domain.
   http://creativecommons.org/publicdomain/zero/1.0/ */

"use strict";

const LABEL_PREF = "extensions.formautofill.creditCards.label.enabled";
const CVV_SUPPORTED_PREF = "extensions.formautofill.creditCards.cvv.supported";
const CVV_ENABLED_PREF = "extensions.formautofill.creditCards.cvv.enabled";
const ADD_L10N_ID = "credit-card-doorhanger-add-label";
const EDIT_L10N_ID = "credit-card-doorhanger-edit-label";

const NEW_CARD = {
  "#cc-name": "User 1",
  "#cc-number": "5577000055770004",
  "#cc-exp-month": "12",
  "#cc-exp-year": "2017",
};

// The saved card with another name, so the update doorhanger is shown.
const CHANGED_CARD = {
  "#cc-name": "Mark Smith",
  "#cc-number": TEST_CREDIT_CARD_1["cc-number"],
  "#cc-exp-month": TEST_CREDIT_CARD_1["cc-exp-month"],
  "#cc-exp-year": TEST_CREDIT_CARD_1["cc-exp-year"],
};

function getContent() {
  return getNotification().querySelector(".credit-card-capture-content");
}

async function getField() {
  const field = getContent().querySelector(".credit-card-capture-label");
  await field?.updateComplete;
  return field;
}

function getError() {
  return getContent().querySelector(".credit-card-capture-label-error");
}

function mainButtonDisabled() {
  return getNotification().hasAttribute("mainactiondisabled");
}

/**
 * Submit the credit card form and run the callback once the capture
 * doorhanger is shown.
 */
async function withDoorhanger(newValues, callback) {
  await BrowserTestUtils.withNewTab(
    { gBrowser, url: CREDITCARD_FORM_URL },
    async function (browser) {
      const onPopupShown = waitForPopupShown();
      await focusUpdateSubmitForm(browser, {
        focusSelector: "#cc-name",
        newValues,
      });
      await onPopupShown;
      await callback();
    }
  );
}

async function typeLabel(text) {
  const field = await getField();
  field.inputEl.focus();
  field.inputEl.select();
  if (text) {
    EventUtils.sendString(text);
  } else {
    EventUtils.synthesizeKey("VK_BACK_SPACE");
  }
}

async function clickMainButtonAndWaitFor(event) {
  const onChanged = waitForStorageChangedEvents(event);
  await clickDoorhangerButton(MAIN_BUTTON);
  await onChanged;
}

add_setup(async function () {
  await switchCreditCardStore({ rust: true });
  await SpecialPowers.pushPrefEnv({ set: [[LABEL_PREF, true]] });
  await removeAllRecords();
  registerCleanupFunction(removeAllRecords);
});

add_task(async function test_no_field_while_pref_is_off() {
  await SpecialPowers.pushPrefEnv({ set: [[LABEL_PREF, false]] });

  await withDoorhanger(NEW_CARD, async () => {
    ok(!(await getField()), "The save doorhanger has no nickname field");
    await clickMainButtonAndWaitFor("add");
  });
  const [card] = await getCreditCards();
  ok(!("cc-label" in card), "The card is saved without a nickname");

  await removeAllRecords();
  await SpecialPowers.popPrefEnv();
});

add_task(async function test_no_field_while_json_store_serves() {
  await switchCreditCardStore({ rust: false });

  await withDoorhanger(NEW_CARD, async () => {
    ok(!(await getField()), "The save doorhanger has no nickname field");
    await clickDoorhangerButton(SECONDARY_BUTTON);
  });

  await switchCreditCardStore({ rust: true });
});

add_task(async function test_save_new_card_with_a_nickname() {
  await withDoorhanger(NEW_CARD, async () => {
    const field = await getField();
    is(field.getAttribute("data-l10n-id"), ADD_L10N_ID, "The field invites");
    is(field.value, "", "It starts empty");
    await document.l10n.translateElements([field]);
    ok(field.label, "It has a label");
    ok(field.placeholder, "And a placeholder");
    ok(!mainButtonDisabled(), "Save is enabled");

    await typeLabel("  Personal ");
    await clickMainButtonAndWaitFor("add");
  });

  const cards = await getCreditCards();
  is(cards.length, 1, "One card is saved");
  is(cards[0]["cc-name"], "User 1", "It is the submitted card");
  is(cards[0]["cc-label"], "Personal", "With its nickname, trimmed");

  await removeAllRecords();
});

add_task(async function test_save_new_card_without_a_nickname() {
  await withDoorhanger(NEW_CARD, async () => {
    await clickMainButtonAndWaitFor("add");
  });

  const cards = await getCreditCards();
  is(cards.length, 1, "One card is saved");
  ok(!("cc-label" in cards[0]), "Without a nickname");

  await removeAllRecords();
});

add_task(async function test_update_adds_a_nickname() {
  await setStorage(TEST_CREDIT_CARD_1);

  await withDoorhanger(CHANGED_CARD, async () => {
    const field = await getField();
    is(field.getAttribute("data-l10n-id"), ADD_L10N_ID, "The field invites");
    is(field.value, "", "It starts empty");
    await typeLabel("Personal");
    await clickMainButtonAndWaitFor("update");
  });

  const cards = await getCreditCards();
  is(cards.length, 1, "The saved card is updated");
  is(cards[0]["cc-name"], "Mark Smith", "With the new name");
  is(cards[0]["cc-label"], "Personal", "And the nickname");

  await removeAllRecords();
});

add_task(async function test_update_edits_and_clears_a_nickname() {
  for (const [typed, expected] of [
    [null, "Personal"],
    ["Joint account", "Joint account"],
    ["", undefined],
  ]) {
    await setStorage({ ...TEST_CREDIT_CARD_1, "cc-label": "Personal" });

    await withDoorhanger(CHANGED_CARD, async () => {
      const field = await getField();
      is(
        field.getAttribute("data-l10n-id"),
        EDIT_L10N_ID,
        "The field names the nickname"
      );
      is(field.value, "Personal", "It holds the stored nickname");
      if (typed !== null) {
        await typeLabel(typed);
      }
      await clickMainButtonAndWaitFor("update");
    });

    const [card] = await getCreditCards();
    is(card["cc-name"], "Mark Smith", "The card is updated");
    is(
      card["cc-label"],
      expected,
      `The nickname after ${typed === null ? "no edit" : `typing "${typed}"`}`
    );

    await removeAllRecords();
  }
});

add_task(async function test_closing_changes_nothing() {
  await setStorage({ ...TEST_CREDIT_CARD_1, "cc-label": "Personal" });

  await withDoorhanger(CHANGED_CARD, async () => {
    await typeLabel("Joint account");
    const onHidden = BrowserTestUtils.waitForEvent(
      PopupNotifications.panel,
      "popuphidden"
    );
    PopupNotifications.panel.hidePopup();
    await onHidden;
  });

  const [card] = await getCreditCards();
  is(card["cc-name"], TEST_CREDIT_CARD_1["cc-name"], "The card is unchanged");
  is(card["cc-label"], "Personal", "And so is its nickname");

  await removeAllRecords();
});

add_task(async function test_too_long_nickname_cannot_be_saved() {
  await withDoorhanger(NEW_CARD, async () => {
    const field = await getField();
    const error = getError();
    ok(!BrowserTestUtils.isVisible(error), "No error is shown");

    await typeLabel("x".repeat(26));
    ok(field.hasAttribute("invalid"), "The field is marked invalid");
    await TestUtils.waitForCondition(
      () => field.inputEl.getAttribute("aria-invalid") == "true",
      "Its input is too"
    );
    await document.l10n.translateElements([error]);
    ok(BrowserTestUtils.isVisible(error), "The error is shown");
    ok(error.textContent.includes("25"), "It states the limit");
    ok(mainButtonDisabled(), "Save is disabled");
    ok(getNotification().button.disabled, "The button itself is disabled");

    EventUtils.synthesizeKey("VK_BACK_SPACE");
    is(field.value.length, 25, "The nickname is at the limit");
    ok(!field.hasAttribute("invalid"), "The field is valid again");
    ok(!BrowserTestUtils.isVisible(error), "The error is gone");
    ok(!mainButtonDisabled(), "Save is enabled again");
    await clickMainButtonAndWaitFor("add");
  });

  const [card] = await getCreditCards();
  is(card["cc-label"], "x".repeat(25), "The longest nickname is saved");

  await removeAllRecords();
});

add_task(async function test_reopened_doorhanger_keeps_the_nickname() {
  await withDoorhanger(NEW_CARD, async () => {
    await typeLabel("x".repeat(26));
    ok(mainButtonDisabled(), "Save is disabled");

    const onHidden = BrowserTestUtils.waitForEvent(
      PopupNotifications.panel,
      "popuphidden"
    );
    PopupNotifications.panel.hidePopup();
    await onHidden;

    const onShown = waitForPopupShown();
    document.getElementById("autofill-credit-card-notification-icon").click();
    await onShown;

    const field = await getField();
    is(field.value, "x".repeat(26), "The field holds what was typed");
    ok(field.hasAttribute("invalid"), "It is still marked invalid");
    ok(mainButtonDisabled(), "And Save is still disabled");

    await typeLabel("Personal");
    await clickMainButtonAndWaitFor("add");
  });

  const [card] = await getCreditCards();
  is(card["cc-label"], "Personal", "The nickname typed last is saved");

  await removeAllRecords();
});

add_task(async function test_security_code_prompt_offers_the_field() {
  await SpecialPowers.pushPrefEnv({
    set: [
      [CVV_SUPPORTED_PREF, "on"],
      [CVV_ENABLED_PREF, true],
    ],
  });
  await setStorage({ ...TEST_CREDIT_CARD_1, "cc-csc": "123" });

  await withDoorhanger(
    {
      "#cc-name": TEST_CREDIT_CARD_1["cc-name"],
      "#cc-number": TEST_CREDIT_CARD_1["cc-number"],
      "#cc-exp-month": TEST_CREDIT_CARD_1["cc-exp-month"],
      "#cc-exp-year": TEST_CREDIT_CARD_1["cc-exp-year"],
      "#cc-csc": "456",
    },
    async () => {
      const field = await getField();
      ok(field, "The security code prompt has the nickname field");

      await typeLabel("x".repeat(26));
      ok(mainButtonDisabled(), "Save is disabled");

      const toggle = getContent().querySelector("moz-toggle");
      ok(
        field.compareDocumentPosition(toggle) &
          Node.DOCUMENT_POSITION_FOLLOWING,
        "The field comes before the security codes toggle"
      );
      const prefChanged = TestUtils.waitForPrefChange(CVV_ENABLED_PREF);
      toggle.click();
      await prefChanged;
      is(field.value, "x".repeat(26), "The toggle keeps what was typed");
      ok(mainButtonDisabled(), "And the main button stays disabled");

      await typeLabel("Personal");
      ok(!mainButtonDisabled(), "A valid nickname enables it");
      await clickMainButtonAndWaitFor("update");
    }
  );

  const [card] = await getCreditCards();
  is(card["cc-label"], "Personal", "The nickname is saved");

  await removeAllRecords();
  await SpecialPowers.popPrefEnv();
});

add_task(async function test_dismiss_options_keep_the_nickname() {
  await SpecialPowers.pushPrefEnv({
    set: [
      [CVV_SUPPORTED_PREF, "on"],
      [CVV_ENABLED_PREF, true],
      ["extensions.formautofill.creditCards.enabled", true],
    ],
  });

  for (const [option, dismiss] of [
    ["Not now", () => clickDoorhangerButton(SECONDARY_BUTTON)],
    ["Never save payment methods", () => clickDoorhangerButton(MENU_BUTTON, 0)],
  ]) {
    info(`Dismissing with ${option}`);
    await setStorage({
      ...TEST_CREDIT_CARD_1,
      "cc-csc": "123",
      "cc-label": "Personal",
    });

    await withDoorhanger(
      {
        "#cc-name": TEST_CREDIT_CARD_1["cc-name"],
        "#cc-number": TEST_CREDIT_CARD_1["cc-number"],
        "#cc-exp-month": TEST_CREDIT_CARD_1["cc-exp-month"],
        "#cc-exp-year": TEST_CREDIT_CARD_1["cc-exp-year"],
        "#cc-csc": "456",
      },
      async () => {
        const field = await getField();
        is(field.value, "Personal", "The field holds the stored nickname");
        await typeLabel("Joint account");
        await dismiss();
      }
    );
    await sleep(TIMEOUT_ENSURE_PROFILE_NOT_SAVED);

    const [card] = await getCreditCards();
    is(card["cc-label"], "Personal", `${option} keeps the stored nickname`);

    await removeAllRecords();
  }

  await SpecialPowers.popPrefEnv();
});
