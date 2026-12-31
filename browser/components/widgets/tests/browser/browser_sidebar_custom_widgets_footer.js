/* Any copyright is dedicated to the Public Domain.
   http://creativecommons.org/publicdomain/zero/1.0/ */

"use strict";

const { WidgetCreator } = ChromeUtils.importESModule(
  "moz-src:///browser/components/widgets/WidgetCreator.sys.mjs"
);
const { WidgetsController } = ChromeUtils.importESModule(
  "moz-src:///browser/components/widgets/WidgetsController.sys.mjs"
);
const { PURPOSES } = ChromeUtils.importESModule(
  "moz-src:///browser/components/aiwindow/models/Utils.sys.mjs"
);
const { MockRegistrar } = ChromeUtils.importESModule(
  "resource://testing-common/MockRegistrar.sys.mjs"
);

const CONTROL_PREF = "browser.ai.control.generatedWidgets";
const DEFAULT_PREF = "browser.ai.control.default";
const OTHER_PROMPT = "tides in Brest";
const BLOCKED_HEADING = "Your AI controls block custom widgets";
const BLOCKED_MESSAGE =
  "To create a widget, enable custom widgets in your settings.";

let mockEngine;
let createSpy;

add_setup(async function () {
  await mockAuthentication();
  ({ mockEngine } = await mockWidgetCreation());
  createSpy = sinon.spy(WidgetCreator, "create");
  registerCleanupFunction(() => {
    createSpy.restore();
    Services.prefs.clearUserPref("identity.fxaccounts.account.device.name");
    Services.prefs.clearUserPref("browser.widgets.generated.promptTip.seen");
    Services.prefs.clearUserPref("browser.widgets.studio.order");
    Services.prefs.clearUserPref(
      "browser.newtabpage.activity-stream.widgets.order"
    );
  });

  // Suppress native notifications while the Custom Widgets sidebar is closed.
  let service = {
    QueryInterface: ChromeUtils.generateQI(["nsIAlertsService"]),
    showAlert() {},
    closeAlert() {},
  };
  let cid = MockRegistrar.register("@mozilla.org/alerts-service;1", service);
  registerCleanupFunction(() => MockRegistrar.unregister(cid));
});

/**
 * Runs a test from a clean baseline and restores it afterwards.
 *
 * @param {Function} fn - the test body
 * @returns {Function} the test function
 */
function withBaseline(fn) {
  let wrapper = async function () {
    setSignedIn(true);
    try {
      await fn();
    } finally {
      closeWidgetsSidebar();
      if (WidgetCreator.pending) {
        WidgetCreator.cancel();
        await WidgetCreator.pending.catch(() => {});
      }
      await SpecialPowers.flushPrefEnv();
      await uninstallGeneratedWidgets();
      WidgetsController.lastFailure.clear();
      setSignedIn(true);
    }
  };
  Object.defineProperty(wrapper, "name", { value: fn.name });
  return wrapper;
}

function pushPref(name, value) {
  return SpecialPowers.pushPrefEnv({ set: [[name, value]] });
}

function setBlocked(blocked) {
  return pushPref(CONTROL_PREF, blocked ? "blocked" : "available");
}

function unblock() {
  return setBlocked(false);
}

function blockedMessage(panel) {
  return panel.shadowRoot.querySelector("#blocked-message");
}

function isShown(element) {
  return !!element?.checkVisibility();
}

async function waitForBlockedMessage(panel, shown = true) {
  await TestUtils.waitForCondition(
    () => isShown(blockedMessage(panel)) == shown,
    `Blocked message ${shown ? "shown" : "hidden"}`
  );
  await panel.updateComplete;
}

function waitForComposerFocus(panel) {
  return TestUtils.waitForCondition(
    () => panel.composer?.shadowRoot.activeElement?.localName == "textarea",
    "Composer focused"
  );
}

async function typePrompt(panel, prompt) {
  await panel.updateComplete;
  await waitForComposerFocus(panel);
  EventUtils.sendString(prompt, panel.documentGlobal);
}

