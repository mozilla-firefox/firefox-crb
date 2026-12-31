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

// One block of every kind the page shows, and one it shows nothing for. The
// first block has no title.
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
      await sendPage(browser, { blockBeforeHeader: true });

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

      await sendPage(browser, { newVersion: true });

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

  describe("the menu of a block", () => {
    it("is on every block in edit mode and on none while the page is read", async () => {
      const reading = await readEditControls(browser);
      Assert.deepEqual(
        reading.map(({ block }) => block),
        STORED_BLOCKS,
        "The page shows one block of every kind"
      );
      Assert.ok(
        reading.every(({ menu, outline }) => !menu && !outline),
        "A block that is read has no menu and no outline"
      );

      await enterEditMode(browser);

      Assert.ok(
        (await readEditControls(browser)).every(
          ({ menu, outline }) => menu && outline
        ),
        "Every kind of block has both in edit mode"
      );

      await clickHeaderButton(browser, ".aitab-action-cancel");

      Assert.ok(
        (await readEditControls(browser)).every(
          ({ menu, outline }) => !menu && !outline
        ),
        "Both are gone once edit mode is left"
      );
    });

    it("has room beside a block that is shorter than it", async () => {
      const readHeights = () =>
        SpecialPowers.spawn(browser, [], async () => {
          const block = content.document
            .querySelector("aitab-page")
            .shadowRoot.querySelector('[data-block-type="textblock"]');
          const menu = block.querySelector("aitab-block-menu");
          for (const button of menu?.shadowRoot.querySelectorAll(
            "moz-button"
          ) ?? []) {
            await button.wrappedJSObject.updateComplete;
          }
          return {
            block: block.getBoundingClientRect().height,
            menu: menu?.getBoundingClientRect().height,
          };
        });
      const reading = await readHeights();

      await enterEditMode(browser);

      const editing = await readHeights();
      Assert.less(
        reading.block,
        editing.menu,
        "The block is shorter than the menu while it is read"
      );
      Assert.less(
        Math.abs(editing.block - editing.menu),
        1,
        "The block is as tall as the menu in edit mode"
      );
    });

    describe("in edit mode", () => {
      beforeEach(async () => {
        await enterEditMode(browser);
        await recordAnnouncements(browser);
      });

      it("is named after its block for assistive technology", async () => {
        await SpecialPowers.spawn(browser, [], async () => {
          const page = content.document.querySelector("aitab-page");
          const accService = Cc[
            "@mozilla.org/accessibilityService;1"
          ].getService(Ci.nsIAccessibilityService);
          const groupOf = blockType =>
            page.shadowRoot
              .querySelector(
                `[data-block-type="${blockType}"] > aitab-block-menu`
              )
              .shadowRoot.querySelector(".aitab-block-menu");
          const labelOf = async (id, args) => {
            const [message] = await content.document.l10n.formatMessages([
              { id, args },
            ]);
            return message.attributes.find(
              attribute => attribute.name == "aria-label"
            ).value;
          };
          const waitForName = (element, name) =>
            ContentTaskUtils.waitForCondition(
              () => accService.getAccessibleFor(element)?.name == name,
              `The ${element.className} is named "${name}"`
            );

          const titled = groupOf("highlights");
          await waitForName(
            titled,
            await labelOf("aitab-block-menu", { title: "Highlights" })
          );
          Assert.equal(
            accService.getAccessibleFor(titled).computedARIARole,
            "group",
            "The menu is a group"
          );
          await waitForName(
            groupOf("textblock"),
            await labelOf("aitab-block-menu-untitled")
          );

          for (const name of ["ask", "move-up", "move-down", "delete"]) {
            const button = titled.querySelector(`.aitab-block-menu-${name}`);
            await button.wrappedJSObject.updateComplete;
            await waitForName(
              button.shadowRoot.querySelector("button"),
              await labelOf(`aitab-block-menu-${name}`)
            );
          }
        });
      });

      it("shows with the outline on the block the pointer is on", async () => {
        const shown = await SpecialPowers.spawn(browser, [], async () => {
          const page = content.document.querySelector("aitab-page");
          const [first, second] =
            page.shadowRoot.querySelectorAll(".aitab-block");
          const opacities = block => [
            content.getComputedStyle(block.querySelector("aitab-block-menu"))
              .opacity,
            content.getComputedStyle(block, "::before").opacity,
          ];
          const idle = opacities(first);

          EventUtils.synthesizeMouseAtCenter(
            first,
            { type: "mousemove" },
            content
          );
          await ContentTaskUtils.waitForCondition(
            () => opacities(first).every(opacity => opacity == "1"),
            "The menu and the outline of the block appear"
          );

          return { idle, other: opacities(second) };
        });
        Assert.deepEqual(
          shown.idle,
          ["0", "0"],
          "Neither shows before the pointer is on the block"
        );
        Assert.deepEqual(
          shown.other,
          ["0", "0"],
          "Neither shows on another block"
        );
      });

      it("shows on the block that holds keyboard focus", async () => {
        await SpecialPowers.spawn(browser, [], async () => {
          const page = content.document.querySelector("aitab-page");
          const block = page.shadowRoot.querySelector(
            '[data-block-type="list"]'
          );
          const menu = block.querySelector("aitab-block-menu");
          const ask = menu.shadowRoot.querySelector(".aitab-block-menu-ask");
          await ask.wrappedJSObject.updateComplete;

          ask.focus();

          await ContentTaskUtils.waitForCondition(
            () =>
              content.getComputedStyle(menu).opacity == "1" &&
              content.getComputedStyle(block, "::before").opacity == "1",
            "The menu and the outline of the block appear"
          );
        });
      });

      it("moves its block down and back up", async () => {
        await clickMenuButton(browser, "highlights", "move-down");

        Assert.deepEqual(
          await readBlocks(browser),
          ["textblock", "list", "highlights", "timeline", "rankedtable"],
          "Move down puts the block below the one that followed it"
        );
        Assert.deepEqual(
          await readStagedChanges(browser),
          [
            {
              type: "blocks",
              order: [SUMMARY, SOURCES, STAY, HIGHLIGHTS, PLAN, PRICES],
            },
          ],
          "The move is staged"
        );

        await clickMenuButton(browser, "highlights", "move-up");

        Assert.deepEqual(
          await readBlocks(browser),
          STORED_BLOCKS,
          "Move up puts the block back"
        );
        Assert.deepEqual(
          await readStagedChanges(browser),
          [],
          "Nothing is left to save"
        );
      });

      it("moves its block past one the page shows nothing for", async () => {
        await clickMenuButton(browser, "highlights", "move-up");

        Assert.deepEqual(
          await readBlocks(browser),
          ["highlights", "textblock", "list", "timeline", "rankedtable"],
          "The block changes places with the one shown above it"
        );
        Assert.deepEqual(
          await readStagedChanges(browser),
          [
            {
              type: "blocks",
              order: [HIGHLIGHTS, SOURCES, SUMMARY, STAY, PLAN, PRICES],
            },
          ],
          "The block that is not shown stays where it was"
        );
      });

      it("keeps keyboard focus on the arrow, so that it can be pressed again", async () => {
        await pressMenuButton(browser, "highlights", "move-down");
        await waitForMenuFocus(
          browser,
          "highlights",
          "move-down",
          "Focus is on Move down of the block that moved"
        );

        await pressKey(browser, "KEY_Enter");

        Assert.deepEqual(
          await readBlocks(browser),
          ["textblock", "list", "timeline", "highlights", "rankedtable"],
          "Pressing the arrow again moves the same block again"
        );
        await waitForMenuFocus(
          browser,
          "highlights",
          "move-down",
          "Focus stays on Move down"
        );
      });

      it("says where its block was moved to", async () => {
        await clickMenuButton(browser, "highlights", "move-down");

        await waitForAnnouncement(browser, "aitab-block-moved", {
          title: "Highlights",
          position: 3,
          total: 5,
        });

        await clickMenuButton(browser, "textblock", "move-down");

        await waitForAnnouncement(
          browser,
          "aitab-block-moved-untitled",
          { position: 2, total: 5 },
          2
        );
      });

      it("has nowhere to move the first block up to, and says so", async () => {
        Assert.deepEqual(
          await readUnavailableArrows(browser),
          [["move-up"], [], [], [], ["move-down"]],
          "Only the first block can't move up and only the last can't move down"
        );

        await pressMenuButton(browser, "textblock", "move-up");

        await waitForAnnouncement(browser, "aitab-block-already-first");
        Assert.deepEqual(
          await readStagedChanges(browser),
          [],
          "Nothing is staged"
        );
        await waitForMenuFocus(
          browser,
          "textblock",
          "move-up",
          "The arrow keeps keyboard focus"
        );

        await pressKey(browser, "KEY_Enter");

        await waitForAnnouncement(
          browser,
          "aitab-block-already-first",
          undefined,
          2
        );
      });

      it("has nowhere to move the last block down to, and says so", async () => {
        await pressMenuButton(browser, "rankedtable", "move-down");

        await waitForAnnouncement(browser, "aitab-block-already-last");
        Assert.deepEqual(
          await readBlocks(browser),
          STORED_BLOCKS,
          "The blocks stay where they are"
        );
      });

      it("keeps focus on an arrow whose block reaches the end of the page", async () => {
        await pressMenuButton(browser, "timeline", "move-down");

        await waitForMenuFocus(
          browser,
          "timeline",
          "move-down",
          "Focus is on Move down of the block that is now last"
        );
        Assert.deepEqual(
          (await readUnavailableArrows(browser)).at(-1),
          ["move-down"],
          "That arrow has nowhere left to move the block"
        );
      });

      it("deletes its block at once and moves focus to Ask on the next block", async () => {
        await clickMenuButton(browser, "highlights", "delete");

        Assert.deepEqual(
          await readBlocks(browser),
          ["textblock", "list", "timeline", "rankedtable"],
          "The block is gone"
        );
        Assert.deepEqual(
          await readStagedChanges(browser),
          [{ type: "blocks", order: [SUMMARY, SOURCES, STAY, PLAN, PRICES] }],
          "The deletion is staged"
        );
        await waitForMenuFocus(
          browser,
          "list",
          "ask",
          "Focus is on Ask of the block that followed"
        );
      });

      it("moves focus to the block before when the last block is deleted", async () => {
        await pressMenuButton(browser, "rankedtable", "delete");

        await waitForMenuFocus(
          browser,
          "timeline",
          "ask",
          "Focus is on Ask of the block that is now last"
        );
      });

      it("moves focus to the header when the only block left is deleted", async () => {
        for (const block of STORED_BLOCKS) {
          await pressMenuButton(browser, block, "delete");
        }

        Assert.deepEqual(await readBlocks(browser), [], "No block is left");
        await SpecialPowers.spawn(browser, [], async () => {
          const page = content.document.querySelector("aitab-page");
          await ContentTaskUtils.waitForCondition(() => {
            const header = page.shadowRoot.activeElement;
            return (
              header?.localName == "aitab-header" &&
              header.shadowRoot.activeElement?.classList.contains(
                "aitab-action-cancel"
              )
            );
          }, "Focus is on the first button of the header");
        });
      });

      it("deletes one block when Delete is double-clicked", async () => {
        await clickMenuButton(browser, "highlights", "delete", {
          doubleClick: true,
        });

        Assert.deepEqual(
          await readBlocks(browser),
          ["textblock", "list", "timeline", "rankedtable"],
          "The second click does not delete the block that moved up"
        );
      });

      it("brings moved and deleted blocks back on Cancel", async () => {
        await clickMenuButton(browser, "highlights", "delete");
        await clickMenuButton(browser, "timeline", "move-up");
        await clickMenuButton(browser, "textblock", "delete");

        await clickHeaderButton(browser, ".aitab-action-cancel");

        Assert.deepEqual(
          await readBlocks(browser),
          STORED_BLOCKS,
          "The blocks are all back where they were"
        );
      });

      it("keeps moved and deleted blocks as they are on Save", async () => {
        await clickMenuButton(browser, "highlights", "delete");
        await clickMenuButton(browser, "timeline", "move-up");

        await clickHeaderButton(browser, ".aitab-action-save");

        Assert.deepEqual(
          await readBlocks(browser),
          ["textblock", "timeline", "list", "rankedtable"],
          "The page keeps the blocks as they were left"
        );
      });

      it("can't be used while the changes to the page are applied", async () => {
        await setOnPage(browser, "status", "applying");

        const disabled = await SpecialPowers.spawn(browser, [], async () => {
          const page = content.document.querySelector("aitab-page");
          const buttons = [];
          for (const menu of page.shadowRoot.querySelectorAll(
            "aitab-block-menu"
          )) {
            await menu.wrappedJSObject.updateComplete;
            buttons.push(...menu.shadowRoot.querySelectorAll("moz-button"));
          }
          return buttons.map(button => button.hasAttribute("disabled"));
        });
        Assert.greater(disabled.length, 0, "The blocks keep their menus");
        Assert.ok(
          disabled.every(Boolean),
          "Every button of every menu is disabled"
        );
      });

      it("lies along the top of its block in a narrow window", async () => {
        // At four times its size, a page has a narrow viewport.
        browser.fullZoom = 4;

        const layout = await SpecialPowers.spawn(browser, [], async () => {
          const page = content.document.querySelector("aitab-page");
          const block = page.shadowRoot.querySelector(".aitab-block");
          const menu = block.querySelector("aitab-block-menu");
          await ContentTaskUtils.waitForCondition(() => {
            const { width, height } = menu.getBoundingClientRect();
            return width > height;
          }, "The buttons of the menu are side by side");

          const root = content.document.documentElement;
          return {
            menuBottom: menu.getBoundingClientRect().bottom,
            blockTop: block.getBoundingClientRect().top,
            overflows: root.scrollWidth > root.clientWidth,
          };
        });
        Assert.lessOrEqual(
          layout.menuBottom,
          layout.blockTop,
          "The menu is above what the block shows"
        );
        Assert.ok(!layout.overflows, "The page is no wider than the window");
      });
    });

    describe("with motion", () => {
      usePrefs([["ui.prefersReducedMotion", 0]]);

      beforeEach(async () => {
        await enterEditMode(browser);
        // Time stands still, so that what moves can be looked at.
        await SpecialPowers.spawn(browser, [], () => {
          content.windowUtils.advanceTimeAndRefresh(0);
        });
      });

      afterEach(async () => {
        await SpecialPowers.spawn(browser, [], () => {
          content.windowUtils.restoreNormalRefresh();
        });
      });

      it("slides the blocks that change places to where they go", async () => {
        await clickMenuButton(browser, "highlights", "move-down");

        const moving = (await readBlockAnimations(browser)).filter(
          ({ animations }) => animations.length
        );
        Assert.deepEqual(
          moving.map(({ block }) => block),
          ["list", "highlights"],
          "Only the two blocks that changed places move"
        );
        const [[fromBelow], [fromAbove]] = moving.map(
          ({ animations }) => animations
        );
        Assert.greater(
          parseFloat(fromBelow.from.translate.split(" ")[1]),
          0,
          "The block that moved up starts from below"
        );
        Assert.less(
          parseFloat(fromAbove.from.translate.split(" ")[1]),
          0,
          "The block that moved down starts from above"
        );
        Assert.deepEqual(
          [fromBelow.duration, fromAbove.duration],
          [200, 200],
          "Both take as long as the design gives them"
        );
      });

      it("closes up the space of a deleted block, then stops showing it", async () => {
        await clickMenuButton(browser, "highlights", "delete");

        Assert.deepEqual(
          await readStagedChanges(browser),
          [{ type: "blocks", order: [SUMMARY, SOURCES, STAY, PLAN, PRICES] }],
          "The deletion is staged at once"
        );
        const closing = await SpecialPowers.spawn(browser, [], () => {
          const block = content.document
            .querySelector("aitab-page")
            .shadowRoot.querySelector('[data-block-type="highlights"]');
          return {
            inert: block.inert,
            menu: !!block.querySelector("aitab-block-menu"),
            outline: content.getComputedStyle(block, "::before").display,
          };
        });
        Assert.ok(closing.inert, "The block can't be used while it closes up");
        Assert.ok(!closing.menu, "It has no menu any more");
        Assert.equal(closing.outline, "none", "Nor an outline");
        const { animations } = (await readBlockAnimations(browser)).find(
          ({ block }) => block == "highlights"
        );
        Assert.deepEqual(
          animations.map(({ properties, duration }) => [properties, duration]),
          [
            [["blockSize", "marginBlockEnd"], 200],
            [["opacity"], 120],
          ],
          "Its height and the gap after it close up while it fades"
        );
        await waitForMenuFocus(
          browser,
          "list",
          "ask",
          "Focus is on Ask of the block that followed"
        );

        await SpecialPowers.spawn(browser, [], async () => {
          const block = content.document
            .querySelector("aitab-page")
            .shadowRoot.querySelector('[data-block-type="highlights"]');
          block.getAnimations().forEach(animation => animation.finish());
          await ContentTaskUtils.waitForCondition(
            () => !block.isConnected,
            "The block is gone once it has closed up"
          );
        });
        Assert.deepEqual(
          await readBlocks(browser),
          ["textblock", "list", "timeline", "rankedtable"],
          "The other blocks are left"
        );
      });

      it("brings back at once a block that is closing up when Cancel is pressed", async () => {
        await clickMenuButton(browser, "highlights", "delete");

        await clickHeaderButton(browser, ".aitab-action-cancel");

        Assert.deepEqual(
          await readBlocks(browser),
          STORED_BLOCKS,
          "The blocks are all back where they were"
        );
        const restored = await SpecialPowers.spawn(browser, [], () => {
          const block = content.document
            .querySelector("aitab-page")
            .shadowRoot.querySelector('[data-block-type="highlights"]');
          return {
            inert: block.inert,
            animations: block.getAnimations().length,
            height: block.getBoundingClientRect().height,
          };
        });
        Assert.ok(!restored.inert, "The block can be used again");
        Assert.equal(restored.animations, 0, "It has stopped closing up");
        Assert.greater(restored.height, 0, "It has its height back");
      });

      it("keeps a block that is closing up where it shows while the others move", async () => {
        await clickMenuButton(browser, "highlights", "delete");

        await clickMenuButton(browser, "list", "move-up");

        Assert.deepEqual(
          await readStagedChanges(browser),
          [{ type: "blocks", order: [STAY, SOURCES, SUMMARY, PLAN, PRICES] }],
          "The move is staged past the deleted block"
        );
        Assert.deepEqual(
          await readBlocks(browser),
          ["list", "highlights", "textblock", "timeline", "rankedtable"],
          "The deleted block is still second while it closes up"
        );
      });

      describe("on a page that lists one block twice", () => {
        beforeEach(async () => {
          await sendPageListingSummaryTwice(browser);
        });

        it("closes up only the place that is deleted", async () => {
          await clickMenuButton(browser, "textblock", "delete");

          const left = await SpecialPowers.spawn(browser, [], async () => {
            const page = content.document.querySelector("aitab-page");
            const closing = page.shadowRoot.querySelector(
              ".aitab-block-closing"
            );
            closing.getAnimations().forEach(animation => animation.finish());
            await ContentTaskUtils.waitForCondition(
              () => !closing.isConnected,
              "The deleted place is gone once it has closed up"
            );
            const block = page.shadowRoot.querySelector(
              '[data-block-type="textblock"]'
            );
            return {
              animations: block.getAnimations().length,
              opacity: content.getComputedStyle(block).opacity,
              height: block.getBoundingClientRect().height,
            };
          });
          Assert.deepEqual(
            await readBlocks(browser),
            ["textblock", "highlights", "list", "timeline", "rankedtable"],
            "The other place of the block is left"
          );
          Assert.equal(left.animations, 0, "It isn't closing up");
          Assert.equal(left.opacity, "1", "It hasn't faded");
          Assert.greater(left.height, 0, "It has its height");
        });

        it("brings back both places on Cancel once one has closed up", async () => {
          await clickMenuButton(browser, "textblock", "delete");
          await SpecialPowers.spawn(browser, [], async () => {
            const page = content.document.querySelector("aitab-page");
            for (const animation of page.shadowRoot.getAnimations()) {
              animation.finish();
            }
            await ContentTaskUtils.waitForCondition(
              () => !page.shadowRoot.querySelector(".aitab-block-closing"),
              "The deleted place has closed up"
            );
          });

          await clickHeaderButton(browser, ".aitab-action-cancel");

          const restored = await SpecialPowers.spawn(browser, [], () =>
            Array.from(
              content.document
                .querySelector("aitab-page")
                .shadowRoot.querySelectorAll('[data-block-type="textblock"]'),
              block => ({
                animations: block.getAnimations().length,
                opacity: content.getComputedStyle(block).opacity,
                visible: block.getBoundingClientRect().height > 0,
              })
            )
          );
          Assert.deepEqual(
            restored,
            [
              { animations: 0, opacity: "1", visible: true },
              { animations: 0, opacity: "1", visible: true },
            ],
            "Both places of the block show as they did"
          );
        });
      });
    });
  });
});

