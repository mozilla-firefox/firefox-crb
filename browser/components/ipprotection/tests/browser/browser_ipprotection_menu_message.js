/* Any copyright is dedicated to the Public Domain.
 * http://creativecommons.org/publicdomain/zero/1.0/ */

"use strict";

const { ASRouter } = ChromeUtils.importESModule(
  "resource:///modules/asrouter/ASRouter.sys.mjs"
);
const { MenuMessage } = ChromeUtils.importESModule(
  "resource:///modules/asrouter/MenuMessage.sys.mjs"
);
const { BANDWIDTH } = ChromeUtils.importESModule(
  "chrome://browser/content/ipprotection/ipprotection-constants.mjs"
);

const MAX_BYTES = BANDWIDTH.MAX_IN_GB * BANDWIDTH.BYTES_IN_GB;
const FIRST_SHOWN_PREF =
  "browser.newtabpage.activity-stream.asrouter.menuMessageFirstShown";
const ACTIVE_MESSAGES_PREF =
  "browser.newtabpage.activity-stream.asrouter.menuMessageActive";

const TRIGGER = {
  id: "menuOpened",
  context: { source: MenuMessage.SOURCES.IPPROTECTION_PANEL },
};

let sandbox;
let sendTriggerStub;
let addImpressionStub;
let blockMessageStub;

add_setup(async function () {
  await ASRouter.waitForInitialized;
  sandbox = sinon.createSandbox();
  sendTriggerStub = sandbox.stub(ASRouter, "sendTriggerMessage").resolves();
  addImpressionStub = sandbox.stub(ASRouter, "addImpression");
  blockMessageStub = sandbox.stub(ASRouter, "blockMessageById").resolves();

  setupService({ isReady: true });
  IPProtectionService.updateState();
  await waitForServiceState(IPProtectionStates.READY);

  registerCleanupFunction(async () => {
    if (IPProtection.getPanel(window)?.active) {
      await closePanel();
    }
    sandbox.restore();
    Services.prefs.clearUserPref(FIRST_SHOWN_PREF);
    Services.prefs.clearUserPref(ACTIVE_MESSAGES_PREF);
    cleanupService();
  });
});

/**
 * @param {object} [options]
 * @param {string} [options.id] The message id, also used as its primary text.
 * @param {number} [options.priority] The message priority.
 * @param {object} [options.content] Extra content properties.
 * @returns {object} A menu message for the VPN panel.
 */
function buildPanelMessage({
  id = "TEST_IPPROTECTION_PANEL_MESSAGE",
  priority,
  content = {},
} = {}) {
  return {
    id,
    template: "menu_message",
    ...(priority !== undefined ? { priority } : {}),
    content: {
      messageType: MenuMessage.MESSAGE_TYPES.IPPROTECTION_PANEL,
      layout: "split",
      primaryText: id,
      secondaryText: "Secondary text",
      closeAction: { type: "CANCEL" },
      ...content,
    },
  };
}

async function openReadyPanel(state = {}) {
  return openPanel({ unauthenticated: false, error: "", ...state });
}

function getActiveMessageId() {
  return JSON.parse(Services.prefs.getStringPref(ACTIVE_MESSAGES_PREF, "{}"))[
    MenuMessage.SOURCES.IPPROTECTION_PANEL
  ];
}

function resetStubs() {
  sendTriggerStub.resetHistory();
  addImpressionStub.resetHistory();
  blockMessageStub.resetHistory();
}

/**
 * Asks MenuMessage to show a message in the panel.
 *
 * @param {Element} content The ipprotection-content element.
 * @param {object} message The message to show.
 * @returns {Promise<Element|null>} The menu-message element in the panel
 *   afterwards, if any.
 */
async function showPanelMessage(content, message) {
  await MenuMessage.showMenuMessage(gBrowser.selectedBrowser, message, TRIGGER);
  let msgElement = content.querySelector("menu-message");
  await msgElement?.updateComplete;
  return msgElement;
}

