/* Any copyright is dedicated to the Public Domain.
   http://creativecommons.org/publicdomain/zero/1.0/ */

"use strict";

const { WidgetManager } = ChromeUtils.importESModule(
  "moz-src:///toolkit/components/widgets/WidgetManager.sys.mjs"
);

const ABOUT_OVERLAY_ID = "custom-widgets-about-overlay";
const ABOUT_TITLE_ID = "custom-widgets-about-title";

add_setup(mockAuthentication);

registerCleanupFunction(() => {
  Services.prefs.clearUserPref("browser.widgets.studio.order");
  Services.prefs.clearUserPref(
    "browser.newtabpage.activity-stream.widgets.order"
  );
});

function aboutMenuItem(menu) {
  return cardMenuItem(menu, "custom-widgets-card-menu-about");
}

function aboutOverlay() {
  return document.getElementById(ABOUT_OVERLAY_ID);
}

function screenRect(element) {
  let { left, top, right, bottom } = element.getBoundingClientRect();
  let { mozInnerScreenX: x, mozInnerScreenY: y } = element.documentGlobal;
  return { left: left + x, top: top + y, right: right + x, bottom: bottom + y };
}

function aboutOverlayRect() {
  return screenRect(aboutOverlay().panelContent);
}

function windowRect() {
  let { mozInnerScreenX: left, mozInnerScreenY: top } = window;
  return {
    left,
    top,
    right: left + window.innerWidth,
    bottom: top + window.innerHeight,
  };
}

function isNear(actual, expected, message) {
  Assert.lessOrEqual(
    Math.abs(actual - expected),
    1,
    `${message}: ${actual} ≈ ${expected}`
  );
}

function drawnCard(panel, id) {
  return TestUtils.waitForCondition(
    () => cardFor(panel, id)?.frame && cardFor(panel, id),
    "Card drawn"
  );
}

function waitForAboutShown() {
  return BrowserTestUtils.waitForEvent(
    document,
    "popupshown",
    false,
    event => event.target.id == ABOUT_OVERLAY_ID
  );
}

async function openAbout(card) {
  let menu = await openCardMenu(card);
  let shown = waitForAboutShown();
  await clickCardMenuItem(menu, aboutMenuItem(menu));
  await shown;
  return aboutOverlay();
}

async function closeAbout() {
  let panel = aboutOverlay();
  if (panel?.state != "open") {
    return;
  }
  let hidden = BrowserTestUtils.waitForEvent(panel, "popuphidden");
  panel.hidePopup();
  await hidden;
}

function menuButtonFocused(card) {
  return (
    card.ownerDocument.hasFocus() &&
    card.ownerDocument.activeElement == card &&
    card.shadowRoot.activeElement?.id == "menu-button"
  );
}

/**
 * Stubs a widget's install and update dates. Other widgets keep theirs.
 *
 * @param {object} widget - the WidgetManager widget
 * @param {Promise<?number>} installDate
 * @param {Promise<?number>} updateDate
 * @returns {object} the sinon sandbox; call restore() when done
 */
function stubDates(widget, installDate, updateDate) {
  let sandbox = sinon.createSandbox();
  // Widget instances are frozen, so stub the methods on the prototype.
  let proto = Object.getPrototypeOf(widget);
  for (let [method, date] of [
    ["getInstallDate", installDate],
    ["getUpdateDate", updateDate],
  ]) {
    let stub = sandbox.stub(proto, method).callsFake(function () {
      return this.id == widget.id ? date : stub.wrappedMethod.call(this);
    });
  }
  return sandbox;
}

/**
 * Opens About and waits until the sidebar requests the install date.
 *
 * @param {MozWidget} card - the widget's card
 * @param {object} widget - the WidgetManager widget
 * @returns {Promise<{installDate: object, dates: object}>}
 *   Call installDate.resolve() to let the request finish and dates.restore()
 *   to restore the original methods.
 */
async function startOpeningAbout(card, widget) {
  let installDate = Promise.withResolvers();
  let dates = stubDates(widget, installDate.promise, Promise.resolve(null));
  let menu = await openCardMenu(card);
  await clickCardMenuItem(menu, aboutMenuItem(menu));
  await TestUtils.waitForCondition(
    () => Object.getPrototypeOf(widget).getInstallDate.called,
    "The page asked for the install date"
  );
  return { installDate, dates };
}

