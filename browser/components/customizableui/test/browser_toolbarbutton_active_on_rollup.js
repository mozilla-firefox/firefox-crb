/* Any copyright is dedicated to the Public Domain.
 * https://creativecommons.org/publicdomain/zero/1.0/ */

"use strict";

add_setup(async function () {
  await SpecialPowers.pushPrefEnv({
    set: [["ui.prefersReducedMotion", 0]],
  });
});

function promiseScaleTransition(button) {
  return BrowserTestUtils.waitForEvent(
    button,
    "transitionrun",
    false,
    e => e.propertyName == "scale"
  );
}

function nativeMouse(type, target, options = { atCenter: true }) {
  return EventUtils.promiseNativeMouseEvent({ type, target, ...options });
}

async function openMainMenuAndHoverButton() {
  let button = document.getElementById("PanelUI-menu-button");
  await gCUITestUtils.openMainMenu();
  await nativeMouse("mousemove", button);
  await TestUtils.waitForCondition(() => button.matches(":hover"));
  return button;
}

add_task(async function test_click_anchor_to_close_panel() {
  let button = await openMainMenuAndHoverButton();

  let press = promiseScaleTransition(button);
  await gCUITestUtils.hidePanelMultiView(PanelUI.panel, () =>
    nativeMouse("mousedown", button)
  );
  Assert.ok(
    button.matches(":active"),
    "The anchor is :active while pressed to close the panel"
  );
  await press;
  Assert.ok(true, "The icon scales down when pressed");

  let release = promiseScaleTransition(button);
  await nativeMouse("mouseup", button);
  await release;
  Assert.ok(!button.matches(":active"), "The anchor is not :active on release");
  Assert.equal(PanelUI.panel.state, "closed", "The panel stays closed");
});

add_task(async function test_click_outside_does_not_activate_anchor() {
  let button = await openMainMenuAndHoverButton();
  let urlbar = gURLBar.inputField;

  await nativeMouse("mousemove", urlbar);
  await gCUITestUtils.hidePanelMultiView(PanelUI.panel, () =>
    nativeMouse("mousedown", urlbar)
  );
  Assert.ok(
    !button.matches(":active"),
    "The anchor is not :active when clicking outside the panel"
  );
  await nativeMouse("mouseup", urlbar);
});

add_task(async function test_escape_does_not_activate_anchor() {
  let button = await openMainMenuAndHoverButton();

  await gCUITestUtils.hidePanelMultiView(PanelUI.panel, () =>
    EventUtils.synthesizeKey("KEY_Escape")
  );
  Assert.ok(
    !button.matches(":active"),
    "The anchor is not :active when the panel is closed with Escape"
  );
});
