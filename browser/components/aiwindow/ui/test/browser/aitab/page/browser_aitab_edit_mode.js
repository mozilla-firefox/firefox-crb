/* Any copyright is dedicated to the Public Domain.
 * http://creativecommons.org/publicdomain/zero/1.0/ */

"use strict";

// Drives edit mode the way a reader does: from the buttons in the header and
// by typing into the title. Saving to the store is not covered here, because
// nothing is stored yet; Save only keeps the edits on the open page.

const AITAB_PREF = "browser.smartwindow.aitab.enabled";
const EDIT_MODE_PREF = "browser.smartwindow.aitab.editMode.enabled";
const SLUG = "edit_mode";
const PAGE_URL = `about:smartpage?page=${SLUG}`;
const TITLE = "Hotels in Lisbon";
const NEW_TITLE = "Where to stay in Lisbon";

describe("Smart Page edit mode", () => {
  usePrefs([[AITAB_PREF, true]]);
  const tabs = useTabs();
  let browser;

  beforeEach(async () => {
    browser = null;
    await AITabStore.deleteBySlug(SLUG);
    await AITabStore.create({
      convId: "conv-edit-mode",
      slug: SLUG,
      title: TITLE,
      components: { surface: makeAITabSurface(TITLE) },
    });
  });

  afterEach(async () => {
    await AITabStore.deleteBySlug(SLUG);
  });

  describe("with the pref off", () => {
    usePrefs([[EDIT_MODE_PREF, false]]);

    it("offers no way into edit mode", async () => {
      browser = await openPage(tabs);

      const state = await readState(browser);
      Assert.ok(!state.editButton, "There is no Edit page button");
      Assert.ok(state.pageActions, "The page actions are still offered");
    });
  });

  describe("with the pref on", () => {
    usePrefs([[EDIT_MODE_PREF, true]]);

    beforeEach(async () => {
      browser = await openPage(tabs);
    });

    it("enters edit mode from Edit page and swaps the page actions for Cancel and Save", async () => {
      const reading = await readState(browser);
      Assert.ok(!reading.editing, "The page starts out of edit mode");
      Assert.ok(reading.editButton, "Edit page is offered");
      Assert.ok(!reading.saveButton, "Save is not offered while reading");

      await clickHeaderButton(browser, ".aitab-action-edit-labelled");

      const editing = await readState(browser);
      Assert.ok(editing.editing, "Edit page enters edit mode");
      Assert.ok(
        editing.editingAttribute,
        "Other components can read edit mode from the page's attribute"
      );
      Assert.ok(!editing.editButton, "Edit page gives way");
      Assert.ok(!editing.pageActions, "The page actions give way");
      Assert.ok(editing.cancelButton, "Cancel takes their place");
      Assert.ok(editing.saveButton, "Save takes their place");
      Assert.ok(!editing.eyebrow, "The run date is not shown while editing");
      Assert.ok(!reading.floating, "The header scrolls away while reading");
      Assert.ok(editing.floating, "The header stays in view while editing");
      Assert.equal(editing.heading, TITLE, "The title is unchanged");
      Assert.equal(editing.titleRole, "textbox", "The title is a text field");
      Assert.ok(
        editing.titleSizedAsHeading,
        "The text field keeps the size of the heading it is in"
      );
      Assert.equal(
        editing.titleEditable,
        "plaintext-only",
        "The title takes text and nothing else"
      );
    });

    it("names the title field for assistive technology", async () => {
      await clickHeaderButton(browser, ".aitab-action-edit-labelled");

      await SpecialPowers.spawn(browser, [], async () => {
        const input = content.document
          .querySelector("aitab-page")
          .shadowRoot.querySelector("aitab-header")
          .shadowRoot.querySelector(".aitab-title-input");
        const [message] = await content.document.l10n.formatMessages([
          "aitab-page-edit-title",
        ]);
        const { value } = message.attributes.find(
          attribute => attribute.name == "aria-label"
        );
        const accService = Cc["@mozilla.org/accessibilityService;1"].getService(
          Ci.nsIAccessibilityService
        );

        await ContentTaskUtils.waitForCondition(
          () => accService.getAccessibleFor(input)?.name == value,
          `The title field is named "${value}"`
        );
      });
    });

    it("leaves the page as it was when cancelled", async () => {
      const before = await readState(browser);
      await clickHeaderButton(browser, ".aitab-action-edit-labelled");
      await typeTitle(browser, NEW_TITLE, "KEY_Enter");
      const staged = await readState(browser);
      Assert.deepEqual(
        staged.stagedChanges,
        [{ type: "title", title: NEW_TITLE }],
        "There is a change to throw away"
      );

      await clickHeaderButton(browser, ".aitab-action-cancel");

      Assert.deepEqual(
        await readState(browser),
        before,
        "The page looks the same as before edit mode was entered"
      );
    });

    it("stages the title on Enter and keeps it on Save", async () => {
      await clickHeaderButton(browser, ".aitab-action-edit-labelled");
      await typeTitle(browser, NEW_TITLE, "KEY_Enter");

      const staged = await readState(browser);
      Assert.deepEqual(
        staged.stagedChanges,
        [{ type: "title", title: NEW_TITLE }],
        "Enter stages the new title"
      );
      Assert.equal(staged.heading, NEW_TITLE, "The header shows the new title");
      Assert.equal(
        staged.documentTitle,
        TITLE,
        "The tab keeps the old title until the new one is saved"
      );
      await waitForHeaderFocus(
        browser,
        ".aitab-title-input",
        "Enter keeps focus in the title"
      );

      await clickHeaderButton(browser, ".aitab-action-save");

      const saved = await readState(browser);
      Assert.ok(!saved.editing, "Save leaves edit mode");
      Assert.equal(saved.heading, NEW_TITLE, "The new title is kept");
      Assert.equal(saved.documentTitle, NEW_TITLE, "The tab takes the title");
      Assert.deepEqual(saved.stagedChanges, [], "Nothing is left staged");
    });

    it("drops what was typed since the title was last staged on Escape", async () => {
      await clickHeaderButton(browser, ".aitab-action-edit-labelled");
      await typeTitle(browser, NEW_TITLE, "KEY_Enter");

      await typeTitle(browser, "A third title", "KEY_Escape");

      const reverted = await readState(browser);
      Assert.equal(
        reverted.heading,
        NEW_TITLE,
        "Escape shows the title staged before"
      );
      Assert.deepEqual(
        reverted.stagedChanges,
        [{ type: "title", title: NEW_TITLE }],
        "That title is still staged"
      );
    });

    it("stages nothing when Escape returns to the stored title", async () => {
      await clickHeaderButton(browser, ".aitab-action-edit-labelled");

      await typeTitle(browser, NEW_TITLE, "KEY_Escape");

      const reverted = await readState(browser);
      Assert.equal(reverted.heading, TITLE, "Escape shows the stored title");
      Assert.deepEqual(reverted.stagedChanges, [], "Nothing is staged");
    });

    it("stages the title and moves on when Tab is pressed", async () => {
      await clickHeaderButton(browser, ".aitab-action-edit-labelled");

      await typeTitle(browser, NEW_TITLE, "KEY_Tab");

      const staged = await readState(browser);
      Assert.deepEqual(
        staged.stagedChanges,
        [{ type: "title", title: NEW_TITLE }],
        "Leaving the field stages the new title"
      );
      await waitForHeaderFocus(
        browser,
        ":not(.aitab-title-input)",
        "Tab moves focus on to the next control"
      );
    });

    it("keeps the title when the field is emptied", async () => {
      await clickHeaderButton(browser, ".aitab-action-edit-labelled");

      await typeTitle(browser, "", "KEY_Tab");

      const state = await readState(browser);
      Assert.equal(state.heading, TITLE, "The title is put back");
      Assert.deepEqual(state.stagedChanges, [], "Nothing is staged");
    });

    it("collapses whitespace in the title", async () => {
      await clickHeaderButton(browser, ".aitab-action-edit-labelled");

      await typeTitle(browser, "  Where   to stay ", "KEY_Tab");

      const state = await readState(browser);
      Assert.equal(state.heading, "Where to stay", "The title is tidied");
      Assert.deepEqual(
        state.stagedChanges,
        [{ type: "title", title: "Where to stay" }],
        "The tidied title is what is staged"
      );
    });

    it("says how many requested changes Save applies", async () => {
      await clickHeaderButton(browser, ".aitab-action-edit-labelled");
      Assert.equal(
        await waitForSaveLabel(browser, "aitab-page-edit-save"),
        "chrome://global/skin/icons/check.svg",
        "Save shows a checkmark while there is nothing to ask for"
      );

      await SpecialPowers.spawn(browser, [], async () => {
        const page = content.document.querySelector("aitab-page");
        page.wrappedJSObject.stageChange(
          Cu.cloneInto({ type: "ask" }, content)
        );
        await page.wrappedJSObject.updateComplete;
      });

      Assert.equal(
        await waitForSaveLabel(browser, "aitab-page-edit-apply", { count: 1 }),
        "chrome://global/skin/icons/reload.svg",
        "Save shows that the page will be remade"
      );
    });

    it("disables Cancel, Save and the title while changes are applied", async () => {
      await clickHeaderButton(browser, ".aitab-action-edit-labelled");
      const idle = await readState(browser);
      Assert.ok(!idle.cancelDisabled, "Cancel starts enabled");
      Assert.ok(!idle.saveDisabled, "Save starts enabled");

      await SpecialPowers.spawn(browser, [], async () => {
        const page = content.document.querySelector("aitab-page");
        page.wrappedJSObject.applying = true;
        await page.wrappedJSObject.updateComplete;
      });

      const applying = await readState(browser);
      Assert.ok(applying.cancelDisabled, "Cancel is disabled");
      Assert.ok(applying.saveDisabled, "Save is disabled");
      Assert.equal(
        applying.titleEditable,
        "false",
        "The title can't be edited"
      );
    });

    it("moves keyboard focus to the buttons that replace the one pressed", async () => {
      await pressHeaderButton(browser, ".aitab-action-edit-labelled");

      Assert.ok(
        (await readState(browser)).editing,
        "The keyboard enters edit mode"
      );
      await waitForHeaderFocus(
        browser,
        ".aitab-action-cancel",
        "Focus lands on the first button of edit mode"
      );

      await pressHeaderButton(browser, ".aitab-action-cancel");

      Assert.ok(
        !(await readState(browser)).editing,
        "The keyboard leaves edit mode"
      );
      await waitForHeaderFocus(
        browser,
        ".aitab-action-edit-labelled",
        "Focus returns to Edit page"
      );
    });
  });
});

