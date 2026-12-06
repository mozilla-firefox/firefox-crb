/* Any copyright is dedicated to the Public Domain.
   http://creativecommons.org/publicdomain/zero/1.0/ */

"use strict";

const NICKNAME_PREF = "extensions.formautofill.creditCards.nickname.enabled";

async function getLabelField(win) {
  const field = win.document.querySelector("#cc-label");
  await field?.updateComplete;
  return field;
}

async function typeLabel(win, text) {
  const field = await getLabelField(win);
  field.inputEl.focus();
  field.inputEl.select();
  if (text) {
    EventUtils.sendString(text, win);
  } else {
    EventUtils.synthesizeKey("VK_BACK_SPACE", {}, win);
  }
}

async function editStoredCard(testFn) {
  const [card] = await getCreditCards();
  await testDialog(EDIT_CREDIT_CARD_DIALOG_URL, testFn, { record: card });
  return (await getCreditCards())[0];
}

add_setup(async function () {
  await switchCreditCardStore({ rust: true });
  await SpecialPowers.pushPrefEnv({ set: [[NICKNAME_PREF, true]] });
  registerCleanupFunction(removeAllRecords);
});

add_task(async function test_fieldAbsentWhenPrefDisabled() {
  await SpecialPowers.pushPrefEnv({ set: [[NICKNAME_PREF, false]] });

  await testDialog(EDIT_CREDIT_CARD_DIALOG_URL, async win => {
    ok(!(await getLabelField(win)), "The nickname field is not in the form");
    ok(
      !win.document.querySelector("#cc-label-container"),
      "Nor is its container"
    );
    win.document.querySelector("#cancel").click();
  });

  await SpecialPowers.popPrefEnv();
});

add_task(async function test_fieldAbsentWhileJsonStoreServes() {
  await switchCreditCardStore({ rust: false });

  await testDialog(EDIT_CREDIT_CARD_DIALOG_URL, async win => {
    ok(!(await getLabelField(win)), "The nickname field is not in the form");
    win.document.querySelector("#cancel").click();
  });

  await switchCreditCardStore({ rust: true });
});

add_task(async function test_fieldFollowsNameOnCard() {
  await testDialog(EDIT_CREDIT_CARD_DIALOG_URL, async win => {
    const field = await getLabelField(win);
    ok(field, "The nickname field is in the form");
    is(
      win.document.querySelector("#cc-name-container").nextElementSibling,
      win.document.querySelector("#cc-label-container"),
      "It comes after the name on card"
    );
    await win.document.l10n.translateElements([field]);
    ok(field.label, "It has a label");
    ok(field.description, "It has helper text");
    is(field.value, "", "It is empty for a new card");
    ok(!field.hasAttribute("invalid"), "And is not marked invalid");
    win.document.querySelector("#cancel").click();
  });
});

add_task(async function test_addChangeAndClearNickname() {
  await setStorage(TEST_CREDIT_CARD_1);

  let card = await editStoredCard(async win => {
    is((await getLabelField(win)).value, "", "The card has no nickname yet");
    await typeLabel(win, "  Travel card ");
    win.document.querySelector("#save").click();
  });
  is(card["cc-label"], "Travel card", "The nickname is saved, trimmed");

  card = await editStoredCard(async win => {
    is(
      (await getLabelField(win)).value,
      "Travel card",
      "The stored nickname is shown"
    );
    await typeLabel(win, "Joint account");
    win.document.querySelector("#save").click();
  });
  is(card["cc-label"], "Joint account", "The nickname is changed");

  card = await editStoredCard(async win => {
    await typeLabel(win, "");
    is((await getLabelField(win)).value, "", "The field is emptied");
    win.document.querySelector("#save").click();
  });
  ok(!("cc-label" in card), "Emptying the field removes the nickname");
  is(
    card["cc-name"],
    TEST_CREDIT_CARD_1["cc-name"],
    "The rest of the card is unchanged"
  );

  await removeAllRecords();
});

add_task(async function test_tooLongNicknameCannotBeSaved() {
  await setStorage(TEST_CREDIT_CARD_1);

  const card = await editStoredCard(async win => {
    const field = await getLabelField(win);
    const error = win.document.querySelector("#cc-label-error");
    const save = win.document.querySelector("#save");
    ok(!save.disabled, "Save starts enabled");
    ok(!BrowserTestUtils.isVisible(error), "No error is shown");

    await typeLabel(win, "x".repeat(26));
    ok(field.hasAttribute("invalid"), "The field is marked invalid");
    is(field.inputEl.getAttribute("aria-invalid"), "true", "Its input is too");
    await win.document.l10n.translateElements([error]);
    ok(BrowserTestUtils.isVisible(error), "The error is shown");
    ok(error.textContent.includes("25"), "It states the limit");
    ok(save.disabled, "Save is disabled");

    EventUtils.synthesizeKey("VK_BACK_SPACE", {}, win);
    is(field.value.length, 25, "The nickname is at the limit");
    ok(!field.hasAttribute("invalid"), "The field is valid again");
    ok(!field.inputEl.hasAttribute("aria-invalid"), "So is its input");
    ok(!BrowserTestUtils.isVisible(error), "The error is gone");
    ok(!save.disabled, "Save is enabled again");
    save.click();
  });
  is(card["cc-label"], "x".repeat(25), "The longest nickname is saved");

  await removeAllRecords();
});

add_task(async function test_storedNicknameOverTheLimit() {
  const tooLong = "x".repeat(26);
  await setStorage({ ...TEST_CREDIT_CARD_1, "cc-label": tooLong });

  const card = await editStoredCard(async win => {
    const field = await getLabelField(win);
    const error = win.document.querySelector("#cc-label-error");
    is(field.value, tooLong, "The stored nickname is shown");
    ok(field.hasAttribute("invalid"), "The field is marked invalid");
    is(field.inputEl.getAttribute("aria-invalid"), "true", "Its input is too");
    await win.document.l10n.translateElements([error]);
    ok(BrowserTestUtils.isVisible(error), "The error is shown");
    ok(win.document.querySelector("#save").disabled, "Save is disabled");
    win.document.querySelector("#cancel").click();
  });
  is(card["cc-label"], tooLong, "The stored nickname is left alone");

  await removeAllRecords();
});

add_task(async function test_savingWithPrefOffKeepsNickname() {
  await setStorage({ ...TEST_CREDIT_CARD_1, "cc-label": "Travel card" });
  await SpecialPowers.pushPrefEnv({ set: [[NICKNAME_PREF, false]] });

  const hidden = await editStoredCard(async win => {
    ok(!(await getLabelField(win)), "The form has no nickname field");
    const name = win.document.querySelector("#cc-name");
    await name.updateComplete;
    name.inputEl.focus();
    name.inputEl.select();
    EventUtils.sendString("Jane Roe", win);
    win.document.querySelector("#save").click();
  });
  is(hidden["cc-name"], "Jane Roe", "The edit saved");
  ok(!("cc-label" in hidden), "The nickname is not read back while off");

  await SpecialPowers.popPrefEnv();
  const [card] = await getCreditCards();
  is(card["cc-label"], "Travel card", "The stored nickname was left alone");

  await removeAllRecords();
});