/**
 * Tests that the menuOpened trigger is sent once the message slots are
 * rendered, and not while the panel shows a view without them.
 */
add_task(async function test_trigger_sent_when_slots_available() {
  resetStubs();

  let content = await openPanel({ unauthenticated: true, error: "" });
  Assert.ok(
    !content.shadowRoot.querySelector("slot"),
    "Slots aren't rendered while unauthenticated."
  );
  Assert.ok(
    sendTriggerStub.neverCalledWithMatch({ id: "menuOpened" }),
    "menuOpened isn't sent while the slots aren't rendered."
  );

  await setPanelState({ unauthenticated: false });
  await TestUtils.waitForCondition(() =>
    sendTriggerStub.calledWithMatch({ id: "menuOpened" })
  );
  let menuOpenedCalls = sendTriggerStub
    .getCalls()
    .filter(call => call.args[0]?.id === "menuOpened");
  Assert.equal(menuOpenedCalls.length, 1, "menuOpened is sent once.");
  Assert.deepEqual(
    menuOpenedCalls[0].args[0].context,
    { source: MenuMessage.SOURCES.IPPROTECTION_PANEL },
    "menuOpened is sent with the ipprotection_panel source."
  );

  await closePanel();
});

/**
 * Tests that the panel renders the message slots in order around the
 * bandwidth usage.
 */
add_task(async function test_slot_order() {
  let content = await openReadyPanel({
    bandwidthUsage: { max: MAX_BYTES, remaining: MAX_BYTES / 2 },
  });

  let slots = [...content.shadowRoot.querySelectorAll("slot")];
  Assert.deepEqual(
    slots.map(slot => slot.name),
    Object.values(MenuMessage.IPPROTECTION_PANEL_SLOTS),
    "Slots are rendered as top, above-bandwidth, below-bandwidth."
  );

  let bandwidthEl = getBandwidthElement(content);
  Assert.ok(bandwidthEl, "Bandwidth element is rendered.");
  let [, aboveSlot, belowSlot] = slots;
  Assert.ok(
    aboveSlot.compareDocumentPosition(bandwidthEl) &
      Node.DOCUMENT_POSITION_FOLLOWING,
    "above-bandwidth slot comes before the bandwidth element."
  );
  Assert.ok(
    belowSlot.compareDocumentPosition(bandwidthEl) &
      Node.DOCUMENT_POSITION_PRECEDING,
    "below-bandwidth slot comes after the bandwidth element."
  );

  await closePanel();
});

/**
 * Tests that messages are assigned to the slot from content.panelSlot, and
 * to the top slot when it isn't set.
 */
add_task(async function test_message_slot_assignment() {
  for (let [panelSlot, expected] of [
    [undefined, "top"],
    ["top", "top"],
    ["above-bandwidth", "above-bandwidth"],
    ["below-bandwidth", "below-bandwidth"],
  ]) {
    let content = await openReadyPanel();
    let msgElement = await showPanelMessage(
      content,
      buildPanelMessage({ content: panelSlot ? { panelSlot } : {} })
    );

    Assert.equal(
      msgElement?.assignedSlot?.name,
      expected,
      `Message with panelSlot ${panelSlot} is shown in the ${expected} slot.`
    );

    await closePanel();
  }
});

/**
 * Tests that by default a new message replaces the current one and every
 * shown message records an impression.
 */
add_task(async function test_default_replacement() {
  resetStubs();
  let content = await openReadyPanel();

  let first = buildPanelMessage({ id: "TEST_DEFAULT_FIRST", priority: 2 });
  let second = buildPanelMessage({ id: "TEST_DEFAULT_SECOND", priority: 1 });
  await showPanelMessage(content, first);
  let msgElement = await showPanelMessage(content, second);

  Assert.equal(
    msgElement?.primaryText,
    second.id,
    "New message replaces the current one regardless of priority."
  );
  Assert.ok(
    addImpressionStub.calledWith(first) && addImpressionStub.calledWith(second),
    "Both shown messages record an impression."
  );
  Assert.equal(
    getActiveMessageId(),
    undefined,
    "Messages without reshowUntilDismissed aren't stored as active."
  );

  await closePanel();
});

