/* Any copyright is dedicated to the Public Domain.
 * http://creativecommons.org/publicdomain/zero/1.0/ */

"use strict";

// Covers edit mode from the changes the page holds while it is on, up to the
// header that turns it on and off and the title field in it. Saving to the
// store is not covered here, because nothing is stored yet; Save only keeps
// the edits on the open page.

const { AIStorage } = ChromeUtils.importESModule(
  "moz-src:///toolkit/components/ai/AIStorage.sys.mjs"
);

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
    usePrefs([[EDIT_MODE_PREF, true]]);

    beforeEach(async () => {
      browser = await openPage(tabs);
    });

    it("are taken only in edit mode", async () => {
      Assert.equal(
        await stageChange(browser, { type: "title", title: NEW_TITLE }),
        NOT_EDITING_ERROR,
        "A page that is being read takes no changes"
      );

      await enterEditMode(browser);

      Assert.equal(
        await stageChange(browser, { type: "ask" }),
        null,
        "A page in edit mode takes a change"
      );
      const state = await readState(browser);
      Assert.equal(
        state.statusAttribute,
        "editing",
        "Other components can read edit mode from the page's attribute"
      );
      Assert.deepEqual(
        state.stagedChanges,
        [{ type: "ask" }],
        "They can read the change back"
      );
    });

    it("take only the changes they know", async () => {
      await enterEditMode(browser);

      Assert.equal(
        await stageChange(browser, { type: "title" }),
        "A title change needs a title",
        "A title change has to bring the title"
      );
      Assert.equal(
        await stageChange(browser, { type: "recolor" }),
        "Unknown staged change type: recolor",
        "A change of no known type is refused"
      );
      Assert.deepEqual(
        (await readState(browser)).stagedChanges,
        [],
        "Neither is staged"
      );
    });

    it("cannot be changed from outside the page", async () => {
      await enterEditMode(browser);

      const title = await SpecialPowers.spawn(browser, [NEW_TITLE], staged => {
        const page =
          content.document.querySelector("aitab-page").wrappedJSObject;
        const change = Cu.waiveXrays(
          Cu.cloneInto({ type: "title", title: staged }, content)
        );
        page.stageChange(change);
        change.title = "Changed after it was staged";
        page.stagedChanges[0].title = "Changed after it was read";
        return page.stagedChanges[0].title;
      });

      Assert.equal(title, NEW_TITLE, "The page keeps the title it was given");
    });

    it("show a staged title on the page but not on the tab", async () => {
      await enterEditMode(browser);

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
      await enterEditMode(browser);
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

    it("put a staged title in the header wherever the page lists it", async () => {
      await sendPage(browser, addBlockBeforeHeader);
      await enterEditMode(browser);

      await stageChange(browser, { type: "title", title: NEW_TITLE });

      const state = await readState(browser);
      Assert.equal(state.heading, NEW_TITLE, "The header shows the new title");
      Assert.equal(state.blocks, 1, "The block listed before it still shows");
    });

    it("take a title only when the page has a header", async () => {
      await enterEditMode(browser);
      await SpecialPowers.spawn(browser, [], async () => {
        const page =
          content.document.querySelector("aitab-page").wrappedJSObject;
        page.page = Cu.cloneInto({ children: [] }, content);
        await page.updateComplete;
      });

      Assert.equal(
        await stageChange(browser, { type: "title", title: NEW_TITLE }),
        "A title change needs a page with a header",
        "A title with no header to show it is refused"
      );
    });

    it("are kept when the page is sent again", async () => {
      await enterEditMode(browser);
      await stageChange(browser, { type: "title", title: NEW_TITLE });

      await sendPage(browser);

      const state = await readState(browser);
      Assert.equal(state.status, "editing", "The page stays in edit mode");
      Assert.equal(state.heading, NEW_TITLE, "The page shows the new title");
    });

    it("are thrown away when the page can no longer be shown", async () => {
      await enterEditMode(browser);
      await stageChange(browser, { type: "title", title: NEW_TITLE });

      await sendNoPage(browser);

      const page = await SpecialPowers.spawn(browser, [], () => {
        const { status, stagedChanges } =
          content.document.querySelector("aitab-page").wrappedJSObject;
        return { status, staged: stagedChanges.length };
      });
      Assert.equal(page.status, "unavailable", "The page is not shown");
      Assert.equal(page.staged, 0, "Nothing is left staged");
    });

    it("are not taken while they are applied", async () => {
      await enterEditMode(browser);

      await setOnPage(browser, "status", "applying");

      Assert.equal(
        await stageChange(browser, { type: "title", title: NEW_TITLE }),
        NOT_EDITING_ERROR,
        "A page that is applying its changes takes no more"
      );
    });
  });

  describe("on an ai: page", () => {
    usePrefs([
      [EDIT_MODE_PREF, true],
      ["network.ai-scheme.enabled", true],
      ["browser.smartwindow.aitab.ai-scheme.enabled", true],
    ]);
    const HOST = "edit-mode";

    beforeEach(async () => {
      const stored = await AITabStore.create({
        convId: "conv-edit-mode-ai",
        slug: HOST,
        title: TITLE,
        components: { surface: makeAITabSurface(TITLE) },
      });
      await AIStorage.putPage(HOST, {
        title: TITLE,
        components: stored.components,
      });
      browser = await openPage(tabs, `ai://${HOST}/`);
    });

    afterEach(async () => {
      await AITabStore.deleteBySlug(HOST);
      await AIStorage.clear(HOST);
    });

    it("keeps the staged changes when the page cannot be read again", async () => {
      await enterEditMode(browser);
      await stageChange(browser, { type: "title", title: NEW_TITLE });
      await AIStorage.putPage(HOST, { title: TITLE, components: {} });

      await SpecialPowers.spawn(browser, [], async () => {
        const page = content.document.querySelector("aitab-page");
        const failed = ContentTaskUtils.waitForEvent(
          page,
          "AITab:HydratePage:Error"
        );
        content.dispatchEvent(new content.CustomEvent("AITab:RefreshPageData"));
        await failed;
        // The page has dealt with the failure by the end of this turn.
        await new Promise(resolve => content.setTimeout(resolve, 0));
      });

      const state = await readState(browser);
      Assert.equal(state.status, "editing", "The page stays in edit mode");
      Assert.deepEqual(
        state.stagedChanges,
        [{ type: "title", title: NEW_TITLE }],
        "The change is still staged"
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
      await setOnPage(browser, "status", "editing");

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
        content.wrappedJSObject.Promise.reject("None from the header");

        return String((await reported).reason);
      });

      Assert.equal(
        rejection,
        "None from the header",
        "Having no button to focus is no error"
      );
      Assert.equal(
        (await readState(browser)).status,
        "ready",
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
      Assert.equal(reading.status, "ready", "The page starts out of edit mode");
      Assert.ok(reading.editButton, "Edit page is offered");
      Assert.ok(!reading.saveButton, "Save is not offered while reading");

      await enterEditMode(browser);

      const editing = await readState(browser);
      Assert.equal(editing.status, "editing", "Edit page enters edit mode");
      Assert.ok(!editing.editButton, "Edit page gives way");
      Assert.ok(!editing.pageActions, "The page actions give way");
      Assert.ok(editing.cancelButton, "Cancel takes their place");
      Assert.ok(editing.saveButton, "Save takes their place");
      Assert.equal(editing.heading, TITLE, "The title is unchanged");
    });

    it("throws the staged changes away on Cancel", async () => {
      const before = await readState(browser);
      await enterEditMode(browser);
      await stageChange(browser, { type: "title", title: NEW_TITLE });
      await stageChange(browser, { type: "ask" });

      await clickHeaderButton(browser, ".aitab-action-cancel");

      Assert.deepEqual(
        await readState(browser),
        before,
        "The page looks the same as before edit mode was entered"
      );
    });

    it("keeps the staged changes on Save", async () => {
      await enterEditMode(browser);
      await stageChange(browser, { type: "title", title: NEW_TITLE });

      await clickHeaderButton(browser, ".aitab-action-save");

      const saved = await readState(browser);
      Assert.equal(saved.status, "ready", "Save leaves edit mode");
      Assert.equal(saved.heading, NEW_TITLE, "The new title is kept");
      Assert.equal(saved.documentTitle, NEW_TITLE, "The tab takes the title");
      Assert.deepEqual(saved.stagedChanges, [], "Nothing is left staged");
    });

    it("says how many requested changes Save applies", async () => {
      await enterEditMode(browser);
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
      await enterEditMode(browser);
      const idle = await readState(browser);
      Assert.ok(!idle.cancelDisabled, "Cancel starts enabled");
      Assert.ok(!idle.saveDisabled, "Save starts enabled");

      await setOnPage(browser, "status", "applying");

      const applying = await readState(browser);
      Assert.ok(applying.cancelDisabled, "Cancel is disabled");
      Assert.ok(applying.saveDisabled, "Save is disabled");
      Assert.ok(applying.floating, "The header stays in view");
    });

    it("stays in edit mode when Edit page is double-clicked", async () => {
      await doubleClickHeaderButton(browser, ".aitab-action-edit-labelled");

      Assert.equal(
        (await readState(browser)).status,
        "editing",
        "The second click presses neither Cancel nor Save"
      );
    });

    it("stays out of edit mode when Cancel is double-clicked", async () => {
      await enterEditMode(browser);

      await doubleClickHeaderButton(browser, ".aitab-action-cancel");

      Assert.equal(
        (await readState(browser)).status,
        "ready",
        "The second click does not press Edit page"
      );
    });

    it("moves keyboard focus to the buttons that replace the one pressed", async () => {
      await pressHeaderButton(browser, ".aitab-action-edit-labelled");

      Assert.equal(
        (await readState(browser)).status,
        "editing",
        "The keyboard enters edit mode"
      );
      await waitForHeaderFocus(
        browser,
        ".aitab-action-cancel",
        "Focus lands on the first button of edit mode"
      );

      await pressHeaderButton(browser, ".aitab-action-cancel");

      Assert.equal(
        (await readState(browser)).status,
        "ready",
        "The keyboard leaves edit mode"
      );
      await waitForHeaderFocus(
        browser,
        ".aitab-action-edit-labelled",
        "Focus returns to Edit page"
      );
    });

    it("keeps what the page scrolls to out from under the floating header", async () => {
      await enterEditMode(browser);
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
      await enterEditMode(browser);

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
      await enterEditMode(browser);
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

      await enterEditMode(browser);

      const editing = await readState(browser);
      Assert.ok(!editing.eyebrow, "The run date is not shown while editing");
      Assert.ok(editing.floating, "The header stays in view while editing");
    });

    it("makes the title a text field while editing", async () => {
      await enterEditMode(browser);

      const state = await readState(browser);
      Assert.equal(state.heading, TITLE, "The title is unchanged");
      Assert.equal(state.titleRole, "textbox", "The title is a text field");
      Assert.ok(
        state.titleSizedAsHeading,
        "The text field keeps the size of the heading it is in"
      );
      Assert.equal(
        state.titleEditable,
        "plaintext-only",
        "The title takes text and nothing else"
      );
    });

    it("names the title field for assistive technology", async () => {
      await enterEditMode(browser);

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
      await enterEditMode(browser);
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
      await enterEditMode(browser);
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
      Assert.equal(saved.status, "ready", "Save leaves edit mode");
      Assert.equal(saved.heading, NEW_TITLE, "The new title is kept");
      Assert.equal(saved.documentTitle, NEW_TITLE, "The tab takes the title");
      Assert.deepEqual(saved.stagedChanges, [], "Nothing is left staged");
    });

    it("drops what was typed since the title was last staged on Escape", async () => {
      await enterEditMode(browser);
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
      await enterEditMode(browser);

      await typeTitle(browser, NEW_TITLE, "KEY_Escape");

      const reverted = await readState(browser);
      Assert.equal(reverted.heading, TITLE, "Escape shows the stored title");
      Assert.deepEqual(reverted.stagedChanges, [], "Nothing is staged");
    });

    it("stages the title and moves on when Tab is pressed", async () => {
      await enterEditMode(browser);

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
      await enterEditMode(browser);

      await typeTitle(browser, "", "KEY_Tab");

      const state = await readState(browser);
      Assert.equal(state.heading, TITLE, "The title is put back");
      Assert.deepEqual(state.stagedChanges, [], "Nothing is staged");
    });

    it("collapses whitespace in the title", async () => {
      await enterEditMode(browser);

      await typeTitle(browser, "  Where   to stay ", "KEY_Tab");

      const state = await readState(browser);
      Assert.equal(state.heading, "Where to stay", "The title is tidied");
      Assert.deepEqual(
        state.stagedChanges,
        [{ type: "title", title: "Where to stay" }],
        "The tidied title is what is staged"
      );
    });

    it("shows the title the way Enter stages it", async () => {
      await enterEditMode(browser);

      await typeTitle(browser, "  Where   to stay ", "KEY_Enter");

      Assert.equal(
        (await readState(browser)).titleMarkup,
        "Where to stay",
        "The field shows the tidied title"
      );

      await typeTitle(browser, "!", "KEY_Enter", { replace: false });

      Assert.deepEqual(
        (await readState(browser)).stagedChanges,
        [{ type: "title", title: "Where to stay!" }],
        "Typing carries on from the end of the title"
      );
    });

    it("puts the lines of a pasted title on one line", async () => {
      await enterEditMode(browser);

      await pasteTitle(browser, "Where to stay\nin Lisbon", "KEY_Tab");

      const state = await readState(browser);
      Assert.deepEqual(
        state.stagedChanges,
        [{ type: "title", title: NEW_TITLE }],
        "The lines are staged with a space between them"
      );
      Assert.equal(
        state.titleMarkup,
        NEW_TITLE,
        "The field holds the title and no line break"
      );
    });

    it("drops a line break pasted after the title", async () => {
      await enterEditMode(browser);

      await pasteTitle(browser, `${TITLE}\n`, "KEY_Tab");

      const state = await readState(browser);
      Assert.deepEqual(state.stagedChanges, [], "Nothing is staged");
      Assert.equal(
        state.titleMarkup,
        TITLE,
        "The field holds the title and no line break"
      );
    });

    it("stages what was typed when Save is clicked straight away", async () => {
      await enterEditMode(browser);
      await typeTitle(browser, NEW_TITLE);

      await clickHeaderButton(browser, ".aitab-action-save");

      const saved = await readState(browser);
      Assert.equal(saved.heading, NEW_TITLE, "The typed title is kept");
      Assert.equal(saved.documentTitle, NEW_TITLE, "The tab takes the title");
    });

    it("stages nothing when the title is only passed through", async () => {
      // Tidying would replace the no-break space French puts before a
      // question mark.
      const title = "O\u00F9 dormir \u00E0 Lisbonne\u00A0?";
      await sendPage(browser, ({ children }) => {
        children[0].title = title;
      });
      await enterEditMode(browser);

      await typeTitle(browser, "", "KEY_Tab", { replace: false });

      const state = await readState(browser);
      Assert.deepEqual(state.stagedChanges, [], "Nothing is staged");
      Assert.equal(state.heading, title, "The title is left as it was");
    });

    it("shows a revised title when a field that was not typed in loses focus", async () => {
      await enterEditMode(browser);
      // Puts focus in the field.
      await typeTitle(browser, "", null, { replace: false });
      await sendPage(browser, ({ children }) => {
        children[0].title = NEW_TITLE;
      });

      await typeTitle(browser, "", "KEY_Tab", { replace: false });

      const state = await readState(browser);
      Assert.equal(state.heading, NEW_TITLE, "The field shows the new title");
      Assert.deepEqual(
        state.stagedChanges,
        [],
        "The title the field held is not staged over it"
      );
    });

    it("leaves a title that is being typed alone while its tab is in the background", async () => {
      await enterEditMode(browser);
      await typeTitle(browser, "Where to ");

      await tabs.open("about:blank");
      await BrowserTestUtils.switchTab(
        gBrowser,
        gBrowser.getTabForBrowser(browser)
      );

      Assert.deepEqual(
        (await readState(browser)).stagedChanges,
        [],
        "Leaving the tab stages nothing"
      );

      await typeTitle(browser, "stay", "KEY_Enter", { replace: false });

      Assert.deepEqual(
        (await readState(browser)).stagedChanges,
        [{ type: "title", title: "Where to stay" }],
        "Typing carries on from where it was left"
      );
    });

    it("stops the title being edited while changes are applied", async () => {
      await enterEditMode(browser);

      await setOnPage(browser, "status", "applying");

      Assert.equal(
        (await readState(browser)).titleEditable,
        "false",
        "The title can't be edited"
      );
    });
  });
});