/**
 * Sends the page element a version of the page that lists its first block
 * twice, as one object, as the parent sends a page whose components list one
 * id twice.
 *
 * @param {MozBrowser} browser
 */
function sendPageListingSummaryTwice(browser) {
  return SpecialPowers.spawn(browser, [], async () => {
    const page = content.document.querySelector("aitab-page");
    const sent = JSON.parse(JSON.stringify(page.wrappedJSObject.page));
    const [header, summary, ...rest] = sent.children;
    sent.children = [header, summary, summary, ...rest];
    content.dispatchEvent(
      new content.CustomEvent("AITab:RefreshPageData", {
        detail: Cu.cloneInto(sent, content),
      })
    );
    await page.wrappedJSObject.updateComplete;
  });
}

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

/**
 * @param {MozBrowser} browser
 * @returns {Promise<{block: string, menu: boolean, outline: boolean}[]>} For
 *   each block the page shows, from the top, its kind and whether it has the
 *   menu and the outline of edit mode.
 */
function readEditControls(browser) {
  return SpecialPowers.spawn(browser, [], async () => {
    const page = content.document.querySelector("aitab-page");
    await page.wrappedJSObject.updateComplete;
    return Array.from(
      page.shadowRoot.querySelectorAll(".aitab-block"),
      block => ({
        block: block.dataset.blockType,
        menu: !!block.querySelector("aitab-block-menu"),
        outline: content.getComputedStyle(block, "::before").content != "none",
      })
    );
  });
}