/**
 * Opens the stored page in a new tab and waits for its header.
 *
 * @param {{open: Function}} tabs
 * @returns {Promise<MozBrowser>} The browser showing the page.
 */
async function openPage(tabs) {
  const { linkedBrowser } = await tabs.open(PAGE_URL);
  await SpecialPowers.spawn(linkedBrowser, [], async () => {
    await content.customElements.whenDefined("aitab-page");
    const page = content.document.querySelector("aitab-page");
    await ContentTaskUtils.waitForCondition(
      () => page.wrappedJSObject.status == "ready",
      "The stored page is rendered"
    );
    await page.wrappedJSObject.updateComplete;
    await page.shadowRoot.querySelector("aitab-header").wrappedJSObject
      .updateComplete;
  });
  return linkedBrowser;
}

/**
 * What a reader can tell about the page and its header, apart from where
 * keyboard focus is.
 *
 * @param {MozBrowser} browser
 * @returns {Promise<object>}
 */
function readState(browser) {
  return SpecialPowers.spawn(browser, [], async () => {
    const page = content.document.querySelector("aitab-page");
    await page.wrappedJSObject.updateComplete;
    const header = page.shadowRoot.querySelector("aitab-header");
    await header.wrappedJSObject.updateComplete;
    const root = header.shadowRoot;
    const input = root.querySelector(".aitab-title-input");

    return {
      editing: page.wrappedJSObject.editing,
      editingAttribute: page.hasAttribute("editing"),
      stagedChanges: Array.from(page.wrappedJSObject.stagedChanges, change => ({
        type: change.type,
        title: change.title,
      })),
      heading: root.querySelector("h1").textContent.trim(),
      documentTitle: content.document.title,
      eyebrow: !!root.querySelector(".aitab-eyebrow"),
      editButton: !!root.querySelector(".aitab-action-edit"),
      pageActions: !!root.querySelector("aitab-page-actions"),
      cancelButton: !!root.querySelector(".aitab-action-cancel"),
      saveButton: !!root.querySelector(".aitab-action-save"),
      cancelDisabled: !!root
        .querySelector(".aitab-action-cancel")
        ?.hasAttribute("disabled"),
      saveDisabled: !!root
        .querySelector(".aitab-action-save")
        ?.hasAttribute("disabled"),
      titleRole: input?.getAttribute("role"),
      titleEditable: input?.getAttribute("contenteditable"),
      titleSizedAsHeading:
        !!input &&
        content.getComputedStyle(input).fontSize ==
          content.getComputedStyle(root.querySelector("h1")).fontSize,
      floating: content.getComputedStyle(header).position == "sticky",
    };
  });
}

