/* Any copyright is dedicated to the Public Domain.
 * http://creativecommons.org/publicdomain/zero/1.0/ */

"use strict";

// Covers edit mode from the changes the page holds while it is on, up to the
// header that turns it on and off. Saving to the store is not covered here,
// because nothing is stored yet; Save only keeps the edits on the open page.

const AITAB_PREF = "browser.smartwindow.aitab.enabled";
const EDIT_MODE_PREF = "browser.smartwindow.aitab.editMode.enabled";
const SLUG = "edit_mode";
const PAGE_URL = `about:smartpage?page=${SLUG}`;
const TITLE = "Hotels in Lisbon";
const NEW_TITLE = "Where to stay in Lisbon";
const NOT_EDITING_ERROR = "Changes can only be staged while editing";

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

  describe("staged changes", () => {
    beforeEach(async () => {
      browser = await openPage(tabs);
    });

    it("are taken only in edit mode", async () => {
      Assert.equal(
        await stageChange(browser, { type: "title", title: NEW_TITLE }),
        NOT_EDITING_ERROR,
        "A page that is being read takes no changes"
      );

      await setOnPage(browser, "editing", true);

      Assert.equal(
        await stageChange(browser, { type: "ask" }),
        null,
        "A page in edit mode takes a change"
      );
      const state = await readState(browser);
      Assert.ok(
        state.editingAttribute,
        "Other components can read edit mode from the page's attribute"
      );
      Assert.deepEqual(
        state.stagedChanges,
        [{ type: "ask" }],
        "They can read the change back"
      );
    });

    it("show a staged title on the page but not on the tab", async () => {
      await setOnPage(browser, "editing", true);

      await stageChange(browser, { type: "title", title: NEW_TITLE });

      const state = await readState(browser);
      Assert.equal(state.heading, NEW_TITLE, "The page shows the new title");
      Assert.equal(
        state.documentTitle,
        TITLE,
        "The tab keeps the old title until the new one is saved"
      );
    });

    it("hold one title at a time", async () => {
      await setOnPage(browser, "editing", true);
      await stageChange(browser, { type: "title", title: NEW_TITLE });

      await stageChange(browser, { type: "title", title: "A third title" });

      Assert.deepEqual(
        (await readState(browser)).stagedChanges,
        [{ type: "title", title: "A third title" }],
        "A later title replaces an earlier one"
      );

      await stageChange(browser, { type: "title", title: TITLE });

      const state = await readState(browser);
      Assert.deepEqual(
        state.stagedChanges,
        [],
        "Going back to the stored title leaves nothing to save"
      );
      Assert.equal(state.heading, TITLE, "The page shows the stored title");
    });

    it("are thrown away when edit mode is left", async () => {
      const before = await readState(browser);
      await setOnPage(browser, "editing", true);
      await stageChange(browser, { type: "title", title: NEW_TITLE });
      await stageChange(browser, { type: "ask" });

      await setOnPage(browser, "editing", false);

      Assert.deepEqual(
        await readState(browser),
        before,
        "The page is the same as before edit mode was entered"
      );
    });

    it("are thrown away when the page can no longer be shown", async () => {
      await setOnPage(browser, "editing", true);
      await stageChange(browser, { type: "title", title: NEW_TITLE });

      await setOnPage(browser, "status", "unavailable");

      const page = await SpecialPowers.spawn(browser, [], () => {
        const { editing, stagedChanges } =
          content.document.querySelector("aitab-page").wrappedJSObject;
        return { editing, staged: stagedChanges.length };
      });
      Assert.ok(!page.editing, "A page with nothing to show leaves edit mode");
      Assert.equal(page.staged, 0, "Nothing is left staged");
    });

    it("are not taken while they are applied", async () => {
      await setOnPage(browser, "editing", true);

      await setOnPage(browser, "applying", true);

      Assert.equal(
        await stageChange(browser, { type: "title", title: NEW_TITLE }),
        NOT_EDITING_ERROR,
        "A page that is applying its changes takes no more"
      );
    });
  });

  describe("with the pref off", () => {
    usePrefs([[EDIT_MODE_PREF, false]]);

    beforeEach(async () => {
      browser = await openPage(tabs);
    });

    it("offers no way into edit mode", async () => {
      const state = await readState(browser);
      Assert.ok(!state.editButton, "There is no Edit page button");
      Assert.ok(state.pageActions, "The page actions are still offered");
    });

    it("leaves edit mode from the keyboard with no button to move focus to", async () => {
      await setOnPage(browser, "editing", true);

      const rejection = await SpecialPowers.spawn(browser, [], async () => {
        const page = content.document.querySelector("aitab-page");
        const header = page.shadowRoot.querySelector("aitab-header");
        const cancel = header.shadowRoot.querySelector(".aitab-action-cancel");
        await cancel.wrappedJSObject.updateComplete;
        const reported = ContentTaskUtils.waitForEvent(
          content,
          "unhandledrejection"
        );

        cancel.focus();
        EventUtils.synthesizeKey("KEY_Enter", {}, content);
        await page.wrappedJSObject.updateComplete;
        await header.wrappedJSObject.updateComplete;
        // Rejections that nothing handles are reported later and in order,
        // so one made here is the first only if the header left none.
        content.wrappedJSObject.Promise.reject("None from the header");

        return String((await reported).reason);
      });

      Assert.equal(
        rejection,
        "None from the header",
        "Having no button to focus is no error"
      );
      Assert.ok(
        !(await readState(browser)).editing,
        "The keyboard leaves edit mode"
      );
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
      Assert.ok(!editing.editButton, "Edit page gives way");
      Assert.ok(!editing.pageActions, "The page actions give way");
      Assert.ok(editing.cancelButton, "Cancel takes their place");
      Assert.ok(editing.saveButton, "Save takes their place");
      Assert.equal(editing.heading, TITLE, "The title is unchanged");
    });

    it("throws the staged changes away on Cancel", async () => {
      const before = await readState(browser);
      await clickHeaderButton(browser, ".aitab-action-edit-labelled");
      await stageChange(browser, { type: "title", title: NEW_TITLE });

      await clickHeaderButton(browser, ".aitab-action-cancel");

      Assert.deepEqual(
        await readState(browser),
        before,
        "The page looks the same as before edit mode was entered"
      );
    });

    it("keeps the staged changes on Save", async () => {
      await clickHeaderButton(browser, ".aitab-action-edit-labelled");
      await stageChange(browser, { type: "title", title: NEW_TITLE });

      await clickHeaderButton(browser, ".aitab-action-save");

      const saved = await readState(browser);
      Assert.ok(!saved.editing, "Save leaves edit mode");
      Assert.equal(saved.heading, NEW_TITLE, "The new title is kept");
      Assert.equal(saved.documentTitle, NEW_TITLE, "The tab takes the title");
      Assert.deepEqual(saved.stagedChanges, [], "Nothing is left staged");
    });

    it("says how many requested changes Save applies", async () => {
      await clickHeaderButton(browser, ".aitab-action-edit-labelled");
      Assert.equal(
        await waitForSaveLabel(browser, "aitab-page-edit-save"),
        "chrome://global/skin/icons/check.svg",
        "Save shows a checkmark while there is nothing to ask for"
      );

      await stageChange(browser, { type: "ask" });

      Assert.equal(
        await waitForSaveLabel(browser, "aitab-page-edit-apply", { count: 1 }),
        "chrome://global/skin/icons/reload.svg",
        "Save shows that the page will be remade"
      );
    });

    it("disables Cancel and Save while changes are applied", async () => {
      await clickHeaderButton(browser, ".aitab-action-edit-labelled");
      const idle = await readState(browser);
      Assert.ok(!idle.cancelDisabled, "Cancel starts enabled");
      Assert.ok(!idle.saveDisabled, "Save starts enabled");

      await setOnPage(browser, "applying", true);

      const applying = await readState(browser);
      Assert.ok(applying.cancelDisabled, "Cancel is disabled");
      Assert.ok(applying.saveDisabled, "Save is disabled");
    });

    it("stays in edit mode when Edit page is double-clicked", async () => {
      await doubleClickHeaderButton(browser, ".aitab-action-edit-labelled");

      Assert.ok(
        (await readState(browser)).editing,
        "The second click presses neither Cancel nor Save"
      );
    });

    it("stays out of edit mode when Cancel is double-clicked", async () => {
      await clickHeaderButton(browser, ".aitab-action-edit-labelled");

      await doubleClickHeaderButton(browser, ".aitab-action-cancel");

      Assert.ok(
        !(await readState(browser)).editing,
        "The second click does not press Edit page"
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

    it("keeps what the page scrolls to out from under the floating header", async () => {
      await clickHeaderButton(browser, ".aitab-action-edit-labelled");
      await scrollPageDown(browser);

      const { top, headerBottom } = await SpecialPowers.spawn(
        browser,
        [],
        async () => {
          const page = content.document.querySelector("aitab-page");
          const header = page.shadowRoot.querySelector("aitab-header");
          const blocks = page.shadowRoot.querySelector(".aitab-blocks");
          // The page tells the document how tall its header is once that is
          // laid out.
          await ContentTaskUtils.waitForCondition(
            () =>
              content.getComputedStyle(content.document.documentElement)
                .scrollPaddingBlockStart != "auto",
            "The document knows how tall the header is"
          );

          blocks.scrollIntoView();
          return {
            top: Math.round(blocks.getBoundingClientRect().top),
            headerBottom: Math.round(header.getBoundingClientRect().bottom),
          };
        }
      );
      Assert.greaterOrEqual(
        top,
        headerBottom,
        "What is scrolled to ends up below the header"
      );
    });

    it("lets the header scroll away when the viewport is too short for it", async () => {
      await clickHeaderButton(browser, ".aitab-action-edit-labelled");

      // At four times its size, a page has a narrow and short viewport.
      browser.fullZoom = 4;

      const scrollPadding = await SpecialPowers.spawn(browser, [], async () => {
        const header = content.document
          .querySelector("aitab-page")
          .shadowRoot.querySelector("aitab-header");
        await ContentTaskUtils.waitForCondition(
          () => content.getComputedStyle(header).position == "static",
          "The header no longer floats"
        );
        return content.getComputedStyle(content.document.documentElement)
          .scrollPaddingBlockStart;
      });
      Assert.equal(
        scrollPadding,
        "auto",
        "The document makes no room for a header that scrolls away"
      );
    });

    it("leaves the page where it is scrolled to when Save is clicked", async () => {
      await clickHeaderButton(browser, ".aitab-action-edit-labelled");
      const scrolledTo = await scrollPageDown(browser);

      await clickHeaderButton(browser, ".aitab-action-save");

      await waitForHeaderFocus(
        browser,
        ".aitab-action-edit-labelled",
        "Focus moves to Edit page"
      );
      Assert.equal(
        await SpecialPowers.spawn(browser, [], () => content.scrollY),
        scrolledTo,
        "The page stays where the reader was"
      );
    });

    it("scrolls back up to Edit page when the keyboard leaves edit mode", async () => {
      await pressHeaderButton(browser, ".aitab-action-edit-labelled");
      await waitForHeaderFocus(
        browser,
        ".aitab-action-cancel",
        "Focus lands on the first button of edit mode"
      );
      await scrollPageDown(browser);

      await pressHeaderButton(browser, ".aitab-action-cancel");

      await waitForHeaderFocus(
        browser,
        ".aitab-action-edit-labelled",
        "Focus returns to Edit page"
      );
      Assert.equal(
        await SpecialPowers.spawn(browser, [], () => content.scrollY),
        0,
        "The page scrolls to where keyboard focus is"
      );
    });

    it("floats the header without the run date while editing", async () => {
      const reading = await readState(browser);
      Assert.ok(reading.eyebrow, "The run date is shown while reading");
      Assert.ok(!reading.floating, "The header scrolls away while reading");

      await clickHeaderButton(browser, ".aitab-action-edit-labelled");

      const editing = await readState(browser);
      Assert.ok(!editing.eyebrow, "The run date is not shown while editing");
      Assert.ok(editing.floating, "The header stays in view while editing");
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

    return {
      editing: page.wrappedJSObject.editing,
      editingAttribute: page.hasAttribute("editing"),
      stagedChanges: JSON.parse(
        JSON.stringify(page.wrappedJSObject.stagedChanges)
      ),
      heading: root.querySelector("h1").textContent.trim(),
      documentTitle: content.document.title,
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
      scrollPadding: content.getComputedStyle(content.document.documentElement)
        .scrollPaddingBlockStart,
      eyebrow: !!root.querySelector(".aitab-eyebrow"),
      floating: content.getComputedStyle(header).position == "sticky",
    };
  });
}

/**
 * Sets a property of the page element and waits for the page to follow.
 *
 * @param {MozBrowser} browser
 * @param {string} name
 * @param {any} value
 */
function setOnPage(browser, name, value) {
  return SpecialPowers.spawn(
    browser,
    [name, value],
    async (property, newValue) => {
      const page = content.document.querySelector("aitab-page");
      page.wrappedJSObject[property] = newValue;
      await page.wrappedJSObject.updateComplete;
    }
  );
}

/**
 * Makes the page taller than the window and scrolls it down.
 *
 * @param {MozBrowser} browser
 * @returns {Promise<number>} How far down the page is then scrolled.
 */
function scrollPageDown(browser) {
  return SpecialPowers.spawn(browser, [], () => {
    content.document.querySelector("aitab-page").style.minBlockSize = "300vh";
    content.scrollTo(0, content.innerHeight);
    return content.scrollY;
  });
}

/**
 * Stages a change on the page element, the way a component inside the page
 * would.
 *
 * @param {MozBrowser} browser
 * @param {object} change
 * @returns {Promise<?string>} The message of the error the page threw, or
 *   null when it took the change.
 */
function stageChange(browser, change) {
  return SpecialPowers.spawn(browser, [change], async stagedChange => {
    const page = content.document.querySelector("aitab-page");
    try {
      page.wrappedJSObject.stageChange(Cu.cloneInto(stagedChange, content));
    } catch (error) {
      return error.message;
    }
    await page.wrappedJSObject.updateComplete;
    return null;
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
 * Double-clicks one of the header's buttons, letting the page follow the
 * first click before the second lands in the same place.
 *
 * @param {MozBrowser} browser
 * @param {string} selector - Selects the button inside the header.
 */
function doubleClickHeaderButton(browser, selector) {
  return SpecialPowers.spawn(browser, [selector], async buttonSelector => {
    const page = content.document.querySelector("aitab-page");
    const header = page.shadowRoot.querySelector("aitab-header");
    const button = header.shadowRoot.querySelector(buttonSelector);
    await button.wrappedJSObject.updateComplete;
    const { x, y, width, height } = button.getBoundingClientRect();

    for (const clickCount of [1, 2]) {
      EventUtils.synthesizeMouseAtPoint(
        x + width / 2,
        y + height / 2,
        { clickCount },
        content
      );
      await page.wrappedJSObject.updateComplete;
      await header.wrappedJSObject.updateComplete;
      // The buttons that replace the one clicked have no hit area until their
      // first render.
      for (const action of header.shadowRoot.querySelectorAll("moz-button")) {
        await action.wrappedJSObject.updateComplete;
      }
    }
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
