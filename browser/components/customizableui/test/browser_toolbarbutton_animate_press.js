/* Any copyright is dedicated to the Public Domain.
 * http://creativecommons.org/publicdomain/zero/1.0/ */

"use strict";

gReduceMotionOverride = false;

add_setup(async function () {
  await SpecialPowers.pushPrefEnv({
    set: [["ui.prefersReducedMotion", 0]],
  });
});

function nativeMouse(type, target) {
  return EventUtils.promiseNativeMouseEvent({ type, target, atCenter: true });
}

function promiseAnimatePressOnHiding(popup, button) {
  return BrowserTestUtils.waitForEvent(popup, "popuphiding").then(() =>
    button.hasAttribute("animate-press")
  );
}

function promiseAnimatePressCleared(button) {
  return BrowserTestUtils.waitForMutationCondition(
    button,
    { attributeFilter: ["animate-press"] },
    () => !button.hasAttribute("animate-press")
  );
}

add_task(async function test_click_anchor_to_close_panel() {
  let button = document.getElementById("PanelUI-menu-button");
  await gCUITestUtils.openMainMenu();
  await nativeMouse("mousemove", button);
  await TestUtils.waitForCondition(() => button.matches(":hover"));

  let animatePress = promiseAnimatePressOnHiding(PanelUI.panel, button);
  await gCUITestUtils.hidePanelMultiView(PanelUI.panel, () =>
    nativeMouse("mousedown", button)
  );
  Assert.ok(await animatePress, "animate-press is set when the panel hides");

  await nativeMouse("mouseup", button);
  await promiseAnimatePressCleared(button);
  Assert.ok(!button.hasAttribute("animate-press"), "animate-press is cleared");
  Assert.equal(PanelUI.panel.state, "closed", "The panel stays closed");
});

add_task(async function test_escape_does_not_animate_press() {
  let button = document.getElementById("PanelUI-menu-button");
  await gCUITestUtils.openMainMenu();
  await nativeMouse("mousemove", button);
  await TestUtils.waitForCondition(() => button.matches(":hover"));

  let animatePress = promiseAnimatePressOnHiding(PanelUI.panel, button);
  await gCUITestUtils.hidePanelMultiView(PanelUI.panel, () =>
    EventUtils.synthesizeKey("KEY_Escape")
  );
  Assert.ok(
    !(await animatePress),
    "animate-press is not set when the panel is closed with Escape"
  );
  Assert.ok(!button.hasAttribute("animate-press"), "animate-press stays unset");
});

add_task(async function test_hold_back_button() {
  await BrowserTestUtils.withNewTab("https://example.com/", async browser => {
    BrowserTestUtils.startLoadingURIString(browser, "https://example.org/");
    await BrowserTestUtils.browserLoaded(browser);

    let backButton = document.getElementById("back-button");
    await TestUtils.waitForCondition(
      () => !backButton.disabled,
      "Back button is enabled"
    );

    let popup = backButton.menupopup;
    let shown = BrowserTestUtils.waitForEvent(popup, "popupshown");
    EventUtils.synthesizeMouseAtCenter(backButton, { type: "mousedown" });
    await shown;
    Assert.ok(
      backButton.hasAttribute("animate-press"),
      "animate-press is set while the button is held"
    );

    EventUtils.synthesizeMouseAtCenter(backButton, { type: "mouseup" });
    Assert.ok(
      !backButton.hasAttribute("animate-press"),
      "animate-press is cleared on mouseup"
    );

    let hidden = BrowserTestUtils.waitForEvent(popup, "popuphidden");
    popup.hidePopup();
    await hidden;
  });
});
