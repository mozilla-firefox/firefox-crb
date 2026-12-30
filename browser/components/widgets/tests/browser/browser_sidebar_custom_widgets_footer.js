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
const { GENERATION_ERRORS } = ChromeUtils.importESModule(
  "moz-src:///browser/components/widgets/WidgetGenerator.sys.mjs"
);
const { GeneratedWidgetsProvider } = ChromeUtils.importESModule(
  "moz-src:///toolkit/components/widgets/GeneratedWidgetsProvider.sys.mjs"
);

const CONTROL_PREF = "browser.ai.control.generatedWidgets";
const DEFAULT_PREF = "browser.ai.control.default";
const PROMPT = "weather in Paris";
const OTHER_PROMPT = "tides in Brest";
const BLOCKED_HEADING = "Your AI controls block custom widgets";
const BLOCKED_MESSAGE =
  "To create a widget, enable custom widgets in your settings.";
const BLOCKED_ANNOUNCEMENT = `${BLOCKED_HEADING} ${BLOCKED_MESSAGE}`;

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

/**
 * Blocks custom widgets while a submitted request runs, so it fails as
 * blocked.
 *
 * @param {?Element} panel - The Custom Widgets sidebar, or null if it's closed.
 * @param {{respond: Function, run: Promise}} submitted - from submitPrompt()
 */
async function failBlocked(panel, { respond, run }) {
  await setBlocked(true);
  let recorded = BrowserTestUtils.waitForEvent(
    WidgetsController.lastFailure,
    "update"
  );
  respond(simulateWriteFileResponse(WIDGET_FILES));
  await Assert.rejects(
    run,
    error => error.code == GENERATION_ERRORS.BLOCKED,
    "The request fails as blocked"
  );
  await recorded;
  await panel?.updateComplete;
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
    cardFor(panel, id).frame.focus();
    let button = await TestUtils.waitForCondition(
      () => editButtonFor(panel, id),
      "Edit button shown"
    );
    ok(button.disabled, "Edit is disabled for the cards");

    await unblock();
    await waitForBlockedMessage(panel, false);
    ok(isShown(panel.composer), "The composer is shown");
    let chip = panel.composer.shadowRoot.querySelector("smartwindow-chip");
    ok(chip, "The chip is shown");
    is(chip.label, "Test weather", "The chip names the widget");
  })
);

add_task(
  withBaseline(async function test_blocked_failure_goes_to_footer() {
    let panel = await openWidgetsSidebar();
    await typePrompt(panel, PROMPT);
    await failBlocked(panel, await submitPrompt(panel));
    ok(!isShown(panel.placeholder), "No placeholder is shown");
    await waitForBlockedMessage(panel);

    await unblock();
    await waitForBlockedMessage(panel, false);
    ok(isShown(panel.composer), "The composer is shown");
    is(panel.composer.value, PROMPT, "The composer has the failed prompt");
    ok(
      !panel.composer.shadowRoot.querySelector("#error"),
      "No error above the field"
    );
  })
);

add_task(
  withBaseline(async function test_blocked_failure_edit_keeps_chip() {
    let id = await installGeneratedWidget({ name: "Test weather" });
    let panel = await openWidgetsSidebar();
    await editWidget(panel, id);
    await typePrompt(panel, PROMPT);
    await failBlocked(panel, await submitPrompt(panel));
    await waitForBlockedMessage(panel);

    await unblock();
    await waitForBlockedMessage(panel, false);
    ok(isShown(panel.composer), "The composer is shown");
    is(panel.composer.value, PROMPT, "The composer has the failed prompt");
    await panel.composer.updateComplete;
    let chip = panel.composer.shadowRoot.querySelector("smartwindow-chip");
    is(chip?.label, "Test weather", "The chip names the widget");
  })
);

add_task(
  withBaseline(async function test_blocked_failure_opened_later() {
    let panel = await openWidgetsSidebar();
    await typePrompt(panel, PROMPT);
    let submitted = await submitPrompt(panel);
    closeWidgetsSidebar();
    await failBlocked(null, submitted);

    panel = await openWidgetsSidebar();
    await waitForBlockedMessage(panel);
    await unblock();
    await waitForBlockedMessage(panel, false);
    ok(isShown(panel.composer), "The composer is shown");
    is(panel.composer.value, PROMPT, "The composer has the failed prompt");
  })
);

