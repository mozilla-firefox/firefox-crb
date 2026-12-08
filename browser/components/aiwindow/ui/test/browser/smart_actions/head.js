/* Any copyright is dedicated to the Public Domain.
 * http://creativecommons.org/publicdomain/zero/1.0/ */

"use strict";

/* import-globals-from ../head.js */
Services.scriptloader.loadSubScript(
  new URL("../head.js", getRootDirectory(gTestPath)).href,
  this
);

const { MockEngineManager } = ChromeUtils.importESModule(
  "resource://testing-common/AIWindowTestUtils.sys.mjs"
);
const TOOLBAR_PREF = "browser.smartwindow.actionsToolbar.enabled";
const PROMPT_PREF = "browser.smartwindow.actionsToolbar.prompt";
const AUTO_SUGGEST_PREF = "browser.smartwindow.actionsToolbar.autoSuggest";
const CONSENT_PREF = "browser.smartwindow.tos.consentTime";
const TOOLBAR_ID = "smart-actions-toolbar";
const PAGE_URL = "https://example.com/";
const OTHER_URL = "https://example.org/";
const STARTER = "What is this page about";
const STARTER_PURPOSE = "convo-starters-sidebar";

add_setup(async function () {
  await SpecialPowers.pushPrefEnv({
    set: [
      [TOOLBAR_PREF, true],
      // Tests ask with a click, except the one for asking on its own.
      [AUTO_SUGGEST_PREF, false],
      ["browser.smartwindow.actionsToolbar.actionCount", 3],
      [CONSENT_PREF, 1],
      [PROMPT_PREF, ""],
      // The sidebar's own starter requests would share the mocked purpose.
      ["browser.smartwindow.sidebar.openByDefault", false],
    ],
  });
});

/**
 * Opens a Smart Window, closed after the file's tests.
 *
 * @returns {Promise<{win: ChromeWindow, tab: MozTabbrowserTab}>}
 */
async function openToolbarWindow() {
  const win = await withMockedEngines(async () => {
    const opened = await BrowserTestUtils.openNewBrowserWindow();
    AIWindow.toggleAIWindow(opened, true);
    return opened;
  });
  registerCleanupFunction(() => BrowserTestUtils.closeWindow(win));
  return { win, tab: win.gBrowser.selectedTab };
}

let pageCount = 0;

/**
 * @returns {string} A page the toolbar hasn't loaded actions for, so it
 *   requests them.
 */
function newPageUrl() {
  return `${PAGE_URL}?${++pageCount}`;
}

function isToolbarShown(win) {
  const toolbar = win.document.getElementById(TOOLBAR_ID);
  return !!toolbar && !toolbar.hidden;
}

/**
 * @param {ChromeWindow} win
 * @param {string} [l10nId] - Which state of the button to wait for.
 * @returns {Promise<MozButton>} The button asking for suggestions, once shown.
 */
function waitForSuggestButton(win, l10nId = "smart-actions-suggest") {
  return TestUtils.waitForCondition(() => {
    const button = win.document.querySelector(
      `#${TOOLBAR_ID} moz-button[data-l10n-id="${l10nId}"]`
    );
    return isToolbarShown(win) && button;
  }, `Waiting for the ${l10nId} button`);
}

/**
 * Asks for suggestions, answers the starter request and waits for the starter.
 *
 * @param {ChromeWindow} win
 * @param {MockEngineManager} mockEngine
 * @returns {Promise<{request: object, button: MozButton}>}
 */
async function respondWithStarter(win, mockEngine) {
  (await waitForSuggestButton(win)).click();
  const { request, respond } = await mockEngine.captureRequest({
    purpose: STARTER_PURPOSE,
  });
  respond(STARTER);
  const button = await TestUtils.waitForCondition(() => {
    const found = [
      ...win.document.querySelectorAll(`#${TOOLBAR_ID} moz-button`),
    ].find(candidate => candidate.label === STARTER);
    return found;
  }, "Waiting for the starter to render");
  return { request, button };
}