/**
 * @param {MozBrowser} browser
 * @returns {Promise<string[][]>} For each block the page shows, from the top,
 *   the arrows of its menu that assistive technology is told do nothing.
 */
function readUnavailableArrows(browser) {
  return SpecialPowers.spawn(browser, [], async () => {
    const page = content.document.querySelector("aitab-page");
    const accService = Cc["@mozilla.org/accessibilityService;1"].getService(
      Ci.nsIAccessibilityService
    );
    const isUnavailable = button => {
      const state = {};
      accService.getAccessibleFor(button)?.getState(state, {});
      return !!(state.value & Ci.nsIAccessibleStates.STATE_UNAVAILABLE);
    };

    const arrows = [];
    for (const menu of page.shadowRoot.querySelectorAll("aitab-block-menu")) {
      const unavailable = [];
      for (const name of ["move-up", "move-down"]) {
        const arrow = menu.shadowRoot.querySelector(
          `.aitab-block-menu-${name}`
        );
        const button = arrow.shadowRoot.querySelector("button");
        // The arrow passes aria-disabled on to its button when it renders.
        await ContentTaskUtils.waitForCondition(
          () =>
            isUnavailable(button) ==
            arrow.classList.contains("aitab-block-menu-at-limit"),
          `Assistive technology knows whether ${name} does anything`
        );
        if (isUnavailable(button)) {
          unavailable.push(name);
        }
      }
      arrows.push(unavailable);
    }
    return arrows;
  });
}