/**
 * Clicks one of the header's buttons and waits for the page to follow.
 *
 * @param {MozBrowser} browser
 * @param {string} selector - Selects the button inside the header.
 */
function clickHeaderButton(browser, selector) {
  return SpecialPowers.spawn(browser, [selector], async buttonSelector => {
    const page = content.document.querySelector("aitab-page");
    const header = page.shadowRoot.querySelector("aitab-header");
    const button = header.shadowRoot.querySelector(buttonSelector);
    // Each moz-button schedules its own first render, and has no hit area
    // until then.
    await button.wrappedJSObject.updateComplete;

    EventUtils.synthesizeMouseAtCenter(button, {}, content);
    await page.wrappedJSObject.updateComplete;
    await header.wrappedJSObject.updateComplete;
  });
}

/**
 * Focuses one of the header's buttons and presses Enter on it.
 *
 * @param {MozBrowser} browser
 * @param {string} selector - Selects the button inside the header.
 */
function pressHeaderButton(browser, selector) {
  return SpecialPowers.spawn(browser, [selector], async buttonSelector => {
    const page = content.document.querySelector("aitab-page");
    const header = page.shadowRoot.querySelector("aitab-header");
    const button = header.shadowRoot.querySelector(buttonSelector);
    await button.wrappedJSObject.updateComplete;

    button.focus();
    EventUtils.synthesizeKey("KEY_Enter", {}, content);
    await page.wrappedJSObject.updateComplete;
    await header.wrappedJSObject.updateComplete;
  });
}

