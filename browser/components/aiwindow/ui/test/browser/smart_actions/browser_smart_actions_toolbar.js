/* Any copyright is dedicated to the Public Domain.
 * http://creativecommons.org/publicdomain/zero/1.0/ */

"use strict";

describe("Smart actions toolbar", () => {
  const page = useToolbarWindow();
  let pageUrl;
  let request;
  let button;

  beforeEach(async () => {
    pageUrl = newPageUrl();
    await loadInTab(page.tab, pageUrl);
    ({ request, button } = await respondWithStarter(page));
  });

  const sandbox = useSandbox();

  it("requests starters for the current page", () => {
    Assert.ok(
      JSON.stringify(request).includes(pageUrl),
      "The model request names the current page"
    );
  });

  it("starts a new sidebar chat about the page", async () => {
    const openSidebar = sandbox.spy(AIWindowUI, "openSidebar");
    Services.fog.testResetFOG();

    button.click();
    button.click();
    const { request: chatRequest } = await page.engine.captureRequest({
      purpose: "chat",
    });

    Assert.ok(
      openSidebar.calledOnceWithExactly(page.win),
      "The sidebar opens on a new chat once, however often it's clicked"
    );
    Assert.ok(
      JSON.stringify(chatRequest).includes(STARTER),
      "The chat asks the starter"
    );
    const sidebarBrowser = page.win.document.getElementById(
      AIWindowUI.BROWSER_ID
    );
    const userMessage = getChatConversation(sidebarBrowser).messages.find(
      message => message.role === MESSAGE_ROLE.USER
    );
    Assert.equal(
      userMessage.pageUrl.href,
      pageUrl,
      "The chat is about the page"
    );
    Assert.deepEqual(userMessage.content.contextMentions, [
      { type: "currentTab", url: pageUrl, label: page.tab.label },
    ]);
    Assert.equal(
      Glean.smartWindow.chatSubmit.testGetValue()?.at(-1)?.extra.submit_type,
      "toolbar",
      "The chat is recorded as submitted from the toolbar"
    );
  });

  it("follows tab switches", async () => {
    await page.openTab(OTHER_URL);
    const other = await page.engine.captureRequest({
      purpose: STARTER_PURPOSE,
    });
    Assert.ok(
      JSON.stringify(other.request).includes(OTHER_URL),
      "The new tab's page is requested"
    );
    other.respond("Other starter");
    await waitForToolbar(
      page.win,
      () => suggestionLabels(page.win)[0] === "Other starter",
      "Waiting for the new tab's starter"
    );

    await BrowserTestUtils.switchTab(page.win.gBrowser, page.tab);
    const { request: back } = await respondWithStarter(page);
    Assert.ok(
      JSON.stringify(back).includes(pageUrl),
      "Switching back requests the first tab's page"
    );
    Assert.deepEqual(
      suggestionLabels(page.win),
      [STARTER],
      "Shows the first tab's starter again"
    );
  });

  it("cancels a prompt's request for a page it leaves", async () => {
    // Unlike the starters, a prompt's request fails when the model does, and
    // answers after it was aborted.
    await SpecialPowers.pushPrefEnv({
      set: [[PROMPT_PREF, "Suggest for {url}"]],
    });
    try {
      const stale = await page.engine.captureRequest({ purpose: "chat" });

      await loadInTab(page.tab, OTHER_URL);

      Assert.throws(
        () => stale.respond(JSON.stringify({ actions: [] })),
        /Could not find a request/,
        "The model request was canceled"
      );
      const { respond } = await page.engine.captureRequest({ purpose: "chat" });
      respond(JSON.stringify({ actions: [] }));
      await waitForToolbar(
        page.win,
        () => !isToolbarShown(page.win),
        "Waiting for the toolbar to hide"
      );
    } finally {
      await SpecialPowers.popPrefEnv();
    }
    // Going back to the starters asks again, so answer that before the next
    // test's mock engine can get the request.
    await respondWithStarter(page);
  });

  it("hides when there are no starters", async () => {
    await loadInTab(page.tab, OTHER_URL);
    const { respond } = await page.engine.captureRequest({
      purpose: STARTER_PURPOSE,
    });
    Assert.ok(
      page.win.document.querySelector(
        `#${TOOLBAR_ID} [data-l10n-id="smart-actions-loading"]`
      ),
      "Shows the loading text"
    );
    respond("");
    await waitForToolbar(
      page.win,
      () => !isToolbarShown(page.win),
      "Waiting for the toolbar to hide"
    );
  });

  it("ignores starters for a page it has left", async () => {
    await loadInTab(page.tab, OTHER_URL);
    const stale = await page.engine.captureRequest({
      purpose: STARTER_PURPOSE,
    });
    Assert.ok(
      JSON.stringify(stale.request).includes(OTHER_URL),
      "The first request is for the page being left"
    );
    await loadInTab(page.tab, pageUrl);
    stale.respond("Stale starter");

    await respondWithStarter(page);
    Assert.deepEqual(
      suggestionLabels(page.win),
      [STARTER],
      "Only the current page's starter shows"
    );
  });
});
