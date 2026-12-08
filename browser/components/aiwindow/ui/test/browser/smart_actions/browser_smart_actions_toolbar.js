/* Any copyright is dedicated to the Public Domain.
 * http://creativecommons.org/publicdomain/zero/1.0/ */

"use strict";

let win;
let tab;
let mockEngine;

add_setup(async function () {
  ({ win, tab } = await openToolbarWindow());
});

describe("Smart actions toolbar", () => {
  let sandbox;
  let pageUrl;

  beforeEach(async () => {
    mockEngine = new MockEngineManager();
    sandbox = sinon.createSandbox();
    pageUrl = newPageUrl();
    await loadInTab(tab, pageUrl);
  });

  afterEach(async () => {
    sandbox.restore();
    AIWindowUI.closeSidebar(win);
    for (const added of win.gBrowser.tabs.filter(t => t != tab)) {
      BrowserTestUtils.removeTab(added, { skipSessionStore: true });
    }
    await mockEngine.cleanupMocks();
  });

  it("asks for suggestions when clicked, in place", async () => {
    await SimpleTest.promiseFocus(win);
    const button = await waitForSuggestButton(win);
    button.focus();
    button.click();

    const loading = await waitForSuggestButton(
      win,
      "smart-actions-suggest-loading"
    );
    Assert.equal(
      win.document.activeElement,
      loading,
      "The loading button keeps the focus"
    );
    const { request, respond } = await mockEngine.captureRequest({
      purpose: STARTER_PURPOSE,
    });
    Assert.ok(
      JSON.stringify(request).includes(pageUrl),
      "The model request names the current page"
    );
    respond(STARTER);
    await TestUtils.waitForCondition(
      () => toolbarLabels(win).includes(STARTER),
      "Waiting for the starter"
    );
    Assert.equal(
      win.document.activeElement.label,
      STARTER,
      "The first suggestion takes the focus"
    );
    Assert.ok(!isSuggestButtonShown(win), "The suggestions replace the button");
  });

  describe("when set to ask on its own", () => {
    beforeEach(async () => {
      await SpecialPowers.pushPrefEnv({ set: [[AUTO_SUGGEST_PREF, true]] });
    });

    afterEach(async () => {
      await SpecialPowers.popPrefEnv();
    });

    it("asks for suggestions on a new page", async () => {
      await loadInTab(tab, newPageUrl());

      await waitForSuggestButton(win, "smart-actions-suggest-loading");
      const { respond } = await mockEngine.captureRequest({
        purpose: STARTER_PURPOSE,
      });
      respond(STARTER);
      await TestUtils.waitForCondition(
        () => toolbarLabels(win).includes(STARTER),
        "Waiting for the starter without a click"
      );
    });

    it("asks again when the prompt changes", async () => {
      await respondWithStarter(win, mockEngine);

      await SpecialPowers.pushPrefEnv({
        set: [[PROMPT_PREF, "Suggest for {url}"]],
      });

      try {
        const { respond } = await mockEngine.captureRequest({
          purpose: "chat",
        });
        respond(
          JSON.stringify({ actions: [{ type: "chat", label: "Again" }] })
        );
        await TestUtils.waitForCondition(
          () => toolbarLabels(win).includes("Again"),
          "Waiting for the new prompt's suggestion without a click"
        );
      } finally {
        await SpecialPowers.popPrefEnv();
      }
      // Going back to the starters asks again, so answer that before the next
      // test's mock engine can get the request.
      const { respond } = await mockEngine.captureRequest({
        purpose: STARTER_PURPOSE,
      });
      respond(STARTER);
      await TestUtils.waitForCondition(
        () => toolbarLabels(win).includes(STARTER),
        "Waiting for the starter after the prompt is cleared"
      );
    });
  });

  it("starts a new sidebar chat about the page", async () => {
    const { button } = await respondWithStarter(win, mockEngine);
    const openSidebar = sandbox.spy(AIWindowUI, "openSidebar");
    Services.fog.testResetFOG();

    button.click();
    button.click();
    const { request: chatRequest } = await mockEngine.captureRequest({
      purpose: "chat",
    });

    Assert.ok(
      openSidebar.calledOnceWithExactly(win),
      "The sidebar opens on a new chat once, however often it's clicked"
    );
    Assert.ok(
      JSON.stringify(chatRequest).includes(STARTER),
      "The chat asks the starter"
    );
    const userMessage = AIWindow.getActiveConversation(win).messages.find(
      message => message.role === MESSAGE_ROLE.USER
    );
    Assert.equal(
      userMessage.pageUrl.href,
      pageUrl,
      "The chat is about the page"
    );
    Assert.deepEqual(userMessage.content.contextMentions, [
      { type: "currentTab", url: pageUrl, label: tab.label },
    ]);
    Assert.equal(
      Glean.smartWindow.chatSubmit.testGetValue()?.at(-1)?.extra.submit_type,
      "toolbar",
      "The chat is recorded as submitted from the toolbar"
    );
  });

  it("keeps a page's suggestions when switching back to it", async () => {
    await respondWithStarter(win, mockEngine);
    await BrowserTestUtils.openNewForegroundTab(win.gBrowser, OTHER_URL);
    await waitForSuggestButton(win);

    await BrowserTestUtils.switchTab(win.gBrowser, tab);
    await TestUtils.waitForCondition(
      () => toolbarLabels(win).includes(STARTER),
      "Waiting for the first tab's starter without asking again"
    );
  });

  describe("with a prompt", () => {
    // Unlike the starters, a prompt's request fails when the model does, and
    // answers after it was aborted.
    beforeEach(async () => {
      await SpecialPowers.pushPrefEnv({
        set: [[PROMPT_PREF, "Suggest for {url}"]],
      });
    });

    afterEach(async () => {
      await SpecialPowers.popPrefEnv();
    });

    it("offers to ask again after a failure", async () => {
      (await waitForSuggestButton(win)).click();
      const { reject } = await mockEngine.captureRequest({ purpose: "chat" });
      reject(new Error("The model is unavailable"));
      const retry = await waitForSuggestButton(
        win,
        "smart-actions-suggest-error"
      );

      retry.click();
      const { respond } = await mockEngine.captureRequest({ purpose: "chat" });
      respond(JSON.stringify({ actions: [{ type: "chat", label: STARTER }] }));
      await TestUtils.waitForCondition(
        () => toolbarLabels(win).includes(STARTER),
        "Waiting for the suggestion after asking again"
      );
    });

    it("cancels the request for a page it leaves", async () => {
      (await waitForSuggestButton(win)).click();
      const stale = await mockEngine.captureRequest({ purpose: "chat" });

      await loadInTab(tab, OTHER_URL);

      Assert.throws(
        () => stale.respond(JSON.stringify({ actions: [] })),
        /Could not find a request/,
        "The model request was canceled"
      );
      await waitForSuggestButton(win);
    });
  });

  it("says when there are no suggestions, in place", async () => {
    (await waitForSuggestButton(win)).click();
    const { respond } = await mockEngine.captureRequest({
      purpose: STARTER_PURPOSE,
    });

    respond("");

    await waitForSuggestButton(win, "smart-actions-suggest-empty");
  });
});