add_task(
  withBaseline(async function test_blocked_failure_not_shown_again() {
    let panel = await openWidgetsSidebar();
    await typePrompt(panel, PROMPT);
    await failBlocked(panel, await submitPrompt(panel));
    await unblock();
    await waitForBlockedMessage(panel, false);
    is(panel.composer.value, PROMPT, "The composer has the failed prompt");

    closeWidgetsSidebar();
    panel = await openWidgetsSidebar();
    await panel.updateComplete;
    is(panel.widgets.failed, null, "The failure is dismissed");
    is(panel.composer.value, "", "The composer is empty");
  })
);

add_task(
  withBaseline(async function test_blocked_failure_keeps_other_window_draft() {
    let panel = await openWidgetsSidebar();
    let win = await BrowserTestUtils.openNewBrowserWindow();
    try {
      let otherPanel = await openWidgetsSidebar(win);
      await typePrompt(otherPanel, OTHER_PROMPT);

      await SimpleTest.promiseFocus(window);
      await typePrompt(panel, PROMPT);
      await failBlocked(panel, await submitPrompt(panel));
      await otherPanel.updateComplete;

      await unblock();
      await waitForBlockedMessage(otherPanel, false);
      ok(isShown(otherPanel.composer), "The other composer is shown");
      is(otherPanel.composer.value, OTHER_PROMPT, "The draft is kept");
    } finally {
      await BrowserTestUtils.closeWindow(win);
      await SimpleTest.promiseFocus(window);
    }
  })
);

add_task(
  withBaseline(async function test_blocked_failure_survives_for_new_window() {
    let panel = await openWidgetsSidebar();
    await typePrompt(panel, PROMPT);
    await failBlocked(panel, await submitPrompt(panel));
    await waitForBlockedMessage(panel);

    let win = await BrowserTestUtils.openNewBrowserWindow();
    try {
      let otherPanel = await openWidgetsSidebar(win);
      await waitForBlockedMessage(otherPanel);
      ok(panel.widgets.failed, "The failure is kept while blocked");

      await unblock();
      await waitForBlockedMessage(otherPanel, false);
      ok(isShown(otherPanel.composer), "The other composer is shown");
      is(
        otherPanel.composer.value,
        PROMPT,
        "The other composer has the failed prompt"
      );
    } finally {
      await BrowserTestUtils.closeWindow(win);
      await SimpleTest.promiseFocus(window);
    }
  })
);

function waitForSettingsButtonFocus(panel) {
  return TestUtils.waitForCondition(
    () =>
      panel.shadowRoot.activeElement == panel.blockedSettingsButton &&
      panel.ownerDocument.activeElement == panel,
    "Go to settings focused"
  );
}

/**
 * Waits for the blocked message translation and the settings button to render.
 *
 * @param {Element} panel - the sidebar-widget-studio
 */
async function settleBlockedMessage(panel) {
  await panel.updateComplete;
  await panel.ownerDocument.l10n.translateElements([
    panel.shadowRoot.querySelector("#blocked-message-text"),
  ]);
  await panel.blockedSettingsButton.updateComplete;
  await TestUtils.waitForTick();
}

add_task(
  withBaseline(async function test_focus_moves_to_settings_button_and_back() {
    let panel = await openWidgetsSidebar();
    await waitForComposerFocus(panel);

    await setBlocked(true);
    await waitForBlockedMessage(panel);
    await waitForSettingsButtonFocus(panel);
    ok(true, "Focus moves to Go to settings");

    await unblock();
    await waitForBlockedMessage(panel, false);
    await waitForComposerFocus(panel);
    ok(true, "Focus moves back to the composer");
  })
);

add_task(
  withBaseline(async function test_focus_from_placeholder() {
    let panel = await openWidgetsSidebar();
    await typePrompt(panel, PROMPT);
    let submitted = await submitPrompt(panel);
    await TestUtils.waitForCondition(
      () => panel.shadowRoot.activeElement == panel.placeholder,
      "Placeholder focused"
    );

    await failBlocked(panel, submitted);
    await waitForBlockedMessage(panel);
    await waitForSettingsButtonFocus(panel);
    ok(true, "Focus moves from the placeholder to Go to settings");
  })
);