function shownDates(about) {
  return [...about.querySelectorAll(".row:not(.description)")].map(row => [
    row.querySelector("dt").dataset.l10nId,
    JSON.parse(row.querySelector("dd").dataset.l10nArgs).date,
  ]);
}

add_task(async function test_about_opens_over_the_card() {
  const INSTALL_DATE = Date.UTC(2026, 0, 2);
  const UPDATE_DATE = Date.UTC(2026, 5, 7);
  let panel = await openWidgetsSidebar();
  let id = await installGeneratedWidget({
    name: "First",
    prompt: "Show the weather",
  });
  let card = await drawnCard(panel, id);
  let dates = stubDates(
    WidgetManager.getWidgetByID(id),
    Promise.resolve(INSTALL_DATE),
    Promise.resolve(UPDATE_DATE)
  );
  let about;
  try {
    about = await openAbout(card);
  } finally {
    dates.restore();
  }
  is(about.state, "open", "About overlay is open");
  is(about.ownerDocument, document, "About overlay is in the browser window");
  is(about.getAttribute("role"), "dialog", "About overlay is a dialog");
  let title = about.querySelector(`#${about.getAttribute("aria-labelledby")}`);
  await TestUtils.waitForCondition(
    () => title?.textContent == "About this custom widget",
    "Overlay is named by its title"
  );
  let description = about.querySelector(".description q");
  is(description?.textContent, "Show the weather", "Description shown");
  is(description?.dir, "auto", "Description takes its own direction");
  Assert.deepEqual(
    shownDates(about),
    [
      ["custom-widgets-about-created-label", INSTALL_DATE],
      ["custom-widgets-about-updated-label", UPDATE_DATE],
    ],
    "Created and Updated shown with their dates"
  );
  await TestUtils.waitForCondition(
    () =>
      [...about.querySelectorAll("dd[data-l10n-args]")].every(date =>
        date.textContent.trim()
      ),
    "Dates formatted"
  );
  ok(card.hasAttribute("about-open"), "Card dimmed");
  isnot(
    card.documentGlobal.getComputedStyle(card, "::after").content,
    "none",
    "Card draws its scrim"
  );
  await TestUtils.waitForCondition(
    () => about.querySelector("moz-button").matches(":focus"),
    "Close focused"
  );

  let cardRect = screenRect(card);
  let rect = aboutOverlayRect();
  isNear(rect.left, cardRect.left + 32, "Overlay starts 32px in from the card");
  isNear(rect.top, cardRect.top + 32, "Overlay starts 32px below the card");

  let hidden = BrowserTestUtils.waitForEvent(about, "popuphidden");
  about.querySelector("moz-button").click();
  await hidden;
  ok(!card.hasAttribute("about-open"), "Close removes the dimming");
  await TestUtils.waitForCondition(
    () => menuButtonFocused(card),
    "Close returns focus to the menu button"
  );

  await uninstallGeneratedWidgets();
  SidebarController.hide();
});

add_task(
  async function test_about_opens_towards_the_page_with_the_sidebar_on_the_right() {
    await SpecialPowers.pushPrefEnv({
      set: [["sidebar.position_start", false]],
    });
    let panel = await openWidgetsSidebar();
    let id = await installGeneratedWidget({ name: "First" });
    let card = await drawnCard(panel, id);

    await openAbout(card);
    let cardRect = screenRect(card);
    let rect = aboutOverlayRect();
    Assert.less(rect.left, cardRect.left, "Overlay grows towards the page");
    isNear(
      rect.right,
      cardRect.right - 32,
      "Overlay ends 32px in from the card"
    );
    isNear(rect.top, cardRect.top + 32, "Overlay starts 32px below the card");

    await closeAbout();
    await uninstallGeneratedWidgets();
    SidebarController.hide();
    await SpecialPowers.popPrefEnv();
  }
);

