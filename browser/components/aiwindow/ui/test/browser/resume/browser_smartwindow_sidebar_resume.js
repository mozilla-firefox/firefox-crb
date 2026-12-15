/* Any copyright is dedicated to the Public Domain.
 * http://creativecommons.org/publicdomain/zero/1.0/ */

"use strict";

/* import-globals-from head_sidebar_resume.js */
Services.scriptloader.loadSubScript(
  getRootDirectory(gTestPath) + "head_sidebar_resume.js",
  this
);

describe("Sidebar journey starter", () => {
  const page = useSidebarJourneys();

  it("doesn't show on a page outside every journey", async () => {
    // Let the new tab finish loading its own journey cards first.
    await TestUtils.waitForCondition(
      () => page.journey.stubs.suggestSpy.called,
      "The new tab loads its journeys"
    );
    await page.journey.stubs.suggestSpy.firstCall.returnValue;
    page.journey.attachUrlsStub.resetHistory();

    await openAIWindowSidebar(page.win, OTHER_URL);

    await waitForSettledStarters(page.win);
    Assert.ok(
      !getPromptLabels(page.win).includes(RESUME_HEADLINE),
      "No journey starter for a page outside every journey"
    );
    Assert.equal(
      page.journey.attachUrlsStub.callCount,
      0,
      "No preview tabs are resolved for a page outside every journey"
    );
  });

  it("shows on each page of the journey", async () => {
    await openAIWindowSidebar(page.win, JOURNEY_URL);
    await waitForResumeChip(page.win);

    await promiseNavigateAndLoad(
      page.win.gBrowser.selectedBrowser,
      OTHER_JOURNEY_PAGE_URL
    );

    await waitForResumeChip(page.win);
  });

  it("records one impression per page", async () => {
    await openAIWindowSidebar(page.win, JOURNEY_URL);
    await waitForResumeChip(page.win);
    Services.fog.testResetFOG();

    await promiseNavigateAndLoad(
      page.win.gBrowser.selectedBrowser,
      OTHER_JOURNEY_PAGE_URL
    );

    const { conversation } = getSidebarAIWindow(page.win);
    await TestUtils.waitForCondition(
      () =>
        conversation.transientStarterUrl === OTHER_JOURNEY_PAGE_URL &&
        conversation.transientStarters &&
        Glean.smartWindow.quickPromptDisplayed.testGetValue(),
      "Starters settle for the next journey page"
    );
    const events = Glean.smartWindow.quickPromptDisplayed.testGetValue();
    Assert.equal(events.length, 1, "One impression for the page");
    Assert.equal(events[0].extra.resume_prompts, "1");
  });

  it("holds its slot while the journey resolves", async () => {
    const releaseTabs = page.journey.holdTabs();
    await openAIWindowSidebar(page.win, JOURNEY_URL);
    await waitForJourneySkeleton(page.win);

    releaseTabs();

    await waitForResumeChip(page.win);
    Assert.equal(getSkeletonCount(page.win), 0, "The placeholder is replaced");
  });

  it("shows after switching back while the journey resolves", async () => {
    const releaseTabs = page.journey.holdTabs();
    await openAIWindowSidebar(page.win, JOURNEY_URL);
    const journeyTab = page.win.gBrowser.selectedTab;
    await TestUtils.waitForCondition(
      () =>
        getSkeletonCount(page.win) === 1 && getPromptLabels(page.win).length,
      "Only the journey is still resolving"
    );
    await BrowserTestUtils.openNewForegroundTab(page.win.gBrowser, OTHER_URL);
    await TestUtils.waitForCondition(
      () => getPromptLabels(page.win).length && !getSkeletonCount(page.win),
      "The other tab shows its own starters"
    );

    await BrowserTestUtils.switchTab(page.win.gBrowser, journeyTab);
    releaseTabs();

    await waitForResumeChip(page.win);
  });

  it("doesn't land on another tab while the journey resolves", async () => {
    const releaseTabs = page.journey.holdTabs();
    await openAIWindowSidebar(page.win, JOURNEY_URL);
    const journeyTab = page.win.gBrowser.selectedTab;
    await waitForJourneySkeleton(page.win);
    await BrowserTestUtils.openNewForegroundTab(page.win.gBrowser, OTHER_URL);
    await TestUtils.waitForCondition(
      () => getPromptLabels(page.win).length && !getSkeletonCount(page.win),
      "The other tab shows its own starters"
    );

    releaseTabs();
    await JourneyManager.suggestJourneyForUrls([JOURNEY_URL]);

    await waitForSettledStarters(page.win);
    Assert.ok(
      !getPromptLabels(page.win).includes(RESUME_HEADLINE),
      "The journey starter does not land on the other tab"
    );
    await BrowserTestUtils.switchTab(page.win.gBrowser, journeyTab);
    await waitForResumeChip(page.win);
  });
});
