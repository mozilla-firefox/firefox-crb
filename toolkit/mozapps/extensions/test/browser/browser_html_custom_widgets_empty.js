/* Any copyright is dedicated to the Public Domain.
 * http://creativecommons.org/publicdomain/zero/1.0/ */

"use strict";

loadTestSubscript("head_custom_widgets.js");

const { sinon } = ChromeUtils.importESModule(
  "resource://testing-common/Sinon.sys.mjs"
);

let provider;

add_setup(async function () {
  provider = new MockProvider(["generatedwidget"]);
});

function getPromo(win) {
  return win.document.getElementById("custom-widgets-promo");
}

add_task(async function test_empty_state_card() {
  await pushCustomWidgetsPrefs();
  const win = await loadInitialView("generatedwidget");

  const promo = getPromo(win);
  ok(promo, "The empty state card is shown with no widgets");
  is(promo.imageAlignment, "end", "The image sits after the text");
  is(
    promo.imageSrc,
    "chrome://browser/content/widgets/kit-sparkle-ai.svg",
    "The card shows the Kit image"
  );
  is(
    promo.getAttribute("data-l10n-id"),
    "custom-widgets-empty-promo",
    "The card has the empty state message"
  );

  const button = promo.querySelector("#custom-widgets-create");
  ok(button, "The card has a create button");
  is(
    button.getAttribute("data-l10n-id"),
    "custom-widgets-create-button",
    "The button has the create string"
  );
  is(button.type, "primary", "The button is primary");

  await closeView(win);
});

add_task(async function test_create_opens_sidebar() {
  await pushCustomWidgetsPrefs();
  const win = await loadInitialView("generatedwidget");

  const { SidebarController } = win.windowRoot.window;
  const show = sinon.stub(SidebarController, "show");
  try {
    getPromo(win).querySelector("#custom-widgets-create").click();
    is(show.callCount, 1, "Clicking the button shows a sidebar once");
    is(
      show.firstCall.args[0],
      "viewWidgetsSidebar",
      "The Custom Widgets sidebar is shown"
    );
  } finally {
    show.restore();
  }

  await closeView(win);
});

add_task(async function test_card_uses_vibrant_background() {
  await pushCustomWidgetsPrefs();
  const win = await loadInitialView("generatedwidget");
  const promo = getPromo(win);
  await promo.updateComplete;

  const reference = win.document.createElement("div");
  reference.style.backgroundColor = "var(--promo-background-color-vibrant)";
  win.document.body.append(reference);
  const vibrant = win.getComputedStyle(reference).backgroundColor;
  reference.remove();
  isnot(
    vibrant,
    "rgba(0, 0, 0, 0)",
    "The vibrant promo token resolves in the page"
  );
  is(
    win.getComputedStyle(promo.shadowRoot.querySelector("moz-card"))
      .backgroundColor,
    vibrant,
    "The card has the vibrant background"
  );

  await closeView(win);
});

add_task(async function test_no_card_with_widgets() {
  await pushCustomWidgetsPrefs();
  const addons = createWidgets(provider, [{ name: "A widget" }]);
  const win = await loadInitialView("generatedwidget");

  is(getPromo(win), null, "No empty state card is shown with a widget");

  await closeView(win);
  removeWidgets(provider, addons);
});