add_task(
  withBaseline(async function test_focus_target_skips_hidden_composer() {
    await setBlocked(true);
    let panel = await openWidgetsSidebar();
    await waitForBlockedMessage(panel);
    await settleBlockedMessage(panel);

    SidebarController.panelHeader.closeButton.focus();
    isnot(
      panel.shadowRoot.activeElement,
      panel.blockedSettingsButton,
      "Go to settings is not focused before the sidebar focus event"
    );
    await panel.handleSidebarFocusedEvent();
    is(
      panel.shadowRoot.activeElement,
      panel.blockedSettingsButton,
      "Sidebar focus moves to Go to settings"
    );
  })
);

add_task(
  withBaseline(async function test_focus_stays_in_page() {
    let panel = await openWidgetsSidebar();
    await waitForComposerFocus(panel);
    gBrowser.selectedBrowser.focus();
    await setBlocked(true);
    await waitForBlockedMessage(panel);
    await settleBlockedMessage(panel);
    is(
      document.activeElement,
      gBrowser.selectedBrowser,
      "Focus stays in the page"
    );
  })
);

add_task(
  withBaseline(async function test_blocked_not_announced_without_focus() {
    let panel = await openWidgetsSidebar();
    await waitForComposerFocus(panel);
    gBrowser.selectedBrowser.focus();
    ok(!panel.ownerDocument.hasFocus(), "The sidebar has no focus");
    let ariaNotify = sinon.spy(panel, "ariaNotify");
    try {
      await setBlocked(true);
      await waitForBlockedMessage(panel);
      await settleBlockedMessage(panel);
      is(ariaNotify.callCount, 0, "No announcement");
    } finally {
      ariaNotify.restore();
    }
  })
);

add_task(
  withBaseline(async function test_failure_announced_without_focus() {
    let panel = await openWidgetsSidebar();
    await typePrompt(panel, PROMPT);
    let submitted = await submitPrompt(panel);
    gBrowser.selectedBrowser.focus();
    let ariaNotify = sinon.spy(panel, "ariaNotify");
    try {
      await failBlocked(panel, submitted);
      await waitForBlockedMessage(panel);
      await settleBlockedMessage(panel);
      Assert.deepEqual(
        ariaNotify.args,
        [[BLOCKED_ANNOUNCEMENT, { priority: "high" }]],
        "The failed request is announced once"
      );
    } finally {
      ariaNotify.restore();
    }
  })
);

add_task(
  withBaseline(async function test_build_while_blocked_focuses_widget() {
    let panel = await openWidgetsSidebar();
    await typePrompt(panel, PROMPT);
    let { respond, run } = await submitPrompt(panel);
    await TestUtils.waitForCondition(
      () => panel.shadowRoot.activeElement == panel.placeholder,
      "Placeholder focused"
    );
    let install = sinon
      .stub(GeneratedWidgetsProvider, "install")
      .callsFake(async (...args) => {
        await setBlocked(true);
        await panel.updateComplete;
        return install.wrappedMethod.apply(GeneratedWidgetsProvider, args);
      });
    try {
      respond(simulateWriteFileResponse(WIDGET_FILES));
      await mockEngine.respondTo({
        purpose: PURPOSES.WIDGET_GENERATION,
        response: "Done.",
      });
      let { id } = await run;
      let frame = () => cardFor(panel, id)?.frame;
      await TestUtils.waitForCondition(
        () =>
          panel.ownerDocument.activeElement == frame() ||
          panel.shadowRoot.activeElement == panel.blockedSettingsButton,
        "Focus moves on"
      );
      ok(isShown(blockedMessage(panel)), "The blocked message is shown");
      is(
        panel.ownerDocument.activeElement,
        frame(),
        "The new widget card is focused"
      );
    } finally {
      install.restore();
    }
  })
);

