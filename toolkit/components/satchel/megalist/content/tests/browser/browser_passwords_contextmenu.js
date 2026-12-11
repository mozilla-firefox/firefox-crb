async function checkPopup(input, expectedState = true) {
  let popupshown = BrowserTestUtils.waitForEvent(document, "popupshown");
  EventUtils.synthesizeMouseAtCenter(
    input,
    { type: "contextmenu", button: 2 },
    input.documentGlobal
  );

  let popup = (await popupshown).target;
  is(popup.firstElementChild.label, "Undo", "undo is first on menu");
  is(
    popup.firstElementChild.disabled,
    expectedState,
    "undo disabled state on menu"
  );

  let popuphidden = BrowserTestUtils.waitForEvent(document, "popuphidden");
  popup.hidePopup();
  await popuphidden;
}

add_task(async function test_passwords_sidebar_contextmenu() {
  await addMockPasswords();
  const megalist = await openPasswordsSidebar();
  await checkAllLoginsRendered(megalist);

  // check if there is a context menu on the search field
  const searchInput = megalist.querySelector("moz-input-search");
  await checkPopup(searchInput);

  const list = megalist.querySelector(".passwords-list");
  const card = list.querySelector("password-card");

  await waitForReauth(() => card.editBtn.click());
  await TestUtils.waitForCondition(
    () => megalist.querySelector("login-form"),
    "Login form failed to render"
  );

  // check if there is a context menu on the user name field
  let loginForm = megalist.querySelector("login-form");
  let loginLineInput = loginForm.shadowRoot.querySelector("moz-input-text");
  await checkPopup(loginLineInput);

  // check that undo is enabled when the field is modified
  loginLineInput.inputEl.setUserInput("Cat");
  await checkPopup(loginLineInput, false);

  goDoCommand("cmd_undo"); // undo to prevent the save changes prompt

  LoginTestUtils.clearData();
  SidebarController.hide();
});
