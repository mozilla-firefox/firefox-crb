/* Any copyright is dedicated to the Public Domain.
 * https://creativecommons.org/publicdomain/zero/1.0/ */

"use strict";

/* import-globals-from ../../head.js */
Services.scriptloader.loadSubScript(
  new URL("../../head.js", getRootDirectory(gTestPath)).href,
  this
);

/**
 * @type {import("../../../AIWindowTestUtils.sys.mjs")}
 */
const { MockEngineManager } = ChromeUtils.importESModule(
  "resource://testing-common/AIWindowTestUtils.sys.mjs"
);

const { GET_PAGE_CONTENT } = ChromeUtils.importESModule(
  "moz-src:///browser/components/aiwindow/models/Tools.sys.mjs"
);

const CAPTCHA_URL =
  "https://example.com/browser/toolkit/components/pageextractor/tests/browser/cf_challenge.sjs";
const GATE_URL =
  "https://example.com/browser/browser/components/aiwindow/ui/test/browser/toolui/captcha_handoff/captcha_gate.sjs";
const FRAME_GATE_URL = `${GATE_URL}?frame`;
const BUSY_GATE_URL = `${GATE_URL}?busy`;
const CAPTCHA_FRAME =
  "https://example.org/browser/toolkit/components/pageextractor/tests/browser/captcha_frame.html";
const CAPTCHA_LOADER =
  "https://example.org/browser/toolkit/components/pageextractor/tests/browser/captcha_loader.js";
const CAPTCHA_REPLY = "That page wants you to verify you're human first.";

/**
 * @returns {string} The flow of the hidden read the captcha blocked.
 */
function blockedReadFlowId() {
  return Glean.pageExtractor.phase
    .testGetValue("page-extractor")
    .find(
      e =>
        e.extra.phase === "headless-extractor" && e.extra.status === "blocked"
    ).extra.flow_id;
}

/**
 * @param {MozBrowser} sidebarBrowser
 * @returns {MozBrowser} The browser holding the chat's messages.
 */
function getChatBrowser(sidebarBrowser) {
  return sidebarBrowser.contentDocument
    .querySelector("ai-window")
    .shadowRoot.querySelector("#aichat-browser");
}

/**
 * @param {MozBrowser} sidebarBrowser
 * @returns {Promise<string[]>} The text beside each "Open page" button.
 */
function getHandoffCardPages(sidebarBrowser) {
  return SpecialPowers.spawn(getChatBrowser(sidebarBrowser), [], async () => {
    const chatContent = content.document.querySelector("ai-chat-content");
    await chatContent?.updateComplete;
    const pages = chatContent?.shadowRoot.querySelectorAll(
      ".captcha-handoff-page"
    );
    return Array.from(pages ?? [], page => page.querySelector("p").textContent);
  });
}

/**
 * @param {MozBrowser} sidebarBrowser
 * @param {string[]} expected - The l10n ids of the buttons to wait for.
 * @param {string} message
 */
function waitForHandoffCardButtons(sidebarBrowser, expected, message) {
  return TestUtils.waitForCondition(async () => {
    const buttons = await SpecialPowers.spawn(
      getChatBrowser(sidebarBrowser),
      [],
      async () => {
        const chatContent = content.document.querySelector("ai-chat-content");
        await chatContent?.updateComplete;
        const found = chatContent?.shadowRoot?.querySelectorAll(
          ".captcha-handoff-page moz-button"
        );
        return Array.from(found ?? [], button =>
          button.getAttribute("data-l10n-id")
        );
      }
    );
    return JSON.stringify(buttons) === JSON.stringify(expected);
  }, message);
}

/**
 * @param {MozBrowser} sidebarBrowser
 * @returns {Promise<number>} How many hand-off cards the chat shows.
 */
function getHandoffCardCount(sidebarBrowser) {
  return SpecialPowers.spawn(getChatBrowser(sidebarBrowser), [], async () => {
    const chatContent = content.document.querySelector("ai-chat-content");
    await chatContent?.updateComplete;
    return chatContent?.shadowRoot.querySelectorAll(".captcha-handoff").length;
  });
}

/**
 * Waits for the hand-off card and returns the pages it offers to open.
 *
 * @param {MozBrowser} sidebarBrowser
 * @returns {Promise<string[]>} The text beside each "Open page" button.
 */
function waitForHandoffCard(sidebarBrowser) {
  return TestUtils.waitForCondition(async () => {
    const pages = await getHandoffCardPages(sidebarBrowser);
    return pages.length ? pages : null;
  }, "The hand-off card is shown.");
}

/**
 * @param {MozBrowser} sidebarBrowser
 */
function waitForHandoffCardGone(sidebarBrowser) {
  return TestUtils.waitForCondition(
    async () => !(await getHandoffCardPages(sidebarBrowser)).length,
    "The hand-off card no longer offers the page."
  );
}