add_task(
  withBaseline(async function test_edit_while_blocked_focuses_settings() {
    let id = await installGeneratedWidget({ name: "Test weather" });
    await setBlocked(true);
    let panel = await openWidgetsSidebar();
    await waitForBlockedMessage(panel);
    await settleBlockedMessage(panel);

    await editWidget(panel, id);
    await TestUtils.waitForCondition(() => panel.editing, "Editing");
    await panel.updateComplete;
    await panel.blockedSettingsButton.updateComplete;
    await TestUtils.waitForTick();
    is(
      panel.shadowRoot.activeElement,
      panel.blockedSettingsButton,
      "Focus moves to Go to settings"
    );
  })
);

add_task(
  withBaseline(async function test_focus_stays_in_other_window() {
    let panel = await openWidgetsSidebar();
    await waitForComposerFocus(panel);
    let win = await BrowserTestUtils.openNewBrowserWindow();
    try {
      is(
        panel.shadowRoot.activeElement,
        panel.composer,
        "The composer is still the sidebar's focused element"
      );
      ok(!panel.ownerDocument.hasFocus(), "The sidebar has no focus");
      await setBlocked(true);
      await waitForBlockedMessage(panel);
      await settleBlockedMessage(panel);
      await TestUtils.waitForTick();
      is(Services.focus.activeWindow, win, "The other window stays active");
      isnot(
        panel.shadowRoot.activeElement,
        panel.blockedSettingsButton,
        "Go to settings is not focused"
      );
    } finally {
      await BrowserTestUtils.closeWindow(win);
      await SimpleTest.promiseFocus(window);
    }
  })
);

add_task(
  withBaseline(async function test_announces_blocked_once() {
    let panel = await openWidgetsSidebar();
    await typePrompt(panel, PROMPT);
    let submitted = await submitPrompt(panel);
    let ariaNotify = sinon.spy(panel, "ariaNotify");
    try {
      await failBlocked(panel, submitted);
      await waitForBlockedMessage(panel);
      await TestUtils.waitForCondition(() => ariaNotify.called, "Announced");
      await settleBlockedMessage(panel);
      is(ariaNotify.callCount, 1, "One announcement");
      Assert.deepEqual(
        ariaNotify.firstCall.args,
        [BLOCKED_ANNOUNCEMENT, { priority: "high" }],
        "The blocked message is announced at high priority"
      );
    } finally {
      ariaNotify.restore();
    }
  })
);

add_task(
  withBaseline(async function test_announces_again_after_unblock() {
    let panel = await openWidgetsSidebar();
    let ariaNotify = sinon.spy(panel, "ariaNotify");
    try {
      await setBlocked(true);
      await waitForBlockedMessage(panel);
      await TestUtils.waitForCondition(() => ariaNotify.called, "Announced");

      await unblock();
      await waitForBlockedMessage(panel, false);
      await setBlocked(true);
      await waitForBlockedMessage(panel);
      await TestUtils.waitForCondition(
        () => ariaNotify.callCount == 2,
        "Announced again"
      );
      await settleBlockedMessage(panel);
      is(ariaNotify.callCount, 2, "Two announcements");
    } finally {
      ariaNotify.restore();
    }
  })
);

add_task(
  withBaseline(async function test_no_announcement_on_open() {
    let lookup = holdSignedInUser();
    await setBlocked(true);
    let panel = await openWidgetsSidebar(window, { waitForStatus: false });
    ok(panel.authentication.isStatusPending, "The status is loading");
    let ariaNotify = sinon.spy(panel, "ariaNotify");
    try {
      setSignedIn(true);
      lookup.resolve(null);
      await waitForSignInStatus(panel);
      await waitForBlockedMessage(panel);
      await settleBlockedMessage(panel);
      is(ariaNotify.callCount, 0, "No announcement on open");
    } finally {
      ariaNotify.restore();
    }
  })
);

add_task(
  withBaseline(async function test_blocked_failure_fills_once() {
    let panel = await openWidgetsSidebar();
    await typePrompt(panel, PROMPT);
    await failBlocked(panel, await submitPrompt(panel));
    is(panel.composer.value, PROMPT, "The hidden composer has the prompt");

    panel.composer.value = "";
    panel.requestUpdate();
    await panel.updateComplete;
    is(panel.composer.value, "", "The prompt is not filled again");
  })
);
