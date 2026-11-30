/* Any copyright is dedicated to the Public Domain.
   http://creativecommons.org/publicdomain/zero/1.0/ */

"use strict";

const PANEL_ID = "panic-button-success-notification";

add_task(async function test_notification_opens_in_its_own_window() {
  CustomizableUI.addWidgetToArea("panic-button", CustomizableUI.AREA_NAVBAR);
  registerCleanupFunction(() => CustomizableUI.reset());

  let win = await BrowserTestUtils.openNewBrowserWindow();

  let shown = BrowserTestUtils.waitForEvent(
    win.document,
    "popupshown",
    false,
    event => event.target.id == PANEL_ID
  );
  win.PanicButtonNotifier.notify();
  await shown;

  let popup = win.document.getElementById(PANEL_ID);
  Assert.equal(popup.state, "open", "The notification opens in its window");
  Assert.notEqual(
    document.getElementById(PANEL_ID)?.state,
    "open",
    "The notification does not open in the other window"
  );

  let hidden = BrowserTestUtils.waitForPopupEvent(popup, "hidden");
  win.document.getElementById("panic-button-success-closebutton").doCommand();
  await hidden;

  await BrowserTestUtils.closeWindow(win);
});