/**
 * Clicks a button of the menu of a block and waits for the page to follow.
 *
 * @param {MozBrowser} browser
 * @param {string} block - The kind of the block, as readBlocks gives it.
 * @param {string} name - "ask", "move-up", "move-down" or "delete".
 * @param {object} [options]
 * @param {boolean} [options.doubleClick] - Whether to click twice in the same
 *   place, as a double-click does.
 */
function clickMenuButton(browser, block, name, { doubleClick = false } = {}) {
  return SpecialPowers.spawn(
    browser,
    [block, name, doubleClick ? 2 : 1],
    async (blockType, buttonName, clicks) => {
      const page = content.document.querySelector("aitab-page");
      const menu = page.shadowRoot.querySelector(
        `[data-block-type="${blockType}"] > aitab-block-menu`
      );
      const button = menu.shadowRoot.querySelector(
        `.aitab-block-menu-${buttonName}`
      );
      // Each moz-button schedules its own first render, and has no hit area
      // until then.
      await button.wrappedJSObject.updateComplete;
      menu.scrollIntoView({ block: "center" });
      // The menu takes the pointer once its block is pointed at.
      EventUtils.synthesizeMouseAtCenter(menu, { type: "mousemove" }, content);
      const { x, y, width, height } = button.getBoundingClientRect();
      const point = [x + width / 2, y + height / 2];

      for (let clickCount = 1; clickCount <= clicks; clickCount++) {
        EventUtils.synthesizeMouseAtPoint(
          ...point,
          { type: "mousemove" },
          content
        );
        EventUtils.synthesizeMouseAtPoint(...point, { clickCount }, content);
        await page.wrappedJSObject.updateComplete;
      }
    }
  );
}

