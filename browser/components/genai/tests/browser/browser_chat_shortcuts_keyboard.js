/* Any copyright is dedicated to the Public Domain.
 * http://creativecommons.org/publicdomain/zero/1.0/ */

const PAGE =
  "data:text/html,<!DOCTYPE html><p style='margin:0'>some selected words</p><a href='#a' style='display:block;margin-top:100px'>first</a><a href='#b' style='display:block'>second</a>";

function visibleButtonIds(panel) {
  return [...panel.querySelectorAll("moz-button:not([hidden])")].map(b => b.id);
}

function pageFocusedId(browser) {
  return SpecialPowers.spawn(
    browser,
    [],
    () => content.document.activeElement?.getAttribute("href") ?? null
  );
}

function assertRingInside(clip, button) {
  const content = clip.getBoundingClientRect();
  const background = button.backgroundEl;
  const style = getComputedStyle(background);
  const reach = Math.max(
    0,
    parseFloat(style.outlineWidth) + parseFloat(style.outlineOffset)
  );
  const rect = background.getBoundingClientRect();
  Assert.ok(
    rect.left - reach >= content.left &&
      rect.right + reach <= content.right &&
      rect.top - reach >= content.top &&
      rect.bottom + reach <= content.bottom,
    `The focus ring of ${button.id} fits inside its container`
  );
}

add_task(async function test_tab_enters_and_cycles_strip() {
  await SpecialPowers.pushPrefEnv({ set: MORE_ACTIONS_PREFS });

  await BrowserTestUtils.withNewTab(PAGE, async browser => {
    const panel = await showSelectionMenu(browser);
    const ids = visibleButtonIds(panel);
    Assert.greater(ids.length, 1, "The strip has several visible buttons");

    EventUtils.synthesizeKey("KEY_Tab");
    await TestUtils.waitForCondition(
      () => document.activeElement?.id == ids[0],
      "Tab moves focus to the first strip button"
    );
    Assert.equal(panel.state, "open", "The strip stays open");
    assertRingInside(
      panel.shadowRoot.querySelector("[part=content]"),
      document.activeElement
    );
    Assert.equal(await pageFocusedId(browser), null, "The page lost focus");

    for (const id of ids.slice(1)) {
      EventUtils.synthesizeKey("KEY_Tab");
      Assert.equal(document.activeElement?.id, id, `Tab reaches ${id}`);
      assertRingInside(
        panel.shadowRoot.querySelector("[part=content]"),
        document.activeElement
      );
    }
    EventUtils.synthesizeKey("KEY_Tab");
    Assert.equal(
      document.activeElement?.id,
      ids[0],
      "Tab wraps within the strip"
    );
    EventUtils.synthesizeKey("KEY_Tab", { shiftKey: true });
    Assert.equal(
      document.activeElement?.id,
      ids.at(-1),
      "Shift+Tab wraps backwards within the strip"
    );

    const hidden = BrowserTestUtils.waitForEvent(panel, "popuphidden");
    EventUtils.synthesizeKey("KEY_Escape");
    await hidden;
    Assert.equal(
      document.activeElement,
      browser,
      "Escape returns focus to the page"
    );
    Assert.ok(
      await SpecialPowers.spawn(browser, [], () =>
        content.getSelection().toString()
      ),
      "The selection survives"
    );
  });

  await SpecialPowers.popPrefEnv();
});

add_task(async function test_tab_reaches_page_after_strip_closes() {
  await SpecialPowers.pushPrefEnv({ set: MORE_ACTIONS_PREFS });

  await BrowserTestUtils.withNewTab(PAGE, async browser => {
    const panel = await showSelectionMenu(browser);
    EventUtils.synthesizeKey("KEY_Tab");
    await TestUtils.waitForCondition(
      () => panel.contains(document.activeElement),
      "Tab moves focus into the strip"
    );

    const hidden = BrowserTestUtils.waitForEvent(panel, "popuphidden");
    EventUtils.synthesizeKey("KEY_Escape");
    await hidden;

    await TestUtils.waitForCondition(async () => {
      await SpecialPowers.spawn(browser, [], () => {
        content.tabHandled = new Promise(resolve =>
          content.document.addEventListener(
            "keydown",
            event => resolve(!event.defaultPrevented),
            { once: true }
          )
        );
      });
      await BrowserTestUtils.synthesizeKey("KEY_Tab", {}, browser);
      return SpecialPowers.spawn(browser, [], () => content.tabHandled);
    }, "Tab is left to the page once the strip is closed");
  });

  await SpecialPowers.popPrefEnv();
});

