/* Any copyright is dedicated to the Public Domain.
 * https://creativecommons.org/publicdomain/zero/1.0/ */

"use strict";

add_setup(async function () {
  await SpecialPowers.pushPrefEnv({
    set: [["ui.prefersReducedMotion", 0]],
  });
});

function promiseScaleTransition(button, type = "transitionrun") {
  return BrowserTestUtils.waitForEvent(
    button,
    type,
    false,
    e => e.propertyName == "scale"
  );
}

function nativeMouse(type, target, options = { atCenter: true }) {
  return EventUtils.promiseNativeMouseEvent({ type, target, ...options });
}

function nativeTouch(state, target) {
  let { x, y, width, height } = target.getBoundingClientRect();
  let rect = window.windowUtils.toScreenRect(x, y, width, height);
  return new Promise(resolve =>
    window.windowUtils.sendNativeTouchPoint(
      0,
      state,
      rect.x + rect.width / 2,
      rect.y + rect.height / 2,
      1,
      90,
      resolve
    )
  );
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

  // Releasing before the icon has scaled down wouldn't run a transition.
  let press = promiseScaleTransition(button, "transitionend");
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

add_task(async function test_touch_anchor_to_close_panel() {
  if (AppConstants.platform == "macosx") {
    // Synthesized touches don't roll up popups on macOS.
    return;
  }

  let button = document.getElementById("PanelUI-menu-button");
  await nativeMouse("mousemove", gURLBar.inputField);
  await TestUtils.waitForCondition(() => !button.matches(":hover"));
  await gCUITestUtils.openMainMenu();

  let press = promiseScaleTransition(button);
  await gCUITestUtils.hidePanelMultiView(PanelUI.panel, () =>
    nativeTouch(window.windowUtils.TOUCH_CONTACT, button)
  );
  await press;
  Assert.ok(true, "The icon scales down when touched");

  // Windows also moves the mouse to the touched point, which can set :hover.
  let ignoreHover = AppConstants.platform == "win";
  await TestUtils.waitForCondition(
    () =>
      !button.matches(":active") && (ignoreHover || !button.matches(":hover")),
    "The anchor's pressed state is cleared while still touched"
  );
  await nativeTouch(window.windowUtils.TOUCH_REMOVE, button);
  Assert.equal(PanelUI.panel.state, "closed", "The panel stays closed");
});