add_task(async function test_about_position_with_a_shadow_margin() {
  let panel = await openWidgetsSidebar();
  let id = await installGeneratedWidget({ name: "First" });
  let card = await drawnCard(panel, id);
  await openAbout(card);
  await closeAbout();

  // macOS has no shadow margin; Windows and Linux have one.
  aboutOverlay().style.setProperty("--panel-box-shadow-margin", "8px");
  await openAbout(card);
  let cardRect = screenRect(card);
  let rect = aboutOverlayRect();
  isNear(rect.left, cardRect.left + 32, "Overlay starts 32px in from the card");
  isNear(rect.top, cardRect.top + 32, "Overlay starts 32px below the card");

  await closeAbout();
  aboutOverlay().style.removeProperty("--panel-box-shadow-margin");
  await uninstallGeneratedWidgets();
  SidebarController.hide();
});

add_task(async function test_a_newer_about_cancels_a_pending_one() {
  let panel = await openWidgetsSidebar();
  let first = await drawnCard(
    panel,
    await installGeneratedWidget({ name: "First" })
  );
  let secondId = await installGeneratedWidget({ name: "Second" });
  let second = await drawnCard(panel, secondId);
  let shownTops = [];
  let onShown = event => {
    if (event.target.id == ABOUT_OVERLAY_ID) {
      shownTops.push(aboutOverlayRect().top);
    }
  };
  document.addEventListener("popupshown", onShown);

  // Hold the first About after its dates, while the overlay translates.
  let translation = Promise.withResolvers();
  let { l10n } = document;
  let { translateElements } = l10n;
  let heldTranslation = null;
  let translate = sinon.stub(l10n, "translateElements").callsFake(elements => {
    let translated = translateElements.call(l10n, elements);
    if (!heldTranslation && [...elements].some(el => el.id == ABOUT_TITLE_ID)) {
      heldTranslation = translated;
      return translation.promise.then(() => translated);
    }
    return translated;
  });
  let dates;
  try {
    let menu = await openCardMenu(first);
    await clickCardMenuItem(menu, aboutMenuItem(menu));
    await TestUtils.waitForCondition(
      () => !!heldTranslation,
      "First About translating"
    );

    let secondAbout = await startOpeningAbout(
      second,
      WidgetManager.getWidgetByID(secondId)
    );
    dates = secondAbout.dates;
    // Let the first About finish everything it waits for.
    await TestUtils.waitForCondition(
      () => aboutOverlay().querySelector("link").sheet,
      "Overlay styles loaded"
    );
    await heldTranslation;
    translation.resolve();
    await TestUtils.waitForTick();
    is(aboutOverlay().state, "closed", "The first About doesn't open");

    secondAbout.installDate.resolve(null);
    await TestUtils.waitForCondition(() => shownTops.length, "An About shows");
  } finally {
    translate.restore();
    dates?.restore();
    document.removeEventListener("popupshown", onShown);
  }
  await TestUtils.waitForTick();
  is(shownTops.length, 1, "Only one About shows");
  isNear(
    shownTops[0],
    screenRect(second).top + 32,
    "The About that shows is over the second card"
  );
  ok(!first.hasAttribute("about-open"), "First card not dimmed");
  ok(second.hasAttribute("about-open"), "Second card dimmed");
  isNear(
    aboutOverlayRect().top,
    screenRect(second).top + 32,
    "Overlay opens over the second card"
  );

  await closeAbout();
  await uninstallGeneratedWidgets();
  SidebarController.hide();
});

add_task(async function test_about_stays_inside_the_window() {
  let { outerWidth, outerHeight } = window;
  let resized = BrowserTestUtils.waitForEvent(window, "resize");
  window.resizeTo(outerWidth, 450);
  await resized;
  registerCleanupFunction(() => window.resizeTo(outerWidth, outerHeight));

  let panel = await openWidgetsSidebar();
  await installGeneratedWidget({ name: "First" });
  let id = await installGeneratedWidget({ name: "Second" });
  let card = await drawnCard(panel, id);

  await openAbout(card);
  let cardRect = screenRect(card);
  let rect = aboutOverlayRect();
  let win = windowRect();
  Assert.greater(
    cardRect.top + 32 + (rect.bottom - rect.top),
    win.bottom,
    "Unclamped, the overlay would hang past the window bottom"
  );
  Assert.lessOrEqual(rect.bottom, win.bottom + 1, "Overlay ends in the window");
  Assert.greaterOrEqual(rect.top, win.top - 1, "Overlay starts in the window");
  isNear(rect.left, cardRect.left + 32, "Overlay keeps its inline position");

  await closeAbout();
  await uninstallGeneratedWidgets();
  SidebarController.hide();
  resized = BrowserTestUtils.waitForEvent(window, "resize");
  window.resizeTo(outerWidth, outerHeight);
  await resized;
});