/**
 * Asks the chat a question it answers by reading pages, and lets it answer.
 *
 * @param {MockEngineManager} mockEngineManager
 * @param {MozBrowser} sidebarBrowser
 * @param {string} question
 * @param {...string[]} urlLists - The arguments of each get_page_content call
 *   the model makes, one after the other.
 */
async function askAboutPages(
  mockEngineManager,
  sidebarBrowser,
  question,
  ...urlLists
) {
  await typeInSmartbar(sidebarBrowser, question);
  await submitSmartbar(sidebarBrowser);
  for (const [index, urlList] of urlLists.entries()) {
    await mockEngineManager.respondTo({
      purpose: "chat",
      response: {
        text: "",
        tokens: null,
        isPrompt: false,
        toolCalls: [
          {
            id: `call_get_page_content_${index}`,
            function: {
              name: GET_PAGE_CONTENT,
              arguments: JSON.stringify({ url_list: urlList }),
            },
          },
        ],
      },
    });
  }
  await mockEngineManager.respondTo({
    purpose: "chat",
    response: CAPTCHA_REPLY,
  });
}

/**
 * Asks a new chat about a page behind a captcha and lets the turn finish.
 *
 * @param {MockEngineManager} mockEngineManager
 * @param {MozBrowser} sidebarBrowser
 * @param {...string[]} urlLists - The arguments of each get_page_content call
 *   the model makes, one after the other.
 */
async function readCaptchaPage(mockEngineManager, sidebarBrowser, ...urlLists) {
  await mockEngineManager.respondTo({
    purpose: "convo-starters-sidebar",
    response: "A suggested conversation starter.",
  });
  await askAboutPages(
    mockEngineManager,
    sidebarBrowser,
    "What does that page say?",
    ...urlLists
  );
  await mockEngineManager.respondTo({
    purpose: "title-generation",
    response: "Page read",
  });
}

/**
 * Clicks a match of `selector` in the chat, by default the latest card's.
 *
 * @param {MozBrowser} sidebarBrowser
 * @param {string} selector
 * @param {number} [index] - Which match to click, counting from the end when
 *   negative.
 */
function clickInChat(sidebarBrowser, selector, index = -1) {
  return SpecialPowers.spawn(
    getChatBrowser(sidebarBrowser),
    [selector, index],
    async (sel, at) => {
      const chatContent = content.document.querySelector("ai-chat-content");
      await chatContent.updateComplete;
      [...chatContent.shadowRoot.querySelectorAll(sel)].at(at).click();
    }
  );
}

/** @type {Set<ChromeWindow>} Popups each test opened, closed after it. */
const popups = new Set();

async function closeHandoffPopups() {
  for (const popup of popups) {
    if (!popup.closed) {
      await BrowserTestUtils.closeWindow(popup);
    }
  }
  popups.clear();
}

/**
 * @param {MozBrowser} sidebarBrowser
 * @param {string} url - The page the card offers.
 * @returns {Promise<ChromeWindow>} The popup.
 */
async function openPopupFromCard(sidebarBrowser, url) {
  const opened = BrowserTestUtils.waitForNewWindow({ url });
  await clickInChat(sidebarBrowser, ".captcha-handoff-open");
  const popup = await opened;
  popups.add(popup);
  return popup;
}

/**
 * Blocks a read of the gate page, then opens it from the card.
 *
 * @param {MockEngineManager} mockEngineManager
 * @param {MozBrowser} sidebarBrowser
 * @returns {Promise<ChromeWindow>} The popup the page opened in.
 */
async function openGatePageFromCard(mockEngineManager, sidebarBrowser) {
  await readCaptchaPage(mockEngineManager, sidebarBrowser, [GATE_URL]);
  await waitForHandoffCard(sidebarBrowser);
  return openPopupFromCard(sidebarBrowser, GATE_URL);
}

/**
 * Passes the gate's check the way a site does: marks it solved and reloads.
 *
 * @param {ChromeWindow} popup
 */
async function passGateCheck(popup) {
  await fetch(`${GATE_URL}?solve`);
  await BrowserTestUtils.reloadTab(popup.gBrowser.selectedTab);
}

/**
 * Resolves once a hand-off popup's read of its page ends in `outcome`.
 *
 * @param {"challenged"|"blocked"|"passed"|"unreadable"} outcome
 * @param {ChromeWindow} [popup] - Only this popup's reads count; any popup's
 *   do when omitted.
 * @returns {Promise}
 */
function popupChecked(outcome, popup) {
  return TestUtils.topicObserved(
    "smartwindow-captcha-handoff-checked",
    (subject, data) => data === outcome && (!popup || subject === popup)
  );
}