/**
 * Submits the focused composer and waits for the model request.
 *
 * @param {Element} panel - the sidebar-widget-studio
 * @returns {Promise<{request: object, respond: Function, reject: Function,
 *   run: Promise}>} the captured request and the WidgetCreator.create call it
 *   belongs to
 */
// eslint-disable-next-line no-unused-vars
async function submitPrompt(panel) {
  EventUtils.synthesizeKey("KEY_Enter", {}, panel.documentGlobal);
  let { request, respond, reject } = await mockEngine.captureRequest({
    purpose: PURPOSES.WIDGET_GENERATION,
  });
  await panel.updateComplete;
  return { request, respond, reject, run: createSpy.lastCall.returnValue };
}

function editButtonFor(panel, id) {
  return panel.querySelector(
    `.card-actions[widget-id="${id}"] .edit-widget-button`
  );
}

/**
 * Focuses a widget's card and clicks its Edit button.
 *
 * @param {Element} panel - the sidebar-widget-studio
 * @param {string} id - the widget's id
 */
async function editWidget(panel, id) {
  await TestUtils.waitForCondition(
    () => cardFor(panel, id)?.frame,
    "Card drawn"
  );
  cardFor(panel, id).frame.focus();
  let button = await TestUtils.waitForCondition(
    () => editButtonFor(panel, id),
    "Edit button shown"
  );
  button.scrollIntoView();
  EventUtils.synthesizeMouseAtCenter(button, {}, panel.documentGlobal);
}

add_task(
  withBaseline(async function test_blocked_at_open() {
    await setBlocked(true);
    let panel = await openWidgetsSidebar();
    await waitForBlockedMessage(panel);

    let message = blockedMessage(panel);
    is(
      message.getAttribute("aria-labelledby"),
      "blocked-message-text",
      "The message is labelled by its text"
    );
    let text = message.querySelector("#blocked-message-text");
    await text.updateComplete;
    is(
      text.shadowRoot.querySelector(".heading").textContent,
      BLOCKED_HEADING,
      "The heading is shown"
    );
    is(
      text.shadowRoot.querySelector(".message").textContent,
      BLOCKED_MESSAGE,
      "The message is shown"
    );
    let button = panel.blockedSettingsButton;
    await TestUtils.waitForCondition(
      () => button.label == "Go to settings",
      "The button is labelled"
    );
    ok(isShown(button), "The button is shown");
    ok(!isShown(panel.composer), "The composer is hidden");
  })
);

add_task(
  withBaseline(async function test_blocked_hides_compose_button() {
    let panel = await openWidgetsSidebar();
    await waitForComposerFocus(panel);
    EventUtils.synthesizeKey("KEY_Escape", {}, panel.documentGlobal);
    await TestUtils.waitForCondition(
      () => isShown(panel.composeButton),
      "The compose button is shown"
    );

    await setBlocked(true);
    await waitForBlockedMessage(panel);
    ok(!isShown(panel.composeButton), "The compose button is hidden");

    panel.menuButton.focus();
    for (let i = 0; i < 6; i++) {
      EventUtils.synthesizeKey("KEY_Tab", {}, panel.documentGlobal);
      isnot(
        panel.shadowRoot.activeElement,
        panel.composeButton,
        "Tab doesn't reach the compose button"
      );
    }

    await unblock();
    await waitForBlockedMessage(panel, false);
    ok(isShown(panel.composeButton), "The compose button is shown again");
  })
);

add_task(
  withBaseline(async function test_blocked_live_keeps_draft() {
    let panel = await openWidgetsSidebar();
    await typePrompt(panel, OTHER_PROMPT);

    await setBlocked(true);
    await waitForBlockedMessage(panel);
    ok(!isShown(panel.composer), "The composer is hidden");

    await unblock();
    await waitForBlockedMessage(panel, false);
    ok(isShown(panel.composer), "The composer is shown again");
    is(panel.composer.value, OTHER_PROMPT, "The draft is kept");
  })
);