/**
 * Focuses a button of the menu of a block, presses Enter on it and waits for
 * the page to follow.
 *
 * @param {MozBrowser} browser
 * @param {string} block - The kind of the block, as readBlocks gives it.
 * @param {string} name - "ask", "move-up", "move-down" or "delete".
 */
function pressMenuButton(browser, block, name) {
  return SpecialPowers.spawn(
    browser,
    [block, name],
    async (blockType, buttonName) => {
      const page = content.document.querySelector("aitab-page");
      const button = page.shadowRoot
        .querySelector(`[data-block-type="${blockType}"] > aitab-block-menu`)
        .shadowRoot.querySelector(`.aitab-block-menu-${buttonName}`);
      await button.wrappedJSObject.updateComplete;

      button.focus();
      EventUtils.synthesizeKey("KEY_Enter", {}, content);
      await page.wrappedJSObject.updateComplete;
    }
  );
}

/**
 * Presses a key on whatever has keyboard focus and waits for the page to
 * follow.
 *
 * @param {MozBrowser} browser
 * @param {string} key
 */
function pressKey(browser, key) {
  return SpecialPowers.spawn(browser, [key], async pressed => {
    EventUtils.synthesizeKey(pressed, {}, content);
    await content.document.querySelector("aitab-page").wrappedJSObject
      .updateComplete;
  });
}

