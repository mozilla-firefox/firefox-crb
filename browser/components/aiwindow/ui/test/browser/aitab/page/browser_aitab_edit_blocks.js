/* Any copyright is dedicated to the Public Domain.
 * http://creativecommons.org/publicdomain/zero/1.0/ */

"use strict";

// Covers moving and deleting the blocks of a page in edit mode. Saving to the
// store is not covered here, because nothing is stored yet; Save only keeps
// the edits on the open page.

const AITAB_PREF = "browser.smartwindow.aitab.enabled";
const EDIT_MODE_PREF = "browser.smartwindow.aitab.editMode.enabled";
const SLUG = "edit_blocks";
const PAGE_URL = `about:smartpage?page=${SLUG}`;
const TITLE = "A weekend in Lisbon";

// One block of every kind the page shows, and one it shows nothing for.
const SURFACE = {
  components: [
    {
      id: "root",
      component: "Page",
      header: "header",
      children: ["summary", "sources", "highlights", "stay", "plan", "prices"],
    },
    { id: "header", component: "Header", title: TITLE },
    {
      id: "summary",
      component: "TextBlock",
      lead: "Summary",
      paragraphs: ["Two days are enough for the old town."],
    },
    { id: "sources", component: "SourceLinks" },
    {
      id: "highlights",
      component: "Highlights",
      title: "Highlights",
      items: [
        { title: "Alfama", body: "The oldest quarter of the city." },
        { title: "Belém", body: "Pastries by the river." },
      ],
    },
    {
      id: "stay",
      component: "List",
      title: "Where to stay",
      groups: [{ heading: "Baixa", items: [{ text: "Close to everything" }] }],
    },
    {
      id: "plan",
      component: "Timeline",
      title: "Checklist",
      items: [{ date_label: "Friday", title: "Book the tram tour" }],
    },
    {
      id: "prices",
      component: "RankedTable",
      title: "Prices",
      columns: [
        { key: "name", label: "Hotel", type: "text", role: "title" },
        { key: "price", label: "Price", type: "currency" },
      ],
      rows: [{ name: "Casa Azul", price: 120 }],
    },
  ],
  dataModel: {},
};

// The place of each block in the stored page, whose header comes first.
const [SUMMARY, SOURCES, HIGHLIGHTS, STAY, PLAN, PRICES] = [1, 2, 3, 4, 5, 6];
const STORED_BLOCKS = [
  "textblock",
  "highlights",
  "list",
  "timeline",
  "rankedtable",
];