/**
 * @param {ChromeWindow} win
 * @returns {boolean} Whether the button asking for suggestions shows, which
 *   it does until the answer replaces it.
 */
function isSuggestButtonShown(win) {
  return !!win.document.querySelector(
    `#${TOOLBAR_ID} [data-l10n-id^="smart-actions-suggest"]`
  );
}

/**
 * Asks for suggestions with the prompt pref.
 *
 * @param {ChromeWindow} win
 * @param {MockEngineManager} mockEngine
 * @returns {Promise<{content: string, respond: Function}>} The prompt the
 *   chat model got, and a function answering it.
 */
async function askForSuggestions(win, mockEngine) {
  (await waitForSuggestButton(win)).click();
  const { request, respond } = await mockEngine.captureRequest({
    purpose: "chat",
  });
  const { content } = request.args.findLast(message => message.role === "user");
  return { content, respond };
}

function toolbarLabels(win) {
  return [...win.document.querySelectorAll(`#${TOOLBAR_ID} moz-button`)].map(
    button => button.label
  );
}

function loadInTab(tab, uriString) {
  return BrowserTestUtils.loadURIString({
    browser: tab.linkedBrowser,
    uriString,
  });
}

const KIND_PAGE_URL =
  getRootDirectory(gTestPath).replace(
    "chrome://mochitests/content",
    "https://example.com"
  ) + "smart_actions_page.sjs";
const SUGGEST = ["smart-actions-suggest"];

/**
 * Opens a Smart Window with the Smart Window features the toolbar can offer,
 * closed after the file's tests.
 *
 * @returns {Promise<{win: ChromeWindow, tab: MozTabbrowserTab}>}
 */
async function openFeaturesWindow() {
  await SpecialPowers.pushPrefEnv({
    set: [
      ["browser.smartwindow.aitab.enabled", true],
      ["browser.smartwindow.agent.enabled", true],
      ["browser.smartwindow.agent.toolbar.enabled", true],
      [
        "browser.smartwindow.agent.supportedRegions",
        JSON.stringify([["US", ["en-*"]]]),
      ],
    ],
  });
  // The Tasks button that monitors open from depends on the region.
  const originalRegion = Region.home;
  Region._setHomeRegion("US", false);
  AIWindowToolbarButtons.updateMonitorRegistration();
  registerCleanupFunction(() => {
    Region._setHomeRegion(originalRegion, false);
    AIWindowToolbarButtons.updateMonitorRegistration();
  });
  return openToolbarWindow();
}

/**
 * @param {string} kind - What the page declares, see smart_actions_page.sjs.
 * @returns {string}
 */
function kindUrl(kind) {
  return `${KIND_PAGE_URL}?kind=${kind}`;
}

/**
 * @param {ChromeWindow} win
 * @returns {Array<string|Array>} The Fluent id of each button, with its
 *   arguments when it has any.
 */
function toolbarIds(win) {
  return [...win.document.querySelectorAll(`#${TOOLBAR_ID} moz-button`)].map(
    button => {
      const { id, args } = win.document.l10n.getAttributes(button);
      return args ? [id, args] : id;
    }
  );
}

/**
 * Waits for the toolbar to show these actions before the suggest button.
 *
 * @param {ChromeWindow} win
 * @param {Array<string|Array>} ids - Fluent ids, with arguments where the
 *   action has any.
 */
async function waitForLocalActions(win, ids) {
  const expected = JSON.stringify([...ids, ...SUGGEST]);
  await TestUtils.waitForCondition(
    () => JSON.stringify(toolbarIds(win)) == expected,
    `Waiting for ${expected}`
  ).catch(() => Assert.deepEqual(toolbarIds(win), [...ids, ...SUGGEST]));
}

/**
 * @param {ChromeWindow} win
 * @param {string} l10nId - Which action's button to click.
 */
function clickAction(win, l10nId) {
  win.document
    .querySelector(`#${TOOLBAR_ID} moz-button[data-l10n-id="${l10nId}"]`)
    .click();
}
