/* Any copyright is dedicated to the Public Domain.
 * http://creativecommons.org/publicdomain/zero/1.0/ */

"use strict";

/* import-globals-from head.js */

const RESUME_HEADLINE = "Pick up your research";
// Part of the history of the journey stubResumeActivityGeneration stores.
const JOURNEY_URL = "https://example.com/1";
const OTHER_JOURNEY_PAGE_URL = "https://example.com/2";
const OTHER_URL = "https://example.org/";

const SIDEBAR_JOURNEY_PREFS = [
  ...RESUME_ACTIVITY_PREFS,
  ["browser.smartwindow.resumeActivity.enabled", true],
  ["browser.smartwindow.resumeActivity.sidebar.enabled", true],
];

/**
 * Opens a Smart Window before each test of the enclosing `describe` with a
 * stored journey whose pages include JOURNEY_URL and OTHER_JOURNEY_PAGE_URL,
 * and a mock engine that answers the sidebar's conversation starters.
 *
 * @returns {AIWindowTestPage & {sandbox: object, journey: {memoryId: string,
 *   stubs: object, attachUrlsStub: object, holdTabs: () => Function}}} The
 *   running test's page. `journey.holdTabs()` holds resolving the journey's
 *   pages until the function it returns is called, or the test ends.
 */
function useSidebarJourneys() {
  const sandbox = useSandbox();
  const journey = {
    memoryId: null,
    stubs: null,
    attachUrlsStub: null,
    held: null,
    holdTabs() {
      journey.held = Promise.withResolvers();
      return journey.held.resolve;
    },
  };

  beforeEach(async () => {
    journey.stubs = await stubResumeActivityGeneration(sandbox);
    journey.memoryId = journey.stubs.memories[0].id;
    // The mock engine stubs getToken itself.
    AuthProvider.getToken.restore();
    // No history index here, so use every page of the journey.
    sandbox.stub(JourneyManager, "_canMatchPages").resolves(true);
    const attachUrls = JourneyManager._attachUrlsToMemories;
    journey.attachUrlsStub = sandbox
      .stub(JourneyManager, "_attachUrlsToMemories")
      .callsFake(async (memories, resolveOptions) => {
        await journey.held?.promise;
        return attachUrls.call(JourneyManager, memories, {
          ...resolveOptions,
          filterBySummary: false,
        });
      });
  });

  afterEach(async () => {
    journey.held?.resolve();
    journey.held = null;
    await journey.stubs?.cleanup();
    journey.stubs = null;
  });

  const page = useAIWindowPerTest({
    engine: true,
    prefs: SIDEBAR_JOURNEY_PREFS,
  });

  beforeEach(() => {
    answerSidebarStarters(page.engine);
  });

  page.sandbox = sandbox;
  page.journey = journey;
  return page;
}

/**
 * Answers each sidebar starter request until the mock engine is cleaned up.
 *
 * @param {MockEngineManager} engine
 */
function answerSidebarStarters(engine) {
  (async () => {
    for (;;) {
      const { respond } = await engine.captureRequest({
        purpose: "convo-starters-sidebar",
      });
      respond("prompt 1\nprompt 2");
    }
  })().catch(() => {});
}

/**
 * @param {ChromeWindow} win
 * @returns {Element} The sidebar's ai-window.
 */
function getSidebarAIWindow(win) {
  return win.document
    .getElementById("ai-window-browser")
    .contentDocument.querySelector("ai-window");
}

/**
 * @param {ChromeWindow} win
 * @param {string} selector
 * @returns {Element[]} Matches in the sidebar's starters, which only render
 *   while there are any.
 */
function querySidebarPrompts(win, selector) {
  const prompts = getSidebarAIWindow(win).shadowRoot.querySelector(
    "smartwindow-prompts"
  );
  return prompts ? [...prompts.shadowRoot.querySelectorAll(selector)] : [];
}

/**
 * @param {ChromeWindow} win
 * @returns {string[]} The sidebar starters' labels.
 */
function getPromptLabels(win) {
  return querySidebarPrompts(win, ".sw-prompt-button").map(
    button => button.ariaLabel
  );
}

/**
 * @param {ChromeWindow} win
 * @returns {number} How many starters are still placeholders.
 */
function getSkeletonCount(win) {
  return querySidebarPrompts(win, ".sw-prompt-skeleton").length;
}

/**
 * @param {ChromeWindow} win
 * @returns {Promise} Resolves once the journey slot shows its placeholder.
 */
function waitForJourneySkeleton(win) {
  return TestUtils.waitForCondition(
    () => getSkeletonCount(win) === 1,
    "The journey slot shows a placeholder while its tabs resolve"
  );
}

/**
 * @param {ChromeWindow} win
 * @returns {Promise} Resolves once the journey leads the sidebar starters.
 */
function waitForResumeChip(win) {
  return TestUtils.waitForCondition(
    () => getPromptLabels(win)[0] === RESUME_HEADLINE,
    "The journey starter should lead the sidebar starters"
  );
}

/**
 * @param {ChromeWindow} win
 * @returns {Promise<Element>} The journey pill's dismiss button, once shown.
 */
function getDismissButton(win) {
  return TestUtils.waitForCondition(
    () => querySidebarPrompts(win, ".sw-prompt-dismiss")[0],
    "Wait for the resume pill's dismiss button"
  );
}

/**
 * @param {ChromeWindow} win
 * @returns {Promise} Resolves once the sidebar's starters are cached, which
 *   happens when every slot has settled.
 */
function waitForSettledStarters(win) {
  return TestUtils.waitForCondition(
    () => getSidebarAIWindow(win).conversation.transientStarters,
    "The sidebar starters settle"
  );
}