/**
 * Tests that a message with keepUntilHigherPriority is only replaced by a
 * message with a higher priority, and that impressions are only recorded for
 * shown messages.
 */
add_task(async function test_keep_until_higher_priority() {
  resetStubs();
  let content = await openReadyPanel();

  let first = buildPanelMessage({
    id: "TEST_FIRST",
    priority: 1,
    content: { keepUntilHigherPriority: true },
  });
  let msgElement = await showPanelMessage(content, first);
  Assert.equal(msgElement?.primaryText, "TEST_FIRST", "First message shown.");
  Assert.ok(
    addImpressionStub.calledOnceWith(first),
    "Impression recorded for the shown message."
  );

  for (let message of [
    buildPanelMessage({ id: "TEST_EQUAL", priority: 1 }),
    buildPanelMessage({ id: "TEST_LOWER", priority: 0 }),
    buildPanelMessage({ id: "TEST_NONE" }),
    first,
  ]) {
    msgElement = await showPanelMessage(content, message);
    Assert.equal(
      msgElement?.primaryText,
      "TEST_FIRST",
      `${message.id} doesn't replace the current message.`
    );
  }
  Assert.ok(
    addImpressionStub.calledOnce,
    "No impressions recorded for messages that weren't shown."
  );

  let higher = buildPanelMessage({ id: "TEST_HIGHER", priority: 2 });
  msgElement = await showPanelMessage(content, higher);
  Assert.equal(
    msgElement?.primaryText,
    "TEST_HIGHER",
    "Higher priority message replaces the current one."
  );
  Assert.equal(
    content.querySelectorAll("menu-message").length,
    1,
    "Only one message is shown at a time."
  );
  Assert.ok(
    addImpressionStub.calledWith(higher),
    "Impression recorded for the higher priority message."
  );

  msgElement.closeButton.click();
  await TestUtils.waitForCondition(
    () => !content.querySelector("menu-message")
  );
  Assert.ok(
    !content.querySelector("menu-message"),
    "Closing the message removes it."
  );

  await closePanel();
});

/**
 * Tests that a message with expiresAfterSeconds is removed and blocked once
 * that time has passed since it was first shown.
 */
add_task(async function test_expires_while_shown() {
  resetStubs();
  Services.prefs.clearUserPref(FIRST_SHOWN_PREF);
  let content = await openReadyPanel();

  let message = buildPanelMessage({
    id: "TEST_EXPIRING",
    content: { expiresAfterSeconds: 1 },
  });
  let msgElement = await showPanelMessage(content, message);
  Assert.ok(msgElement, "Expiring message is shown.");
  Assert.ok(
    JSON.parse(Services.prefs.getStringPref(FIRST_SHOWN_PREF))[message.id],
    "First shown time is recorded."
  );

  await TestUtils.waitForCondition(
    () => !content.querySelector("menu-message")
  );
  Assert.ok(
    !content.querySelector("menu-message"),
    "Message is removed once it expires."
  );
  Assert.ok(
    blockMessageStub.calledWith(message.id),
    "Message is blocked once it expires."
  );
  Assert.ok(
    !(message.id in JSON.parse(Services.prefs.getStringPref(FIRST_SHOWN_PREF))),
    "First shown time is cleared once the message expires."
  );

  await closePanel();
});

/**
 * Tests that a message whose expiry time passed while it wasn't shown is
 * blocked instead of shown.
 */