describe("Smart Page block edits", () => {
  usePrefs([
    [AITAB_PREF, true],
    [EDIT_MODE_PREF, true],
  ]);
  const tabs = useTabs();
  let browser;

  beforeEach(async () => {
    await AITabStore.deleteBySlug(SLUG);
    await AITabStore.create({
      convId: "conv-edit-blocks",
      slug: SLUG,
      title: TITLE,
      components: { surface: SURFACE },
    });
    browser = await openPage(tabs, PAGE_URL);
  });

  afterEach(async () => {
    await AITabStore.deleteBySlug(SLUG);
  });

  describe("staged on the page", () => {
    beforeEach(async () => {
      await enterEditMode(browser);
    });

    it("show the blocks in the staged order", async () => {
      Assert.deepEqual(
        await readBlocks(browser),
        STORED_BLOCKS,
        "The page starts with the blocks as they are stored"
      );

      await stageChange(browser, {
        type: "blocks",
        order: [HIGHLIGHTS, SUMMARY, SOURCES, STAY, PRICES, PLAN],
      });

      Assert.deepEqual(
        await readBlocks(browser),
        ["highlights", "textblock", "list", "rankedtable", "timeline"],
        "The blocks are shown in the new order"
      );
    });

    it("leave out a block that is not kept", async () => {
      await stageChange(browser, {
        type: "blocks",
        order: [SUMMARY, SOURCES, STAY, PLAN, PRICES],
      });

      Assert.deepEqual(
        await readBlocks(browser),
        ["textblock", "list", "timeline", "rankedtable"],
        "The block is gone from the page"
      );
    });

    it("hold one arrangement of the blocks at a time", async () => {
      await stageChange(browser, {
        type: "blocks",
        order: [HIGHLIGHTS, SUMMARY, SOURCES, STAY, PLAN, PRICES],
      });

      const order = [SUMMARY, SOURCES, STAY, HIGHLIGHTS, PLAN, PRICES];
      await stageChange(browser, { type: "blocks", order });

      Assert.deepEqual(
        await readStagedChanges(browser),
        [{ type: "blocks", order }],
        "A later arrangement replaces an earlier one"
      );

      await stageChange(browser, {
        type: "blocks",
        order: [SUMMARY, SOURCES, HIGHLIGHTS, STAY, PLAN, PRICES],
      });

      Assert.deepEqual(
        await readStagedChanges(browser),
        [],
        "Going back to the stored arrangement leaves nothing to save"
      );
      Assert.deepEqual(
        await readBlocks(browser),
        STORED_BLOCKS,
        "The page shows the blocks as they are stored"
      );
    });

    it("can only keep the stored blocks, each once", async () => {
      for (const [order, message] of [
        [[SUMMARY, SUMMARY], "A block kept twice is refused"],
        [[0, SUMMARY], "The header is refused"],
        [[SUMMARY, PRICES + 1], "A block the page does not have is refused"],
      ]) {
        Assert.equal(
          await stageChange(browser, { type: "blocks", order }),
          "A blocks change can only keep stored blocks, each once",
          message
        );
      }
      Assert.deepEqual(
        await readStagedChanges(browser),
        [],
        "Nothing is staged"
      );
    });

    it("skip the header wherever the page lists it", async () => {
      // The block listed first is 0 and the header 1, which moves every other
      // block one place on.
      await sendPage(browser, addBlockBeforeHeader);

      Assert.equal(
        await stageChange(browser, { type: "blocks", order: [1, 0] }),
        "A blocks change can only keep stored blocks, each once",
        "The header is refused in its new place"
      );

      await stageChange(browser, { type: "blocks", order: [PRICES + 1, 0] });

      Assert.deepEqual(
        await readBlocks(browser),
        ["rankedtable", "textblock"],
        "The blocks are shown in the staged order"
      );
    });

    it("are thrown away on Cancel", async () => {
      await stageChange(browser, {
        type: "blocks",
        order: [PRICES, SOURCES, STAY],
      });

      await clickHeaderButton(browser, ".aitab-action-cancel");

      Assert.deepEqual(
        await readBlocks(browser),
        STORED_BLOCKS,
        "The blocks are back where they were, and all of them"
      );
    });

    it("are kept on Save", async () => {
      await stageChange(browser, {
        type: "blocks",
        order: [PRICES, SOURCES, STAY],
      });

      await clickHeaderButton(browser, ".aitab-action-save");

      Assert.deepEqual(
        await readBlocks(browser),
        ["rankedtable", "list"],
        "The page keeps the blocks as they were staged"
      );
      Assert.deepEqual(
        await readStagedChanges(browser),
        [],
        "Nothing is left staged"
      );

      await enterEditMode(browser);
      await stageChange(browser, { type: "blocks", order: [3, 2, 1] });

      Assert.deepEqual(
        await readBlocks(browser),
        ["list", "rankedtable"],
        "The saved blocks can be moved again from their new places"
      );
    });

    it("are thrown away when another version of the page arrives", async () => {
      await stageChange(browser, { type: "ask" });
      await stageChange(browser, {
        type: "blocks",
        order: [PRICES, SOURCES, STAY],
      });

      await sendPage(browser, page => {
        page.updatedAt++;
      });

      Assert.deepEqual(
        await readStagedChanges(browser),
        [{ type: "ask" }],
        "Only the changes that name no place in the old version are kept"
      );
      Assert.deepEqual(
        await readBlocks(browser),
        STORED_BLOCKS,
        "The page shows the blocks of the new version"
      );
    });

    it("are kept when the same version of the page is sent again", async () => {
      const staged = { type: "blocks", order: [PRICES, SOURCES, STAY] };
      await stageChange(browser, staged);

      await sendPage(browser);

      Assert.deepEqual(
        await readStagedChanges(browser),
        [staged],
        "The blocks are still staged"
      );
      Assert.deepEqual(
        await readBlocks(browser),
        ["rankedtable", "list"],
        "The page still shows them as they were staged"
      );
    });
  });

  describe("the elements of the blocks", () => {
    const MOVED = [STAY, SUMMARY, SOURCES, HIGHLIGHTS, PLAN, PRICES];
    const MOVED_BLOCKS = [
      "list",
      "textblock",
      "highlights",
      "timeline",
      "rankedtable",
    ];

    beforeEach(async () => {
      await enterEditMode(browser);
      await markBlockElements(browser);
    });

    it("are kept by a block that is moved", async () => {
      await stageChange(browser, { type: "blocks", order: MOVED });

      Assert.deepEqual(
        await readMarkedBlocks(browser),
        MOVED_BLOCKS,
        "Every block keeps its elements, the one that moved up too"
      );
    });

    it("are kept on Save", async () => {
      await stageChange(browser, { type: "blocks", order: MOVED });

      await clickHeaderButton(browser, ".aitab-action-save");

      Assert.deepEqual(
        await readMarkedBlocks(browser),
        MOVED_BLOCKS,
        "Every block keeps its elements in the place Save gives it"
      );
    });

    it("are kept when the same page is sent again", async () => {
      await sendPage(browser);

      Assert.deepEqual(
        await readMarkedBlocks(browser),
        STORED_BLOCKS,
        "Every block keeps its elements"
      );
    });
  });
});