add_task(async function test_tab_untouched_when_gate_off() {
  await SpecialPowers.pushPrefEnv({
    set: [
      ...MORE_ACTIONS_PREFS,
      ["browser.highlightToSearch.featureGate", false],
    ],
  });

  await BrowserTestUtils.withNewTab(PAGE, async browser => {
    const panel = await showSelectionMenu(browser);
    await BrowserTestUtils.synthesizeKey("KEY_Tab", {}, browser);
    Assert.ok(
      !panel.contains(document.activeElement),
      "The strip does not take focus"
    );
  });

  await SpecialPowers.popPrefEnv();
});

async function tabToButton(panel, id) {
  EventUtils.synthesizeKey("KEY_Tab");
  await TestUtils.waitForCondition(
    () => panel.contains(document.activeElement),
    "Tab moves focus into the strip"
  );
  for (let i = 0; i < 8 && document.activeElement.id != id; i++) {
    EventUtils.synthesizeKey("KEY_Tab");
  }
  Assert.equal(document.activeElement.id, id, `Focus reached ${id}`);
}

async function checkDropdownKeyboard(popupId, buttonId, key) {
  await BrowserTestUtils.withNewTab(PAGE, async browser => {
    const panel = await showSelectionMenu(browser);
    const popup = document.getElementById(popupId);
    await tabToButton(panel, buttonId);

    const shown = BrowserTestUtils.waitForEvent(popup, "popupshown");
    EventUtils.synthesizeKey(key);
    await shown;
    Assert.ok(
      popup.contains(document.activeElement),
      `${key} on ${buttonId} moves focus into the dropdown`
    );

    for (let i = 0; i < 6; i++) {
      EventUtils.synthesizeKey("KEY_Tab");
      Assert.ok(
        popup.contains(document.activeElement),
        "Tab stays inside the dropdown"
      );
    }

    const hidden = BrowserTestUtils.waitForEvent(popup, "popuphidden");
    EventUtils.synthesizeKey("KEY_Escape");
    await hidden;
    Assert.equal(panel.state, "open", "Escape leaves the strip open");
    await TestUtils.waitForCondition(
      () => document.activeElement?.id == buttonId,
      "Focus returns to the strip button"
    );
    await hideSelectionMenu(panel);
  });
}

add_task(async function test_enter_opens_ask_dropdown_with_focus() {
  await SpecialPowers.pushPrefEnv({ set: MORE_ACTIONS_PREFS });
  await checkDropdownKeyboard(
    "chat-shortcuts-options-panel",
    "ai-action-button",
    "KEY_Enter"
  );
  await SpecialPowers.popPrefEnv();
});

add_task(async function test_space_opens_more_actions_with_focus() {
  await SpecialPowers.pushPrefEnv({ set: MORE_ACTIONS_PREFS });
  await checkDropdownKeyboard(
    "selection-more-actions-panel",
    "more-actions-button",
    " "
  );
  await SpecialPowers.popPrefEnv();
});

add_task(async function test_toggle_with_keyboard_in_more_actions() {
  await SpecialPowers.pushPrefEnv({ set: MORE_ACTIONS_PREFS });
  await BrowserTestUtils.withNewTab(PAGE, async browser => {
    const panel = await showSelectionMenu(browser);
    await tabToButton(panel, "more-actions-button");
    const popup = document.getElementById("selection-more-actions-panel");
    const shown = BrowserTestUtils.waitForEvent(popup, "popupshown");
    EventUtils.synthesizeKey("KEY_Enter");
    await shown;

    const toggle = document.activeElement;
    Assert.equal(toggle.localName, "moz-toggle", "A toggle has focus");
    const wasPressed = toggle.pressed;
    EventUtils.synthesizeKey(" ");
    await TestUtils.waitForCondition(
      () => toggle.pressed != wasPressed,
      "Space flips the focused toggle"
    );
    for (
      let i = 0;
      i < 6 && document.activeElement.id != "more-actions-manage-settings";
      i++
    ) {
      EventUtils.synthesizeKey("KEY_Tab");
    }
    Assert.equal(
      document.activeElement.id,
      "more-actions-manage-settings",
      "Tab reaches Manage settings"
    );
    assertRingInside(
      popup.querySelector(".panel-subview-body"),
      document.activeElement
    );
    await hideSelectionMenu(panel);
  });
  await SpecialPowers.popPrefEnv();
});

add_task(async function test_mouse_open_does_not_take_focus() {
  await SpecialPowers.pushPrefEnv({ set: MORE_ACTIONS_PREFS });
  await BrowserTestUtils.withNewTab(PAGE, async browser => {
    await showSelectionMenu(browser);
    const popup = await openAskDropdown(browser);
    Assert.ok(
      !popup.contains(document.activeElement),
      "A mouse click leaves focus where it was"
    );
    await hideSelectionMenu(
      document.getElementById("selection-shortcut-action-panel")
    );
  });
  await SpecialPowers.popPrefEnv();
});