/**
 * Opens a stored page in a new tab and waits for its header.
 *
 * @param {{open: Function}} tabs
 * @param {string} [url] - The URL of the page.
 * @returns {Promise<MozBrowser>} The browser showing the page.
 */
async function openPage(tabs, url = PAGE_URL) {
  const { linkedBrowser } = await tabs.open(url);
  await SpecialPowers.spawn(linkedBrowser, [], async () => {
    await content.customElements.whenDefined("aitab-page");
    const page = content.document.querySelector("aitab-page");
    await ContentTaskUtils.waitForMutationCondition(
      page,
      { attributeFilter: ["status"] },
      () => page.wrappedJSObject.status != "loading"
    );
    Assert.equal(
      page.wrappedJSObject.status,
      "ready",
      "The stored page is loaded"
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
      status: page.wrappedJSObject.status,
      statusAttribute: page.getAttribute("status"),
      stagedChanges: JSON.parse(
        JSON.stringify(page.wrappedJSObject.stagedChanges)
      ),
      heading: root.querySelector("h1").textContent.trim(),
      blocks: page.shadowRoot.querySelectorAll(".aitab-block").length,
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
      titleRole: input?.getAttribute("role"),
      titleEditable: input?.getAttribute("contenteditable"),
      titleMarkup: input?.innerHTML,
      titleSizedAsHeading:
        !!input &&
        content.getComputedStyle(input).fontSize ==
          content.getComputedStyle(root.querySelector("h1")).fontSize,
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
 * Sends the page element a copy of the page it shows, as the parent does with
 * thumbnails for its images, or a revised one.
 *
 * @param {MozBrowser} browser
 * @param {Function} [revise] - Changes the copy before it is sent. A copy with
 *   another `updatedAt` is a new version of the page.
 */
async function sendPage(browser, revise) {
  const sent = await SpecialPowers.spawn(browser, [], () =>
    JSON.parse(
      JSON.stringify(
        content.document.querySelector("aitab-page").wrappedJSObject.page
      )
    )
  );
  revise?.(sent);

  await SpecialPowers.spawn(browser, [sent], async detail => {
    const page = content.document.querySelector("aitab-page");
    content.dispatchEvent(
      new content.CustomEvent("AITab:RefreshPageData", {
        detail: Cu.cloneInto(detail, content),
      })
    );
    await page.wrappedJSObject.updateComplete;
    await page.shadowRoot.querySelector("aitab-header").wrappedJSObject
      .updateComplete;
  });
}

/**
 * Lists a block of its own before the header of a page, for sendPage.
 *
 * @param {object} page
 */
function addBlockBeforeHeader(page) {
  page.children.unshift({
    component: "TextBlock",
    lead: "Listed before the header",
    paragraphs: ["A paragraph."],
  });
}

/**
 * Tells the page element that its page is gone.
 *
 * @param {MozBrowser} browser
 */
function sendNoPage(browser) {
  return SpecialPowers.spawn(browser, [], async () => {
    content.dispatchEvent(new content.CustomEvent("AITab:RefreshPageData"));
    await content.document.querySelector("aitab-page").wrappedJSObject
      .updateComplete;
  });
}

/**
 * Enters edit mode from the header's Edit page button.
 *
 * @param {MozBrowser} browser
 */
function enterEditMode(browser) {
  return clickHeaderButton(browser, ".aitab-action-edit-labelled");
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

/**
 * Types into the title field, then presses a key.
 *
 * @param {MozBrowser} browser
 * @param {string} text - What to type.
 * @param {?string} [key] - The key that ends the edit, like "KEY_Enter". With
 *   none, focus stays in the field.
 * @param {object} [options]
 * @param {boolean} [options.replace] - Whether the text takes the place of
 *   the title. If not, it goes in at the caret.
 */
function typeTitle(browser, text, key = null, { replace = true } = {}) {
  return SpecialPowers.spawn(
    browser,
    [text, key, replace],
    async (newText, endKey, replaceTitle) => {
      const page = content.document.querySelector("aitab-page");
      const header = page.shadowRoot.querySelector("aitab-header");
      const input = header.shadowRoot.querySelector(".aitab-title-input");

      input.focus();
      if (replaceTitle) {
        EventUtils.synthesizeKey("a", { accelKey: true }, content);
        EventUtils.synthesizeKey("KEY_Backspace", {}, content);
      }
      EventUtils.sendString(newText, content);
      if (endKey) {
        EventUtils.synthesizeKey(endKey, {}, content);
      }
      await page.wrappedJSObject.updateComplete;
      await header.wrappedJSObject.updateComplete;
    }
  );
}

/**
 * Replaces the text of the title field by pasting, then presses a key.
 *
 * @param {MozBrowser} browser
 * @param {string} text - What to paste in place of the title.
 * @param {string} key - The key that ends the edit, like "KEY_Tab".
 */
async function pasteTitle(browser, text, key) {
  await SimpleTest.promiseClipboardChange(text, () =>
    SpecialPowers.clipboardCopyString(text)
  );

  await SpecialPowers.spawn(browser, [key], async endKey => {
    const page = content.document.querySelector("aitab-page");
    const header = page.shadowRoot.querySelector("aitab-header");
    const input = header.shadowRoot.querySelector(".aitab-title-input");

    input.focus();
    EventUtils.synthesizeKey("a", { accelKey: true }, content);
    const pasted = ContentTaskUtils.waitForEvent(input, "input");
    EventUtils.synthesizeKey("v", { accelKey: true }, content);
    await pasted;
    EventUtils.synthesizeKey(endKey, {}, content);
    await page.wrappedJSObject.updateComplete;
    await header.wrappedJSObject.updateComplete;
  });
}