add_task(async function test_escape_returns_focus_to_the_menu_button() {
  let panel = await openWidgetsSidebar();
  let id = await installGeneratedWidget({ name: "First" });
  let card = await drawnCard(panel, id);

  let menu = card.querySelector(':scope > panel-list[slot="menu"]');
  let menuShown = BrowserTestUtils.waitForEvent(menu, "shown");
  EventUtils.synthesizeMouseAtCenter(
    card.shadowRoot.querySelector("#menu-button"),
    {},
    panel.documentGlobal
  );
  await menuShown;
  let shown = waitForAboutShown();
  await clickCardMenuItem(menu, aboutMenuItem(menu));
  await shown;
  let about = aboutOverlay();
  await TestUtils.waitForCondition(
    () => about.querySelector("moz-button").matches(":focus"),
    "Close focused"
  );

  let windowKeys = [];
  let onKeyDown = event => windowKeys.push(event.key);
  window.addEventListener("keydown", onKeyDown);
  let hidden = BrowserTestUtils.waitForEvent(about, "popuphidden");
  EventUtils.synthesizeKey("KEY_Escape", {}, window);
  await hidden;
  window.removeEventListener("keydown", onKeyDown);
  ok(!windowKeys.includes("Escape"), "Escape stops at the overlay");
  ok(!card.hasAttribute("about-open"), "Escape removes the dimming");
  await TestUtils.waitForCondition(
    () => menuButtonFocused(card),
    "Escape returns focus to the menu button"
  );

  await uninstallGeneratedWidgets();
  SidebarController.hide();
});

add_task(async function test_folding_the_group_closes_about() {
  let panel = await openWidgetsSidebar();
  let id = await installGeneratedWidget({ name: "First" });
  let card = await drawnCard(panel, id);

  let about = await openAbout(card);
  let hidden = BrowserTestUtils.waitForEvent(about, "popuphidden");
  await setGroupExpanded(panel, "sidebar", false);
  await hidden;
  ok(!card.hasAttribute("about-open"), "Folding removes the dimming");

  await setGroupExpanded(panel, "sidebar", true);
  await uninstallGeneratedWidgets();
  SidebarController.hide();
});

add_task(async function test_folding_while_dates_load_opens_nothing() {
  let panel = await openWidgetsSidebar();
  let id = await installGeneratedWidget({ name: "First" });
  let card = await drawnCard(panel, id);
  let shownPanels = [];
  let onShown = event => shownPanels.push(event.target.id);
  document.addEventListener("popupshown", onShown);

  let { installDate, dates } = await startOpeningAbout(
    card,
    WidgetManager.getWidgetByID(id)
  );
  try {
    await setGroupExpanded(panel, "sidebar", false);
    installDate.resolve(null);
    await TestUtils.waitForTick();
    await panel.updateComplete;

    ok(!aboutOverlay(), "No About overlay created");
    ok(!shownPanels.includes(ABOUT_OVERLAY_ID), "No About overlay shown");
    ok(!card.hasAttribute("about-open"), "Card not dimmed");
  } finally {
    dates.restore();
    document.removeEventListener("popupshown", onShown);
  }

  await setGroupExpanded(panel, "sidebar", true);
  await uninstallGeneratedWidgets();
  SidebarController.hide();
});

add_task(
  async function test_closing_the_sidebar_while_dates_load_opens_nothing() {
    let panel = await openWidgetsSidebar();
    let id = await installGeneratedWidget({ name: "First" });
    let card = await drawnCard(panel, id);
    let shownPanels = [];
    let onShown = event => shownPanels.push(event.target.id);
    document.addEventListener("popupshown", onShown);
    Services.fog.testResetFOG();

    let { installDate, dates } = await startOpeningAbout(
      card,
      WidgetManager.getWidgetByID(id)
    );
    try {
      SidebarController.hide();
      installDate.resolve(null);
      await TestUtils.waitForTick();

      ok(!shownPanels.includes(ABOUT_OVERLAY_ID), "No About overlay shown");
      ok(
        !Glean.customWidgets.openWidgetAbout.testGetValue(),
        "An open canceled before the overlay shows is not recorded"
      );
      ok(!aboutOverlay(), "No About overlay left in the window");
      ok(!card.hasAttribute("about-open"), "Card not dimmed");
    } finally {
      dates.restore();
      document.removeEventListener("popupshown", onShown);
    }

    await uninstallGeneratedWidgets();
  }
);

