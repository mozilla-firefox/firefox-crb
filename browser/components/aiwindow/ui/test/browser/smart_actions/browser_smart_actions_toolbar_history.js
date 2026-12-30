/* Any copyright is dedicated to the Public Domain.
 * http://creativecommons.org/publicdomain/zero/1.0/ */

"use strict";

const { SmartActionsHistory } = ChromeUtils.importESModule(
  "moz-src:///browser/components/aiwindow/ui/modules/SmartActionsHistory.sys.mjs"
);

const JUMP = "smart-actions-jump-recipe";
const SMART_PAGE = "smart-actions-smart-page-recipe";
// What ignoring a recipe's actions once leaves.
const IGNORED = {
  jump: "0.9",
  [JUMP]: "0.9",
  [SMART_PAGE]: "0.9",
  smart_page: "0.9",
};

describe("Smart actions toolbar history", () => {
  const page = useFeaturesWindow();
  const sandbox = useSandbox();

  useFilePrefs([
    ["browser.smartwindow.actionsToolbar.history", true],
    ["browser.smartwindow.actionsToolbar.historySeenMs", 0],
  ]);

  beforeEach(async () => {
    sandbox.stub(AIWindow, "createAITab").resolves();
    await SmartActionsHistory.clear();
  });

  afterEach(async () => {
    await loadInTab(page.tab, "about:blank");
  });

  /**
   * Loads another recipe and waits for its actions.
   */
  async function visitRecipe() {
    await loadInTab(page.tab, "about:blank");
    Services.fog.testResetFOG();
    // The window keeps the model's answer for a page.
    await loadInTab(page.tab, `${kindUrl("recipe")}&${uniqueName()}`);
    await waitForShown("smart_page,jump,suggest");
  }

  /**
   * Waits for the file to have just these numbers. It's saved after a delay, so
   * it can still have those of the last test.
   *
   * @param {Record<string, string>} expected - By key, in order and rounded.
   * @param {string} msg
   */
  async function assertSaved(expected, msg) {
    const file = PathUtils.join(
      PathUtils.profileDir,
      "smartwindow",
      "actions-history.json.lz4"
    );
    let saved;
    await TestUtils.waitForCondition(async () => {
      // There's no file before the first save.
      const data = await IOUtils.readJSON(file, { decompress: true }).catch(
        () => ({})
      );
      saved = Object.fromEntries(
        Object.entries(data)
          .map(([key, worth]) => [key, worth.toFixed(1)])
          .sort()
      );
      return JSON.stringify(saved) == JSON.stringify(expected);
    }, "Waiting for the numbers to be saved").catch(() => {});
    Assert.deepEqual(saved, expected, msg);
  }

  it("keeps one number for each, counting a page's clicks once", async () => {
    await visitRecipe();
    clickAction(page.win, JUMP);
    await waitForClick("jump");
    clickAction(page.win, JUMP);
    await loadInTab(page.tab, "about:blank");

    await assertSaved(
      { ...IGNORED, jump: "1.9", [JUMP]: "1.9" },
      "One click counts, and the other action was ignored"
    );
  });

  it("keeps the model's suggestions by type and kind, not by their words", async () => {
    await visitRecipe();
    const button = await suggestActions(page, [
      { type: "chat", label: "One" },
      { type: "chat", label: "Two" },
    ]);
    button.click();
    await waitForClick("chat");

    await assertSaved(
      { chat: "1.9", "chat-recipe": "1.9", ...IGNORED },
      "Counts the page's chats once, and keeps nothing by their words"
    );
  });

  it("counts what the sidebar shows while the bar is hidden", async () => {
    await SpecialPowers.pushPrefEnv({
      set: [["browser.smartwindow.actionsToolbar.visible", false]],
    });
    onTestFinished(() => SpecialPowers.popPrefEnv());
    await loadInTab(page.tab, `${kindUrl("recipe")}&${uniqueName()}`);
    await openSidebar(page.win);
    const { respond } = await page.engine.captureRequest({ purpose: "chat" });

    respond(chatActions("One"));

    await assertSaved(
      { chat: "0.9", "chat-recipe": "0.9", ...IGNORED },
      "Ignoring them there counts too"
    );
  });

  it("reports how often each type gets clicked", async () => {
    const share = Glean.smartWindow.actionsToolbarClickShare;
    await visitRecipe();
    clickAction(page.win, JUMP);

    await TestUtils.waitForCondition(
      () => share.jump.testGetValue() == 19 && share.smart_page.testGetValue(),
      "Waiting for the click to be reported"
    );

    Assert.equal(share.smart_page.testGetValue(), 9, "The other's was ignored");
    await SmartActionsHistory.clear();
    Assert.equal(share.jump.testGetValue(), 10, "Starts over once cleared");
  });

  it("forgets with the user's history", async () => {
    await visitRecipe();
    await assertSaved(IGNORED, "Has a history");

    await PlacesUtils.history.clear();

    await assertSaved({}, "Has none");
  });
});