add_task(async function test_expired_not_shown() {
  resetStubs();
  let message = buildPanelMessage({
    id: "TEST_EXPIRED",
    content: { expiresAfterSeconds: 300 },
  });
  Services.prefs.setStringPref(
    FIRST_SHOWN_PREF,
    JSON.stringify({ [message.id]: Date.now() - 301 * 1000 })
  );
  let content = await openReadyPanel();

  let msgElement = await showPanelMessage(content, message);
  Assert.ok(!msgElement, "Expired message isn't shown.");
  Assert.ok(
    blockMessageStub.calledWith(message.id),
    "Expired message is blocked."
  );
  Assert.ok(
    addImpressionStub.notCalled,
    "No impression recorded for the expired message."
  );

  await closePanel();
});

/**
 * Tests that messages of other types are not shown in the panel.
 */
add_task(async function test_other_message_types_ignored() {
  let content = await openReadyPanel();

  let message = buildPanelMessage({
    content: { messageType: MenuMessage.MESSAGE_TYPES.DEFAULT_CTA },
  });
  let msgElement = await showPanelMessage(content, message);

  Assert.ok(
    !msgElement,
    "default_cta messages are not shown in the VPN panel."
  );

  await closePanel();
});

/**
 * Tests that the active message is shown again when the panel reopens,
 * without recording another impression, while it still matches its
 * targeting, and that it stops coming back once closed or blocked.
 */
add_task(async function test_restore_active_message() {
  resetStubs();
  Services.prefs.clearUserPref(ACTIVE_MESSAGES_PREF);
  let message = {
    ...buildPanelMessage({
      id: "TEST_RESTORED",
      content: { reshowUntilDismissed: true, countFirstImpressionOnly: true },
    }),
    trigger: { id: "menuOpened" },
    targeting: "source == 'ipprotection_panel'",
  };
  sandbox
    .stub(ASRouter, "getMessageById")
    .callsFake(id => (id === message.id ? message : undefined));
  let isUnblockedStub = sandbox
    .stub(ASRouter, "isUnblockedMessage")
    .returns(true);

  let content = await openReadyPanel();
  await showPanelMessage(content, message);
  Assert.equal(
    getActiveMessageId(),
    message.id,
    "Shown message is stored as the active message."
  );
  await closePanel();

  resetStubs();
  content = await openReadyPanel();
  await TestUtils.waitForCondition(() => sendTriggerStub.called);
  Assert.equal(
    content.querySelector("menu-message")?.primaryText,
    message.id,
    "Active message is shown again when the panel reopens."
  );
  Assert.ok(
    addImpressionStub.notCalled,
    "No impression is recorded when the active message is shown again."
  );
  await closePanel();

  message.targeting = "false";
  resetStubs();
  content = await openReadyPanel();
  await TestUtils.waitForCondition(() => sendTriggerStub.called);
  Assert.ok(
    !content.querySelector("menu-message"),
    "Active message isn't shown when it no longer matches its targeting."
  );
  Assert.equal(
    getActiveMessageId(),
    message.id,
    "Active message is kept in case its targeting matches again."
  );
  await closePanel();

  isUnblockedStub.returns(false);
  message.targeting = "source == 'ipprotection_panel'";
  resetStubs();
  content = await openReadyPanel();
  await TestUtils.waitForCondition(() => sendTriggerStub.called);
  Assert.ok(
    !content.querySelector("menu-message"),
    "Blocked active message isn't shown."
  );
  Assert.strictEqual(
    getActiveMessageId(),
    undefined,
    "Blocked active message is cleared."
  );
  await closePanel();

  isUnblockedStub.returns(true);
  content = await openReadyPanel();
  let msgElement = await showPanelMessage(content, message);
  msgElement.closeButton.click();
  await TestUtils.waitForCondition(
    () => !content.querySelector("menu-message")
  );
  Assert.strictEqual(
    getActiveMessageId(),
    undefined,
    "Closing the message clears the active message."
  );
  await closePanel();

  ASRouter.getMessageById.restore();
  isUnblockedStub.restore();
});