/**
 * Marks the element each block of the page shows in, for readMarkedBlocks.
 *
 * @param {MozBrowser} browser
 */
function markBlockElements(browser) {
  return SpecialPowers.spawn(browser, [], () => {
    const page = content.document.querySelector("aitab-page");
    for (const block of page.shadowRoot.querySelectorAll(".aitab-block")) {
      block.lastElementChild.setAttribute("data-marked", "");
    }
  });
}

/**
 * @param {MozBrowser} browser
 * @returns {Promise<string[]>} The kind of each block the page shows, from
 *   the top, that still shows in an element markBlockElements marked.
 */
function readMarkedBlocks(browser) {
  return SpecialPowers.spawn(browser, [], async () => {
    const page = content.document.querySelector("aitab-page");
    await page.wrappedJSObject.updateComplete;
    return Array.from(page.shadowRoot.querySelectorAll(".aitab-block"))
      .filter(block => block.lastElementChild.hasAttribute("data-marked"))
      .map(block => block.dataset.blockType);
  });
}

/**
 * @param {MozBrowser} browser
 * @returns {Promise<string[]>} The kind of each block the page shows, from
 *   the top.
 */
function readBlocks(browser) {
  return SpecialPowers.spawn(browser, [], async () => {
    const page = content.document.querySelector("aitab-page");
    await page.wrappedJSObject.updateComplete;
    return Array.from(
      page.shadowRoot.querySelectorAll(".aitab-block"),
      block => block.dataset.blockType
    );
  });
}

/**
 * @param {MozBrowser} browser
 * @returns {Promise<object[]>} The changes staged on the page.
 */
function readStagedChanges(browser) {
  return SpecialPowers.spawn(browser, [], () =>
    JSON.parse(
      JSON.stringify(
        content.document.querySelector("aitab-page").wrappedJSObject
          .stagedChanges
      )
    )
  );
}