/**
 * Waits for keyboard focus to reach a button of the menu of a block.
 *
 * @param {MozBrowser} browser
 * @param {string} block - The kind of the block, as readBlocks gives it.
 * @param {string} name - "ask", "move-up", "move-down" or "delete".
 * @param {string} message
 */
function waitForMenuFocus(browser, block, name, message) {
  return SpecialPowers.spawn(
    browser,
    [block, name, message],
    async (blockType, buttonName, focusMessage) => {
      const page = content.document.querySelector("aitab-page");
      await ContentTaskUtils.waitForCondition(() => {
        const menu = page.shadowRoot.activeElement;
        return (
          menu?.localName == "aitab-block-menu" &&
          menu.parentElement.dataset.blockType == blockType &&
          menu.shadowRoot.activeElement?.classList.contains(
            `aitab-block-menu-${buttonName}`
          )
        );
      }, focusMessage);
    }
  );
}

/**
 * Keeps what the page gives screen readers to read out, for
 * waitForAnnouncement to look at.
 *
 * @param {MozBrowser} browser
 */
function recordAnnouncements(browser) {
  return SpecialPowers.spawn(browser, [], () => {
    Assert.equal(
      typeof content.document.ariaNotify,
      "function",
      "The page can give screen readers messages to read out"
    );
    const page = content.document.wrappedJSObject;
    page.announced = Cu.cloneInto([], content);
    page.ariaNotify = Cu.exportFunction(message => {
      page.announced.push(message);
    }, content);
  });
}

