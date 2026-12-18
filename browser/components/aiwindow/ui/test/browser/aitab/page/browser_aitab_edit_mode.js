/* Any copyright is dedicated to the Public Domain.
 * http://creativecommons.org/publicdomain/zero/1.0/ */

"use strict";

// Covers the changes a Smart Page holds while it is in edit mode. Nothing
// turns edit mode on yet, so the tests do.

const AITAB_PREF = "browser.smartwindow.aitab.enabled";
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