add_task(
  withBaseline(async function test_block_ai_enhancements() {
    await pushPref(CONTROL_PREF, "default");
    let panel = await openWidgetsSidebar();
    ok(!isShown(blockedMessage(panel)), "Not blocked while allowed");
    await pushPref(DEFAULT_PREF, "blocked");
    await panel.updateComplete;
    ok(isShown(blockedMessage(panel)), "The message is shown");
  })
);

add_task(
  withBaseline(async function test_status_loading_shows_nothing() {
    let lookup = holdSignedInUser();
    await setBlocked(true);
    let panel = await openWidgetsSidebar(window, { waitForStatus: false });
    await panel.updateComplete;
    ok(!isShown(blockedMessage(panel)), "No blocked message while loading");
    ok(!isShown(panel.composer), "No composer while loading");

    lookup.resolve(null);
    await waitForSignInStatus(panel);
    ok(
      isShown(panel.shadowRoot.querySelector("#sign-in-prompt")),
      "The sign-in prompt is shown"
    );
    ok(!isShown(blockedMessage(panel)), "No blocked message once signed out");
  })
);

add_task(
  withBaseline(async function test_signed_out_and_blocked() {
    setSignedIn(false);
    await setBlocked(true);
    let panel = await openWidgetsSidebar();
    ok(
      isShown(panel.shadowRoot.querySelector("#sign-in-prompt")),
      "The sign-in prompt is shown with no widgets"
    );
    ok(!isShown(blockedMessage(panel)), "No blocked message");
    closeWidgetsSidebar();

    await installGeneratedWidget({ name: "Test weather" });
    panel = await openWidgetsSidebar();
    ok(
      isShown(panel.shadowRoot.querySelector("#sign-in-message")),
      "The sign-in message is shown with a widget"
    );
    ok(!isShown(blockedMessage(panel)), "No blocked message");
  })
);

add_task(
  withBaseline(async function test_go_to_settings() {
    await pushPref("browser.preferences.aiControls", true);
    await setBlocked(true);
    let panel = await openWidgetsSidebar();
    await waitForBlockedMessage(panel);

    // openPreferences reuses a blank selected tab, so give it a throwaway one.
    let tab = await BrowserTestUtils.openNewForegroundTab(gBrowser);
    try {
      let loaded = BrowserTestUtils.browserLoaded(
        tab.linkedBrowser,
        false,
        url => url.startsWith("about:settings") || url.startsWith("about:pref")
      );
      let button = panel.blockedSettingsButton;
      await TestUtils.waitForCondition(
        () => button.label == "Go to settings",
        "The button is labelled"
      );
      EventUtils.synthesizeMouseAtCenter(button, {}, panel.documentGlobal);
      await loaded;
      let doc = tab.linkedBrowser.contentDocument;
      await TestUtils.waitForCondition(
        () =>
          doc.defaultView.wrappedJSObject.gLastCategory?.category == "paneAi",
        "The AI pane is shown"
      );
      let fieldset = doc.querySelector(
        'moz-fieldset[data-subcategory~="custom-widgets"]'
      );
      ok(fieldset, "The Custom Widgets fieldset is a spotlight target");
      await TestUtils.waitForCondition(
        () => fieldset.classList.contains("spotlight"),
        "The fieldset is highlighted"
      );
    } finally {
      BrowserTestUtils.removeTab(tab);
    }
  })
);

add_task(
  withBaseline(async function test_edit_while_blocked() {
    let id = await installGeneratedWidget({ name: "Test weather" });
    await setBlocked(true);
    let panel = await openWidgetsSidebar();
    await waitForBlockedMessage(panel);

    await editWidget(panel, id);
    await panel.updateComplete;
    ok(isShown(blockedMessage(panel)), "The message stays");
    ok(!isShown(panel.composer), "The composer stays hidden");
    ok(editButtonFor(panel, id).disabled, "Edit is disabled for the cards");

    await unblock();
    await waitForBlockedMessage(panel, false);
    ok(isShown(panel.composer), "The composer is shown");
    let chip = panel.composer.shadowRoot.querySelector("smartwindow-chip");
    ok(chip, "The chip is shown");
    is(chip.label, "Test weather", "The chip names the widget");
  })
);
