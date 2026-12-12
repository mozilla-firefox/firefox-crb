/* Any copyright is dedicated to the Public Domain.
 * http://creativecommons.org/publicdomain/zero/1.0/ */

"use strict";

/* import-globals-from head_sidebar_resume.js */
Services.scriptloader.loadSubScript(
  getRootDirectory(gTestPath) + "head_sidebar_resume.js",
  this
);

describe("Dismissing a sidebar journey", () => {
  const page = useSidebarJourneys();

  it("dismisses the stored journey", async () => {
    await openAIWindowSidebar(page.win, JOURNEY_URL);
    await waitForResumeChip(page.win);

    (await getDismissButton(page.win)).click();

    await TestUtils.waitForCondition(
      () => !getPromptLabels(page.win).includes(RESUME_HEADLINE),
      "The dismissed journey starter is removed"
    );
    await TestUtils.waitForCondition(
      async () => (await JourneyStore.get(page.journey.memoryId)).dismissed,
      "The journey is dismissed in the store"
    );
  });

  it("dismisses it for the session without a stored journey", async () => {
    page.sandbox.stub(JourneyManager, "dismiss").resolves(false);
    await openAIWindowSidebar(page.win, JOURNEY_URL);
    await waitForResumeChip(page.win);

    (await getDismissButton(page.win)).click();

    await TestUtils.waitForCondition(
      () => !getPromptLabels(page.win).includes(RESUME_HEADLINE),
      "The dismissed journey starter is removed"
    );
    await TestUtils.waitForCondition(
      () => ResumeActivity.isMemoryDismissed(page.journey.memoryId),
      "Without a stored journey, it stays dismissed for the session"
    );
  });

  it("doesn't offer a journey dismissed this session", async () => {
    ResumeActivity.dismissMemory(page.journey.memoryId);

    await openAIWindowSidebar(page.win, JOURNEY_URL);

    await waitForSettledStarters(page.win);
    Assert.ok(
      !getPromptLabels(page.win).includes(RESUME_HEADLINE),
      "A journey dismissed this session isn't offered"
    );
  });

  it("hides it in other windows", async () => {
    await openAIWindowSidebar(page.win, JOURNEY_URL);
    await waitForResumeChip(page.win);
    const otherWin = await openAIWindow();
    // Closed in the test too, before the prefs it reads are popped.
    onTestFinished(async () => {
      if (!otherWin.closed) {
        await BrowserTestUtils.closeWindow(otherWin);
      }
    });
    await openAIWindowSidebar(otherWin, JOURNEY_URL);
    await waitForResumeChip(otherWin);

    (await getDismissButton(page.win)).click();

    await TestUtils.waitForCondition(
      () => !getPromptLabels(otherWin).includes(RESUME_HEADLINE),
      "The other window drops the dismissed journey"
    );
    await BrowserTestUtils.closeWindow(otherWin);
  });

  it("hides a snoozed journey in tabs that already show it", async () => {
    await openAIWindowSidebar(page.win, JOURNEY_URL);
    await waitForResumeChip(page.win);
    const { conversation } = getSidebarAIWindow(page.win);
    const journeyTab = page.win.gBrowser.selectedTab;
    await waitForSettledStarters(page.win);
    await BrowserTestUtils.openNewForegroundTab(
      page.win.gBrowser,
      OTHER_JOURNEY_PAGE_URL
    );
    await waitForResumeChip(page.win);

    await JourneyManager.dismissUntil(
      { memory: { id: page.journey.memoryId } },
      Date.now() + DAY_MS
    );
    await BrowserTestUtils.switchTab(page.win.gBrowser, journeyTab);

    await TestUtils.waitForCondition(
      () =>
        getSidebarAIWindow(page.win).conversation === conversation &&
        getPromptLabels(page.win).length,
      "The journey tab restores its starters"
    );
    Assert.ok(
      !getPromptLabels(page.win).includes(RESUME_HEADLINE),
      "The restored starters leave out the snoozed journey"
    );
  });
});