add_task(async function test_closing_the_sidebar_with_about_open() {
  let panel = await openWidgetsSidebar();
  let id = await installGeneratedWidget({ name: "First" });
  let card = await drawnCard(panel, id);

  let about = await openAbout(card);
  SidebarController.hide();
  await TestUtils.waitForCondition(
    () => !about.isConnected,
    "About overlay removed"
  );
  is(about.state, "closed", "About overlay closed");
  ok(!card.hasAttribute("about-open"), "Card not dimmed");

  await uninstallGeneratedWidgets();
});

add_task(async function test_a_missing_date_is_omitted() {
  const INSTALL_DATE = Date.UTC(2026, 0, 2);
  let panel = await openWidgetsSidebar();
  let id = await installGeneratedWidget({ name: "First" });
  let card = await drawnCard(panel, id);
  let dates = stubDates(
    WidgetManager.getWidgetByID(id),
    Promise.resolve(INSTALL_DATE),
    Promise.resolve(null)
  );

  let about;
  try {
    about = await openAbout(card);
  } finally {
    dates.restore();
  }
  Assert.deepEqual(
    shownDates(about),
    [["custom-widgets-about-created-label", INSTALL_DATE]],
    "Only Created shown"
  );

  await closeAbout();
  await uninstallGeneratedWidgets();
  SidebarController.hide();
});

add_task(async function test_about_body_is_named() {
  let accService = Cc["@mozilla.org/accessibilityService;1"].getService(
    Ci.nsIAccessibilityService
  );
  let panel = await openWidgetsSidebar();
  let id = await installGeneratedWidget({ name: "First" });
  let card = await drawnCard(panel, id);

  let about = await openAbout(card);
  let body = about.querySelector(".body");
  await TestUtils.waitForCondition(
    () => accService.getAccessibleFor(body)?.name == "About this custom widget",
    "Body named by the overlay title"
  );
  is(
    accService.getAccessibleFor(body).role,
    Ci.nsIAccessibleRole.ROLE_NON_NATIVE_DOCUMENT,
    "Body is a document"
  );

  await closeAbout();
  accService = null;
  await uninstallGeneratedWidgets();
  SidebarController.hide();
});

add_task(async function test_missing_dates_are_omitted() {
  let widget = WidgetManager.register({
    id: "about-no-addon@widgets",
    name: "No add-on",
    src: "about:blank",
    sizes: ["medium"],
    generated: true,
    prefBranch: "browser.widgets.test.about-no-addon",
  });
  registerCleanupFunction(() => {
    WidgetManager.unregister(widget.id);
    WidgetManager.cleanupPrefs(widget.id);
  });
  let panel = await openWidgetsSidebar();
  let card = await drawnCard(panel, widget.id);

  let about = await openAbout(card);
  ok(!about.querySelector("dt, dd"), "No Created or Updated rows");

  await closeAbout();
  WidgetManager.unregister(widget.id);
  SidebarController.hide();
});

add_task(async function test_open_widget_about_is_recorded_when_shown() {
  let panel = await openWidgetsSidebar();
  let id = await installGeneratedWidget({ name: "First" });
  let card = await drawnCard(panel, id);
  Services.fog.testResetFOG();

  await openAbout(card);
  is(
    Glean.customWidgets.openWidgetAbout.testGetValue()?.length,
    1,
    "The first shown About overlay is recorded"
  );
  await closeAbout();
  await openAbout(card);
  is(
    Glean.customWidgets.openWidgetAbout.testGetValue()?.length,
    2,
    "The second shown About overlay is recorded"
  );
  await closeAbout();
  is(
    Glean.customWidgets.openWidgetAbout.testGetValue()?.length,
    2,
    "Closing the overlay records nothing"
  );

  await uninstallGeneratedWidgets();
  SidebarController.hide();
});
