/* Any copyright is dedicated to the Public Domain.
 * http://creativecommons.org/publicdomain/zero/1.0/ */

"use strict";

/* import-globals-from head_sidebar_resume.js */
Services.scriptloader.loadSubScript(
  getRootDirectory(gTestPath) + "head_sidebar_resume.js",
  this
);

describe("Resuming a journey from the sidebar", () => {
  const page = useSidebarJourneys();

  it("resumes the journey from the page", async () => {
    const { sidebarBrowser } = await openAIWindowSidebar(page.win, JOURNEY_URL);
    await waitForResumeChip(page.win);

    (await getPromptButtons(sidebarBrowser))[0].click();

    const { respond } = await page.engine.captureRequest({ purpose: "chat" });
    const { messages, securityProperties, seenUrls } = getSidebarAIWindow(
      page.win
    ).conversation;
    Assert.ok(
      messages.some(message => message.content.contextPageUrl === JOURNEY_URL),
      "The resume request records the page it came from"
    );
    Assert.ok(
      securityProperties.privateData,
      "Memories and history in the prompt mark the conversation private"
    );
    Assert.ok(
      securityProperties.untrustedInput,
      "Page titles in the prompt mark the conversation untrusted"
    );
    Assert.deepEqual(
      [...seenUrls],
      [],
      "Resuming from a page grants no access to it"
    );
    Assert.ok(
      ResumeActivity.getJourneysResumedIn(page.win.gBrowser.selectedTab).has(
        page.journey.memoryId
      ),
      "The tab the journey was resumed from won't offer it again"
    );
    const { properties } = messages.at(-1).toolUIData;
    Assert.deepEqual(
      properties.tabs.map(({ url, checked }) => ({ url, checked })),
      [
        { url: JOURNEY_URL, checked: false },
        ...["2", "3", "4"].map(id => ({
          url: `https://example.com/${id}`,
          checked: false,
        })),
      ],
      "The page leads the card, unticked like the other journey tabs"
    );
    respond("Sure.");
  });

  it("doesn't resume the journey of a deleted memory", async () => {
    const { sidebarBrowser } = await openAIWindowSidebar(page.win, JOURNEY_URL);
    await waitForResumeChip(page.win);
    Services.fog.testResetFOG();
    MemoriesManager.getAllMemories.resolves([]);

    (await getPromptButtons(sidebarBrowser))[0].click();

    await TestUtils.waitForCondition(
      () => !getPromptLabels(page.win).includes(RESUME_HEADLINE),
      "The chip of a deleted memory is removed"
    );
    Assert.ok(
      page.engine.fetchWithHistory.notCalled,
      "The journey isn't resumed"
    );
    Assert.equal(
      Glean.smartWindow.quickPromptClicked.testGetValue(),
      null,
      "No click is recorded"
    );
  });

  it("offers the journey again once its memory is back", async () => {
    const { sidebarBrowser } = await openAIWindowSidebar(page.win, JOURNEY_URL);
    await waitForResumeChip(page.win);
    MemoriesManager.getAllMemories.resolves([]);
    (await getPromptButtons(sidebarBrowser))[0].click();
    await TestUtils.waitForCondition(
      () => !getPromptLabels(page.win).includes(RESUME_HEADLINE),
      "The chip of a deleted memory is removed"
    );

    MemoriesManager.getAllMemories.resolves(page.journey.stubs.memories);
    await promiseNavigateAndLoad(page.win.gBrowser.selectedBrowser, OTHER_URL);
    await promiseNavigateAndLoad(
      page.win.gBrowser.selectedBrowser,
      JOURNEY_URL
    );

    await waitForResumeChip(page.win);
  });

  it("doesn't resume from the previous page's chip", async () => {
    const { sidebarBrowser } = await openAIWindowSidebar(page.win, JOURNEY_URL);
    await waitForResumeChip(page.win);
    // Matching doesn’t settle for the next page, so the chip stays.
    const matching = Promise.withResolvers();
    onTestFinished(() => matching.resolve({ candidates: [], ready: null }));
    page.sandbox
      .stub(JourneyManager, "matchJourneysForUrls")
      .returns(matching.promise);
    await promiseNavigateAndLoad(page.win.gBrowser.selectedBrowser, OTHER_URL);
    await waitForResumeChip(page.win);

    (await getPromptButtons(sidebarBrowser))[0].click();

    await TestUtils.waitForCondition(
      () => !getPromptLabels(page.win).includes(RESUME_HEADLINE),
      "The previous page's chip is removed"
    );
    Assert.ok(
      page.engine.fetchWithHistory.notCalled,
      "The journey isn't resumed from a page it doesn't match"
    );
  });

  it("doesn't offer the journey in a tab it was resumed into", async () => {
    const { sidebarBrowser } = await openAIWindowSidebar(page.win, JOURNEY_URL);
    await waitForResumeChip(page.win);
    const journeyTab = page.win.gBrowser.selectedTab;
    const resumedTab = await BrowserTestUtils.openNewForegroundTab(
      page.win.gBrowser,
      OTHER_JOURNEY_PAGE_URL
    );
    await waitForResumeChip(page.win);
    // Settled starters are restored rather than reloaded on switch-back.
    await waitForSettledStarters(page.win);
    await BrowserTestUtils.switchTab(page.win.gBrowser, journeyTab);
    await waitForResumeChip(page.win);
    (await getPromptButtons(sidebarBrowser))[0].click();
    // A reply is what renders the open-tabs card in the chat.
    await page.engine.respondTo({ purpose: "chat", response: "Sure." });
    const aiWindow = getSidebarAIWindow(page.win);
    // The card rerenders when the turn ends, which drops ticked rows.
    const inputCta = aiWindow.shadowRoot.querySelector(
      "#ai-window-smartbar input-cta"
    );
    await waitForAttribute(
      inputCta,
      "action",
      () =>
        aiWindow.conversationMessageCount &&
        inputCta.getAttribute("action") !== "stop",
      "The resumed turn finishes"
    );
    // Its first load can still be switching processes.
    const aichatBrowser = await getAichatBrowser(sidebarBrowser);
    await SpecialPowers.spawn(
      aichatBrowser,
      [OTHER_JOURNEY_PAGE_URL],
      async url => {
        const shadowRoot = await ContentTaskUtils.waitForCondition(
          () => content.document.querySelector("ai-chat-content")?.shadowRoot,
          "The chat content renders"
        );
        await ContentTaskUtils.waitForMutationCondition(
          shadowRoot,
          { childList: true, subtree: true },
          () => shadowRoot.querySelector("ai-website-confirmation")
        );
        // Each update to the reply resets the card's rows, and the parent
        // can end the turn before the last one gets here.
        await ContentTaskUtils.waitForCondition(
          () =>
            Array.from(shadowRoot.querySelectorAll("ai-chat-message")).some(
              message => message.wrappedJSObject.complete
            ),
          "The resumed reply is complete"
        );
        const card = shadowRoot.querySelector("ai-website-confirmation");
        await card.updateComplete;
        const row = Array.from(
          card.shadowRoot.querySelectorAll("ai-website-select")
        ).find(select => select.wrappedJSObject.url === url);
        row.shadowRoot
          .querySelector("moz-checkbox")
          .shadowRoot.querySelector("input")
          .click();
        await ContentTaskUtils.waitForCondition(
          () => row.wrappedJSObject.checked,
          "The journey tab is ticked"
        );
        await card.updateComplete;
      }
    );

    // Confirming switches tabs, which can tear this content down before the
    // task returns.
    SpecialPowers.spawn(aichatBrowser, [], () => {
      content.document
        .querySelector("ai-chat-content")
        .shadowRoot.querySelector("ai-website-confirmation")
        .shadowRoot.querySelector("moz-button[type='primary']")
        .click();
    }).catch(() => {});

    await TestUtils.waitForCondition(
      () =>
        page.win.gBrowser.selectedTab === resumedTab &&
        aiWindow.conversation.transientStarterUrl === OTHER_JOURNEY_PAGE_URL &&
        aiWindow.conversation.transientStarters,
      "Starters settle for the resumed tab"
    );
    Assert.ok(
      !getPromptLabels(page.win).includes(RESUME_HEADLINE),
      "A tab the journey was resumed into doesn't offer it again"
    );
  });
});