/**
 * Waits for the page to give screen readers a message to read out.
 *
 * @param {MozBrowser} browser
 * @param {string} id - The message.
 * @param {object} [args] - Arguments of the message.
 * @param {number} [count] - How many messages the page has given by then.
 */
function waitForAnnouncement(browser, id, args, count = 1) {
  return SpecialPowers.spawn(
    browser,
    [id, args, count],
    async (l10nId, l10nArgs, given) => {
      const { announced } = content.document.wrappedJSObject;
      const message = await content.document.l10n.formatValue(l10nId, l10nArgs);

      await ContentTaskUtils.waitForCondition(
        () => announced.length == given && announced.at(-1) == message,
        `Screen readers are told "${message}"`
      );
    }
  );
}

/**
 * @param {MozBrowser} browser
 * @returns {Promise<{block: string, animations: object[]}[]>} For each block
 *   the page shows, from the top, its kind and what animates it: the
 *   properties that change, what they start from, and for how long.
 */
function readBlockAnimations(browser) {
  return SpecialPowers.spawn(browser, [], () => {
    const page = content.document.querySelector("aitab-page");
    const timing = [
      "offset",
      "computedOffset",
      "easing",
      "composite",
      "simulateComputeValuesFailure",
    ];
    return Array.from(
      page.shadowRoot.querySelectorAll(".aitab-block"),
      block => ({
        block: block.dataset.blockType,
        animations: block.getAnimations().map(({ effect }) => {
          const [first] = effect.getKeyframes();
          const from = Object.fromEntries(
            Object.entries(first).filter(([name]) => !timing.includes(name))
          );
          return {
            properties: Object.keys(from).sort(),
            from,
            duration: effect.getTiming().duration,
          };
        }),
      })
    );
  });
}