/**
 * Waits for keyboard focus to reach an element of the header.
 *
 * @param {MozBrowser} browser
 * @param {string} selector - Selects the element inside the header.
 * @param {string} message
 */
function waitForHeaderFocus(browser, selector, message) {
  return SpecialPowers.spawn(
    browser,
    [selector, message],
    async (focusSelector, focusMessage) => {
      const root = content.document
        .querySelector("aitab-page")
        .shadowRoot.querySelector("aitab-header").shadowRoot;
      await ContentTaskUtils.waitForCondition(
        () => root.activeElement?.matches(focusSelector),
        focusMessage
      );
    }
  );
}

/**
 * Replaces the text of the title field by typing, then presses a key.
 *
 * @param {MozBrowser} browser
 * @param {string} text - What to type in place of the title.
 * @param {string} key - The key that ends the edit, like "KEY_Enter".
 */
function typeTitle(browser, text, key) {
  return SpecialPowers.spawn(browser, [text, key], async (newText, endKey) => {
    const page = content.document.querySelector("aitab-page");
    const header = page.shadowRoot.querySelector("aitab-header");
    const input = header.shadowRoot.querySelector(".aitab-title-input");

    input.focus();
    EventUtils.synthesizeKey("a", { accelKey: true }, content);
    EventUtils.synthesizeKey("KEY_Backspace", {}, content);
    EventUtils.sendString(newText, content);
    EventUtils.synthesizeKey(endKey, {}, content);
    await page.wrappedJSObject.updateComplete;
    await header.wrappedJSObject.updateComplete;
  });
}

/**
 * Waits for Save to show the label of a message.
 *
 * @param {MozBrowser} browser
 * @param {string} id - The message Save should be showing.
 * @param {object} [args] - Arguments of that message.
 * @returns {Promise<string>} The icon Save shows beside it.
 */
function waitForSaveLabel(browser, id, args) {
  return SpecialPowers.spawn(browser, [id, args], async (l10nId, l10nArgs) => {
    const save = content.document
      .querySelector("aitab-page")
      .shadowRoot.querySelector("aitab-header")
      .shadowRoot.querySelector(".aitab-action-save");
    const [message] = await content.document.l10n.formatMessages([
      { id: l10nId, args: l10nArgs },
    ]);
    const { value } = message.attributes.find(
      attribute => attribute.name == "label"
    );

    await ContentTaskUtils.waitForCondition(
      () => save.wrappedJSObject.label == value,
      `Save is labelled "${value}"`
    );
    return save.wrappedJSObject.iconSrc;
  });
}
